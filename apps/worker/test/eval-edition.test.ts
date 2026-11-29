import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, test } from 'vitest';
import {
  auditEdition,
  auditEditionWithModel,
  auditStoryProse,
  auditVocabularyCard,
  auditVocabularyCardWithModel,
  buildVocabCheckPrompt,
  createGeminiLanguageModel,
  type EvalEditionInput,
  formatAuditMarkdown,
  loadLiveModel,
  parseCliArgs,
  parseEditionJson,
  VocabModelVerdict,
} from '../src/eval-edition.ts';
import { mockModel } from './helpers.ts';

const WORKER_DIR = fileURLToPath(new URL('..', import.meta.url));
const FIXTURE_PATH = fileURLToPath(new URL('./fixtures/eval-editions.json', import.meta.url));
const goldenEdition: EvalEditionInput = parseEditionJson(readFileSync(FIXTURE_PATH, 'utf8'));

describe('eval-edition deterministic checks', () => {
  test('passes a clean high-signal SDE-III story and its domain vocabulary', () => {
    const cleanStory = goldenEdition.stories[0];
    expect(cleanStory).toBeDefined();
    if (!cleanStory) return;

    const singleReport = auditEdition({
      date: '2026-11-20',
      stories: [cleanStory],
    });

    expect(singleReport.summary).toEqual({
      storyCount: 1,
      cleanStoryCount: 1,
      flaggedStoryCount: 0,
      metaSummaryStoryCount: 0,
      editorialIssueStoryCount: 0,
      cardCount: 3,
      caughtErrorCount: 0,
      trivialForSdeCount: 0,
      cleanCardCount: 3,
    });
    expect(singleReport.stories[0]?.ok).toBe(true);
    expect(singleReport.stories[0]?.cards.map((c) => c.verdict)).toEqual(['clean', 'clean', 'clean']);
  });

  test('handles normal English inflections and coordinated noun phrases without false unanchored errors', () => {
    const context = {
      headlineEn: 'Fields Medalists back Embodied Intelligence Unicorns halting server chip shipments',
      summaryEn: 'Two academicians noted that thin wrappers around server chip shipments face export rules.',
      headlineZh: '菲尔兹奖得主支持具身智能独角兽',
      summaryZh: '两位院士指出服务器芯片发货封装受到出口规则约束。',
    };

    expect(
      auditVocabularyCard(
        { term: 'Fields Medal', definitionEn: 'Top mathematics prize.', glossZh: '菲尔兹奖' },
        context,
      ).verdict,
    ).toBe('clean');
    expect(
      auditVocabularyCard(
        { term: 'Unicorn', definitionEn: 'Private startup valued above 1B USD.', glossZh: '独角兽' },
        context,
      ).verdict,
    ).toBe('clean');
    expect(
      auditVocabularyCard(
        { term: 'academician', definitionEn: 'Member of a national academy of sciences.', glossZh: '院士' },
        context,
      ).verdict,
    ).toBe('clean');
    expect(
      auditVocabularyCard(
        { term: 'server shipments', definitionEn: 'Delivery of server hardware.', glossZh: '服务器发货' },
        context,
      ).verdict,
    ).toBe('clean');

    // Word-boundary stemming must NOT match "art" inside "article".
    const sotaOnlyContext = {
      headlineEn: 'SOTA ML benchmark article',
      summaryEn: 'An article comparing SOTA ML runs.',
      headlineZh: 'SOTA ML 基准文章',
      summaryZh: '一篇比较 SOTA ML 运行结果的文章。',
    };
    const expanded = auditVocabularyCard(
      {
        term: 'state-of-the-art',
        definitionEn: 'Highest level of current technical development.',
        glossZh: '最先进的',
      },
      sotaOnlyContext,
    );
    expect(expanded.verdict).toBe('caught-error');
    expect(expanded.category).toBe('unanchored-term');
  });

  test('catches compound-name decomposition traps (RustBench -> iron oxidation, ClickScope -> clickbait)', () => {
    const trapStory = goldenEdition.stories[1];
    expect(trapStory).toBeDefined();
    if (!trapStory) return;

    const rustBenchCard = trapStory.vocabulary[0];
    const clickScopeCard = trapStory.vocabulary[1];
    const cleanCard = trapStory.vocabulary[2];
    expect(rustBenchCard && clickScopeCard && cleanCard).toBeDefined();
    if (!rustBenchCard || !clickScopeCard || !cleanCard) return;

    const rustVerdict = auditVocabularyCard(rustBenchCard, trapStory);
    expect(rustVerdict.verdict).toBe('caught-error');
    expect(rustVerdict.category).toBe('semantic-mismatch');
    expect(rustVerdict.reason).toContain('metallurgy/iron-oxidation');

    const clickVerdict = auditVocabularyCard(clickScopeCard, trapStory);
    expect(clickVerdict.verdict).toBe('caught-error');
    expect(clickVerdict.category).toBe('semantic-mismatch');
    expect(clickVerdict.reason).toContain('clickbait/headline');

    const incrementalVerdict = auditVocabularyCard(cleanCard, trapStory);
    expect(incrementalVerdict.verdict).toBe('clean');
  });

  test('catches [Brand/Product Name] placeholders and "Not defined in the source text" refusals', () => {
    const placeholderStory = goldenEdition.stories[2];
    expect(placeholderStory).toBeDefined();
    if (!placeholderStory) return;

    const results = placeholderStory.vocabulary.map((card) => auditVocabularyCard(card, placeholderStory));
    expect(results[0]).toMatchObject({
      term: 'AcmeArk',
      verdict: 'caught-error',
      category: 'placeholder-definition',
    });
    expect(results[1]).toMatchObject({
      term: 'Radeon',
      verdict: 'caught-error',
      category: 'placeholder-definition',
    });
    expect(results[2]).toMatchObject({
      term: 'web apps',
      verdict: 'trivial-for-sde',
      category: 'trivial-for-sde',
    });
  });

  test('catches prompt leakage across term and glossZh, unanchored terms, and meta-summary stories', () => {
    const metaStory = goldenEdition.stories[3];
    expect(metaStory).toBeDefined();
    if (!metaStory) return;

    const proseFindings = auditStoryProse(metaStory);
    expect(proseFindings.some((f) => f.category === 'meta-summary')).toBe(true);

    const results = metaStory.vocabulary.map((card) => auditVocabularyCard(card, metaStory));
    expect(results[0]).toMatchObject({
      term: 'fact-check',
      verdict: 'caught-error',
      category: 'prompt-leakage',
    });
    // `fact-check` is both leaked from the prompt and absent from the story text.
    expect(results[0]?.findings.map((f) => f.category)).toContain('unanchored-term');

    expect(results[1]).toMatchObject({
      term: 'facts stated',
      verdict: 'caught-error',
      category: 'prompt-leakage',
    });
    expect(results[2]).toMatchObject({
      term: 'tinyinfer.cpp',
      verdict: 'caught-error',
      category: 'prompt-leakage',
    });
    expect(results[2]?.findings[0]?.field).toBe('glossZh');

    expect(results[3]).toMatchObject({
      term: 'speculative decoding',
      verdict: 'caught-error',
      category: 'unanchored-term',
    });
  });

  test('flags SDE-III editorial prose defects (translationese, PR fluff, headline bloat) and baseline filler', () => {
    const prStory = goldenEdition.stories[4];
    expect(prStory).toBeDefined();
    if (!prStory) return;

    const proseCategories = auditStoryProse(prStory).map((f) => f.category);
    expect(proseCategories).toContain('meta-summary');
    expect(proseCategories).toContain('translationese');
    expect(proseCategories).toContain('pr-fluff');
    expect(proseCategories).toContain('headline-bloat');

    const verdicts = prStory.vocabulary.map((card) => auditVocabularyCard(card, prStory).verdict);
    expect(verdicts).toEqual(['trivial-for-sde', 'trivial-for-sde', 'trivial-for-sde']);
  });

  test('formats a complete Markdown report with escaped table cells and exact columns', () => {
    const report = auditEdition(goldenEdition);
    expect(report.summary).toEqual({
      storyCount: 5,
      cleanStoryCount: 1,
      flaggedStoryCount: 4,
      metaSummaryStoryCount: 2,
      editorialIssueStoryCount: 1,
      cardCount: 16,
      caughtErrorCount: 8,
      trivialForSdeCount: 4,
      cleanCardCount: 4,
    });

    const md = formatAuditMarkdown(report);
    expect(md).toContain('# Edition Quality & Vocabulary Audit — 2026-11-20');
    expect(md).toContain('| Story # | Story Headline | Term | Verdict | Category | Reason |');
    expect(md).toContain(
      '| 1 | Open-weight robotics stack pairs KV cache quantization with Sim2Real policies | `Sim2Real` | `clean` | `clean` |',
    );
    expect(md).toContain('`caught-error` | `semantic-mismatch`');
    expect(md).toContain('`caught-error` | `placeholder-definition`');
    expect(md).toContain('`caught-error` | `prompt-leakage`');
    expect(md).toContain('`trivial-for-sde` | `trivial-for-sde`');
  });
});

