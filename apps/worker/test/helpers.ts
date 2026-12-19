import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SOURCES } from '@newsroom/core';
import { openDb } from '@newsroom/core/db';
import { AiSdkPlugin } from '@temporalio/vercel-ai-sdk';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { ollama } from 'ollama-ai-provider-v2';
import type { ActivityDeps } from '../src/activities/index.ts';
import type { EditionUploader } from '../src/activities/publish.ts';

/**
 * Step 10: every worker hosting the workflows bundle needs the AI SDK
 * plugin — its bundler hook prepends the Web-API polyfills the `ai` package
 * requires at module load in the workflow isolate (`TransformStream` and
 * friends). Without it the bundle fails to load and every workflow task
 * fails. The provider is never invoked by non-deep-dive workflows.
 */
export function aiSdkTestPlugin(): AiSdkPlugin {
  return new AiSdkPlugin({ modelProvider: ollama as never });
}

export const NOW = new Date('2026-11-22T12:00:00Z');
const FIXTURES = new URL('./fixtures/', import.meta.url);

/**
 * The Step 10 Hacker News fixture set: three API items served for the
 * top-stories and item endpoints (the API is JSON, so unlike the RSS sources
 * there is no `.xml` fixture file; the raw item JSON also lives in
 * `fixtures/hackernews-item-101.json` for the parser tests).
 */
export const HN_FIXTURE_ITEMS: Record<number, unknown> = {
  101: {
    id: 101,
    type: 'story',
    by: 'fixture',
    time: 1795341600,
    title: 'OpenAI releases a new AI model for science',
    url: 'https://example.com/openai-ai-model',
    text: 'A new model for research.',
  },
  102: {
    id: 102,
    type: 'story',
    by: 'fixture',
    time: 1795338000,
    title: 'Show HN: an LLM eval harness in Rust',
    url: 'https://example.com/llm-eval-harness',
    text: 'An eval harness for language models.',
  },
  103: {
    id: 103,
    type: 'story',
    by: 'fixture',
    time: 1795334400,
    title: 'Machine learning inference gets cheaper',
    url: 'https://example.com/ml-inference-cheaper',
    text: 'Inference costs keep falling.',
  },
};

/** fetch() that serves the trimmed feed fixtures, with per-URL overrides for error cases. */
export function fixtureFetch(overrides: Record<string, () => Response> = {}): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (overrides[url]) return overrides[url]();
    // Step 10: the Hacker News API endpoints (top stories, then one JSON per item).
    if (url === 'https://hacker-news.firebaseio.com/v0/topstories.json') {
      return Response.json(Object.keys(HN_FIXTURE_ITEMS).map(Number));
    }
    const itemMatch = /^https:\/\/hacker-news\.firebaseio\.com\/v0\/item\/(\d+)\.json$/.exec(url);
    if (itemMatch) {
      const item = HN_FIXTURE_ITEMS[Number(itemMatch[1])];
      return item ? Response.json(item) : new Response('not found', { status: 404 });
    }
    const source = SOURCES.find((s) => s.feedUrl === url);
    if (!source) return new Response('not found', { status: 404 });
    return new Response(readFileSync(new URL(`${source.id}.xml`, FIXTURES)), {
      status: 200,
      headers: { 'content-type': 'application/xml', etag: `"${source.id}-v1"` },
    });
  }) as typeof fetch;
}

/** A mock LLM that streams the given JSON text in small chunks, like a real model. */
export function mockModel(json: string): MockLanguageModelV4 {
  const deltas = json.match(/.{1,12}/gs) ?? [];
  return new MockLanguageModelV4({
    modelId: 'mock-model',
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [
          { type: 'stream-start', warnings: [] },
          { type: 'text-start', id: 't1' },
          ...deltas.map((delta) => ({ type: 'text-delta' as const, id: 't1', delta })),
          { type: 'text-end', id: 't1' },
          {
            type: 'finish',
            finishReason: { unified: 'stop', raw: undefined },
            usage: {
              inputTokens: { total: 120, noCache: 120, cacheRead: undefined, cacheWrite: undefined },
              outputTokens: { total: 60, text: 60, reasoning: undefined },
            },
          },
        ],
      }),
    }),
  });
}

