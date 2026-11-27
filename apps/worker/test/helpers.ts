import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SOURCES } from '@newsroom/core';
import { openDb } from '@newsroom/core/db';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import type { ActivityDeps } from '../src/activities/index.ts';

export const NOW = new Date('2026-11-22T12:00:00Z');
const FIXTURES = new URL('./fixtures/', import.meta.url);

/** fetch() that serves the trimmed feed fixtures, with per-URL overrides for error cases. */
export function fixtureFetch(overrides: Record<string, () => Response> = {}): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (overrides[url]) return overrides[url]();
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
export const CHECK_OK = JSON.stringify({ ok: true, problems: [] });

/**
 * A mock LLM that answers both model calls a story now makes (Step 8): prompts
 * carrying the check prompt's "fact-checker" marker get `CHECK_OK`; everything
 * else gets `GOOD_SUMMARY`. Tests that need a failing check build their own
 * dispatching mock the same way.
 */
export function newsroomModel(): MockLanguageModelV4 {
  const summary = mockModel(GOOD_SUMMARY);
  const check = mockModel(CHECK_OK);
  return new MockLanguageModelV4({
    modelId: 'mock-model',
    doStream: async (options) => {
      if (JSON.stringify(options.prompt).includes('fact-checker')) return check.doStream(options);
      return summary.doStream(options);
    },
  });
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
    ...overrides,
  };
}