describe('eval-edition live / LanguageModel checks', () => {
  test('VocabModelVerdict enforces agreement between ok, category, and reason', () => {
    expect(VocabModelVerdict.safeParse({ ok: true, category: 'clean', reason: '' }).success).toBe(true);
    expect(
      VocabModelVerdict.safeParse({ ok: false, category: 'bad-gloss', reason: 'Wrong Chinese sense' }).success,
    ).toBe(true);
    expect(VocabModelVerdict.safeParse({ ok: true, category: 'bad-gloss', reason: 'oops' }).success).toBe(false);
    expect(VocabModelVerdict.safeParse({ ok: false, category: 'clean', reason: '' }).success).toBe(false);
    expect(VocabModelVerdict.safeParse({ ok: false, category: 'semantic-mismatch', reason: '   ' }).success).toBe(
      false,
    );
  });

  test('short-circuits deterministic errors without calling the LanguageModel, and catches subtle errors via model', async () => {
    const cleanStory = goldenEdition.stories[0];
    const placeholderStory = goldenEdition.stories[2];
    expect(cleanStory && placeholderStory).toBeDefined();
    if (!cleanStory || !placeholderStory) return;

    const placeholderCard = placeholderStory.vocabulary[0];
    expect(placeholderCard).toBeDefined();
    if (!placeholderCard) return;

    const neverCalled = mockModel(JSON.stringify({ ok: true, category: 'clean', reason: '' }));
    const shortCircuited = await auditVocabularyCardWithModel(placeholderCard, placeholderStory, {
      model: neverCalled,
    });
    expect(shortCircuited.checkedBy).toBe('deterministic');
    expect(shortCircuited.verdict).toBe('caught-error');
    expect(neverCalled.doStreamCalls).toHaveLength(0);

    // Subtle Chinese gloss error caught by the mocked LanguageModel:
    const okStream = mockModel(JSON.stringify({ ok: true, category: 'clean', reason: '' }));
    const badGlossStream = mockModel(
      JSON.stringify({
        ok: false,
        category: 'bad-gloss',
        reason: 'Chinese gloss translates "export controls" as "import subsidy", inverting the meaning.',
      }),
    );
    const dispatchingModel = new MockLanguageModelV4({
      modelId: 'mock-vocab-checker',
      doStream: async (options) => {
        const promptText = JSON.stringify(options.prompt);
        expect(promptText).toContain('vocabulary fact-checker');
        if (promptText.includes('Term: export controls')) {
          return badGlossStream.doStream(options);
        }
        return okStream.doStream(options);
      },
    });

    const editionWithBadGloss: EvalEditionInput = {
      date: '2026-11-20',
      stories: [
        {
          ...cleanStory,
          vocabulary: cleanStory.vocabulary.map((c) =>
            c.term === 'export controls' ? { ...c, glossZh: '进口补贴' } : c,
          ),
        },
      ],
    };

    const liveReport = await auditEditionWithModel(editionWithBadGloss, {
      model: dispatchingModel,
      modelName: 'ollama:mock-vocab-checker',
    });

    expect(liveReport.mode).toBe('live');
    expect(liveReport.modelName).toBe('ollama:mock-vocab-checker');
    expect(liveReport.summary.caughtErrorCount).toBe(1);
    expect(liveReport.summary.cleanCardCount).toBe(2);
    const exportCard = liveReport.stories[0]?.cards.find((c) => c.term === 'export controls');
    expect(exportCard).toMatchObject({
      verdict: 'caught-error',
      category: 'bad-gloss',
      checkedBy: 'model',
    });
  });

  test('buildVocabCheckPrompt formats explicit source excerpts when provided', () => {
    const prompt = buildVocabCheckPrompt(
      { term: 'ClickBench', definitionEn: 'Analytical SQL benchmark.', glossZh: 'ClickBench' },
      {
        headlineEn: 'Agents beat ClickBench',
        summaryEn: 'Quickwit query time fell 31%.',
        headlineZh: 'Agent 超越 ClickBench',
        summaryZh: 'Quickwit 查询耗时降低 31%。',
        excerpts: [
          { title: '20 AI Agents', excerpt: 'Quickwit query latency dropped 31% on ClickBench.', source: 'QbitAI' },
        ],
      },
    );
    expect(prompt).toContain('vocabulary fact-checker');
    expect(prompt).toContain('Source 1 (QbitAI)');
    expect(prompt).toContain('Quickwit query latency dropped 31% on ClickBench.');
  });

  test('createGeminiLanguageModel and loadLiveModel support fake Gemini REST and Ollama selection safely', async () => {
    const recordedRequests: { url: string; apiKeyHeader: string | null }[] = [];
    const fakeGeminiFetch: typeof fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      const headers = new Headers(init?.headers);
      recordedRequests.push({ url, apiKeyHeader: headers.get('x-goog-api-key') });
      return Response.json({
        candidates: [
          {
            content: {
              parts: [{ text: JSON.stringify({ ok: true, category: 'clean', reason: '' }) }],
            },
          },
        ],
      });
    }) as typeof fetch;

    const geminiLoaded = loadLiveModel({
      provider: 'auto',
      env: { GEMINI_API_KEY: 'synthetic-test-key-not-real' },
      fetchImpl: fakeGeminiFetch,
    });
    expect(geminiLoaded.provider).toBe('gemini');
    expect(geminiLoaded.modelName).toBe('gemini-2.5-flash');

    const cleanStory = goldenEdition.stories[0];
    const cleanCard = cleanStory?.vocabulary[0];
    expect(cleanStory && cleanCard).toBeDefined();
    if (!cleanStory || !cleanCard) return;

    const res = await auditVocabularyCardWithModel(cleanCard, cleanStory, { model: geminiLoaded.model });
    expect(res.verdict).toBe('clean');
    expect(res.checkedBy).toBe('model');
    expect(recordedRequests).toHaveLength(1);
    expect(recordedRequests[0]?.url).toContain('gemini-2.5-flash:generateContent');
    expect(recordedRequests[0]?.apiKeyHeader).toBe('synthetic-test-key-not-real');

    // Without a Gemini key, auto falls back to Ollama without network I/O on construction.
    const ollamaLoaded = loadLiveModel({
      provider: 'auto',
      env: { NEWSROOM_MODEL: 'newsroom-qwen' },
    });
    expect(ollamaLoaded.provider).toBe('ollama');
    expect(ollamaLoaded.modelName).toBe('newsroom-qwen');

    // Explicit --provider=gemini without a key throws a clear error.
    expect(() => loadLiveModel({ provider: 'gemini', env: {} })).toThrow(/GEMINI_API_KEY/);

    // Direct Gemini adapter surfaces non-200 errors cleanly.
    const errorModel = createGeminiLanguageModel({
      apiKey: 'synthetic-key',
      fetchImpl: (async () => new Response('quota exceeded', { status: 429 })) as typeof fetch,
    });
    await expect(auditVocabularyCardWithModel(cleanCard, cleanStory, { model: errorModel })).rejects.toThrow(
      /Gemini API HTTP 429/,
    );

    // World-readable secrets file is rejected before reading credentials.
    const tempDir = mkdtempSync(join(tmpdir(), 'eval-secrets-test-'));
    const insecureFile = join(tempDir, 'secrets.env');
    writeFileSync(insecureFile, 'GEMINI_API_KEY=synthetic\n');
    chmodSync(insecureFile, 0o644);
    expect(() => loadLiveModel({ secretsFile: insecureFile })).toThrow(/chmod 600/);
  });
});