export const GOOD_SUMMARY = JSON.stringify({
  headlineEn: 'Nvidia posts record revenue',
  summaryEn: 'Nvidia reported record quarterly revenue driven by demand for AI chips.',
  headlineZh: '英伟达营收创纪录',
  summaryZh: '英伟达公布创纪录的季度营收，主要受 AI 芯片需求推动。',
  vocabulary: [
    { term: 'revenue', definitionEn: 'Money a company earns from its business', glossZh: '营收' },
    { term: 'quarterly', definitionEn: 'Happening every three months', glossZh: '每季度的' },
    { term: 'demand', definitionEn: 'How much people want to buy something', glossZh: '需求' },
  ],
});

/** The Step 8 self-check's passing verdict, as the mock model returns it. */
export const CHECK_OK = JSON.stringify({ problems: [] });

/** A failing fact-check answer whose claim quotes `GOOD_SUMMARY`, so it counts. */
export const CHECK_FAIL = JSON.stringify({
  problems: [
    {
      claim: 'record quarterly revenue',
      sourceSays: 'not stated in the sources',
      mismatch: 'the sources give no revenue figure',
      kind: 'not-stated',
      isError: true,
    },
  ],
});

/** The vocabulary check passing every card of a summary (card numbers are 1-based). */
export const VOCABULARY_OK = JSON.stringify({
  cards: [1, 2, 3, 4, 5].map((n) => ({ n, isName: false, reason: 'correct', ok: true })),
});

/**
 * A mock LLM that answers both model calls a story now makes (Step 8): prompts
 * carrying the check prompt's "fact-checker" marker get `CHECK_OK`; everything
 * else gets `GOOD_SUMMARY`. Tests that need a failing check build their own
 * dispatching mock the same way.
 */
export function newsroomModel(): MockLanguageModelV4 {
  const summary = mockModel(GOOD_SUMMARY);
  const check = mockModel(CHECK_OK);
  const vocabulary = mockModel(VOCABULARY_OK);
  const relevance = mockModel('yes');
  return new MockLanguageModelV4({
    modelId: 'mock-model',
    doStream: async (options) => {
      const prompt = JSON.stringify(options.prompt);
      if (prompt.includes('fact-checker')) return check.doStream(options);
      if (prompt.includes('vocabulary card checker')) return vocabulary.doStream(options);
      // Step 10: the HN relevance check — the fixture HN stories are all AI stories.
      if (prompt.includes('relevance filter')) return relevance.doStream(options);
      return summary.doStream(options);
    },
  });
}

/** One recorded export PUT, in call order. */
export interface RecordedExportPut {
  key: string;
  body: string;
  contentType: string;
}

/** The export uploader tests get by default: records every PUT, never touches the network. */
export interface RecordingExportUploader extends EditionUploader {
  puts: RecordedExportPut[];
}

export function recordingExportUploader(): RecordingExportUploader {
  const puts: RecordedExportPut[] = [];
  return {
    puts,
    async put(input) {
      // Text bodies are kept as written; audio bytes as base64.
      const body = typeof input.body === 'string' ? input.body : Buffer.from(input.body).toString('base64');
      puts.push({ ...input, body });
    },
  };
}

export function testDeps(overrides: Partial<ActivityDeps> = {}): ActivityDeps {
  return {
    db: openDb(':memory:'),
    model: newsroomModel(),
    modelName: 'mock-model',
    fetch: fixtureFetch(),
    now: () => NOW,
    dataDir: mkdtempSync(join(tmpdir(), 'newsroom-test-')),
    editionTimeZone: 'America/Toronto',
    maxItemAgeHours: 24 * 365 * 10, // fixtures keep their real publish dates
    maxItemsPerFeed: 30,
    // Step 12: suites must never reach the real R2 bucket — on a machine
    // with the real secrets file, the un-seamed export would PUT fixture
    // editions into production and overwrite the live index.
    exportUploader: recordingExportUploader(),
    // Page excerpts: the address check resolves every host name; suites
    // never touch real DNS (PR #31 review, S4). A public documentation-free
    // address, so fixture hosts pass the check.
    lookupHost: async () => ['93.184.215.14'],
    checkWake: async () => ({ sustainable: true, reason: 'awake' }),
    ...overrides,
  };
}