describe('eval-edition CLI', () => {
  test('parseCliArgs parses flags and rejects invalid inputs', () => {
    expect(parseCliArgs(['edition.json', '--live', '--provider=ollama', '--model=qwen3', '--format=json'])).toEqual({
      inputPath: 'edition.json',
      live: true,
      provider: 'ollama',
      modelName: 'qwen3',
      format: 'json',
      outPath: undefined,
    });
    expect(() => parseCliArgs([])).toThrow(/Usage: eval-edition/);
    expect(() => parseCliArgs(['a.json', '--unknown'])).toThrow(/Unknown flag/);
    expect(() => parseCliArgs(['a.json', '--provider=openai'])).toThrow(/Invalid --provider/);
  });

  test('runs cleanly as a Node 24 CLI on the synthetic golden fixture and fails fast on missing args', () => {
    const badRun = spawnSync(process.execPath, ['src/eval-edition.ts'], {
      cwd: WORKER_DIR,
      encoding: 'utf8',
      timeout: 30_000,
    });
    expect(badRun.status).toBe(1);
    expect(badRun.stderr).toContain('Usage: eval-edition');

    const mdRun = spawnSync(process.execPath, ['src/eval-edition.ts', 'test/fixtures/eval-editions.json'], {
      cwd: WORKER_DIR,
      encoding: 'utf8',
      timeout: 30_000,
    });
    expect(mdRun.status).toBe(0);
    expect(mdRun.stdout).toContain('# Edition Quality & Vocabulary Audit — 2026-11-20');
    expect(mdRun.stdout).toContain('`RustBench`');

    const jsonRun = spawnSync(
      process.execPath,
      ['src/eval-edition.ts', 'test/fixtures/eval-editions.json', '--format=json'],
      {
        cwd: WORKER_DIR,
        encoding: 'utf8',
        timeout: 30_000,
      },
    );
    expect(jsonRun.status).toBe(0);
    const parsed = JSON.parse(jsonRun.stdout) as { summary: { caughtErrorCount: number } };
    expect(parsed.summary.caughtErrorCount).toBe(8);
  });
});
