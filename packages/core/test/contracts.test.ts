import { describe, expect, test } from 'vitest';
import {
  type DailyEditionInput,
  DEFAULT_APPROVAL_TIMEOUT,
  type DroppedVocabularyCard,
  formatDroppedVocabulary,
  formatPageExcerpts,
  parseApprovalTimeoutMs,
  storyDropReasonForError,
  validateDailyEditionInput,
} from '../src/contracts.ts';
import { getEditionStories, getVerifiedVocabularyForEdition, openDb, schema } from '../src/db/index.ts';
import { PROMPT_VERSION } from '../src/summary.ts';

describe('parseApprovalTimeoutMs', () => {
  test('parses the units the plan uses', () => {
    expect(parseApprovalTimeoutMs('2 hours')).toBe(2 * 3_600_000);
    expect(parseApprovalTimeoutMs('30 minutes')).toBe(30 * 60_000);
    expect(parseApprovalTimeoutMs('5 seconds')).toBe(5_000);
    expect(parseApprovalTimeoutMs('500 ms')).toBe(500);
    expect(parseApprovalTimeoutMs('1 day')).toBe(86_400_000);
    expect(parseApprovalTimeoutMs('2500')).toBe(2_500);
    expect(parseApprovalTimeoutMs(DEFAULT_APPROVAL_TIMEOUT)).toBe(2 * 3_600_000);
  });

  test('rejects unparseable or non-positive values', () => {
    expect(() => parseApprovalTimeoutMs('a while')).toThrow(/Invalid approval timeout/);
    expect(() => parseApprovalTimeoutMs('0 seconds')).toThrow(/Invalid approval timeout/);
    expect(() => parseApprovalTimeoutMs('3 fortnights')).toThrow(/Invalid approval timeout/);
    expect(() => parseApprovalTimeoutMs('')).toThrow(/Invalid approval timeout/);
  });
});

describe('storyDropReasonForError (LEARNING.md proposal 2: dropped-story reasons)', () => {
  test('a SummaryCheckFailed failure at the top level is summary-check-failed', () => {
    expect(
      storyDropReasonForError({ type: 'SummaryCheckFailed', message: 'summary failed the fact check twice' }),
    ).toBe('summary-check-failed');
  });

  test('SummaryCheckFailed nested in a child-failure-shaped cause chain is found', () => {
    // The shape a rejected storyWorkflow child reaches the parent in:
    // ChildWorkflowFailure -> (cause) Activity/Workflow failure -> ApplicationFailure.
    const childFailure = {
      name: 'ChildWorkflowFailure',
      cause: {
        name: 'WorkflowFailure',
        cause: { name: 'ApplicationFailure', type: 'SummaryCheckFailed', message: 'check failed twice' },
      },
    };
    expect(storyDropReasonForError(childFailure)).toBe('summary-check-failed');
  });

  test('SummaryCheckFailed inside a failure/applicationFailureInfo object is found', () => {
    const failure = { failure: { applicationFailureInfo: { type: 'SummaryCheckFailed' } } };
    expect(storyDropReasonForError(failure)).toBe('summary-check-failed');
  });

  test('an unrelated failure chain is a generic failed', () => {
    const other = { name: 'ChildWorkflowFailure', cause: { type: 'ActivityFailed', message: 'model is down' } };
    expect(storyDropReasonForError(other)).toBe('failed');
    expect(storyDropReasonForError(new Error('model is down'))).toBe('failed');
  });

  test('non-object inputs are safe and generic', () => {
    expect(storyDropReasonForError(undefined)).toBe('failed');
    expect(storyDropReasonForError(null)).toBe('failed');
    expect(storyDropReasonForError('SummaryCheckFailed')).toBe('failed');
    expect(storyDropReasonForError(42)).toBe('failed');
  });

  test('cyclic cause chains terminate', () => {
    const cyclic: Record<string, unknown> = { type: 'SomethingElse' };
    cyclic.cause = cyclic;
    expect(storyDropReasonForError(cyclic)).toBe('failed');
  });

  test('a hostile object with a throwing getter yields failed instead of throwing (fix round, Nit 1)', () => {
    const hostile: Record<string, unknown> = {};
    Object.defineProperty(hostile, 'boom', {
      enumerable: true,
      get() {
        throw new Error('hostile getter');
      },
    });
    expect(() => storyDropReasonForError(hostile)).not.toThrow();
    expect(storyDropReasonForError(hostile)).toBe('failed');
  });
});

describe('validateDailyEditionInput (Step 5 fix round: approval inputs validated early)', () => {
  test('absent approval fields are valid — the Step 4 history shape', () => {
    expect(() => validateDailyEditionInput({})).not.toThrow();
    expect(() => validateDailyEditionInput({ editionDate: '2026-11-22' })).not.toThrow();
  });

  test('both real approval modes and a valid timeout pass', () => {
    expect(() => validateDailyEditionInput({ approval: 'required', approvalTimeout: '2 hours' })).not.toThrow();
    expect(() => validateDailyEditionInput({ approval: 'auto' })).not.toThrow();
    expect(() => validateDailyEditionInput({ approvalTimeout: '45 seconds' })).not.toThrow();
  });

  test('an unrecognized approval value is refused, not treated as auto', () => {
    const bogus = { approval: 'whenever' } as unknown as DailyEditionInput;
    expect(() => validateDailyEditionInput(bogus)).toThrow(/Invalid approval mode "whenever"/);
    const numeric = { approval: 42 } as unknown as DailyEditionInput;
    expect(() => validateDailyEditionInput(numeric)).toThrow(/Invalid approval mode/);
  });

  test('a present-but-invalid approvalTimeout is refused', () => {
    expect(() => validateDailyEditionInput({ approval: 'required', approvalTimeout: 'a while' })).toThrow(
      /Invalid approval timeout/,
    );
    expect(() => validateDailyEditionInput({ approvalTimeout: '0 seconds' })).toThrow(/Invalid approval timeout/);
    const numeric = { approvalTimeout: 5000 } as unknown as DailyEditionInput;
    expect(() => validateDailyEditionInput(numeric)).toThrow(/Invalid approval timeout/);
  });
});

const PAGE_CASES: [Record<string, number>, string][] = [
  [{ enriched: 16, paywall: 1, 'unsupported-host': 1 }, '16 of 18 enriched (1 paywall, 1 unsupported-host)'],
  [{ enriched: 3 }, '3 of 3 enriched'],
  [{ 'no-text': 1, failed: 2, enriched: 0 }, '0 of 3 enriched (2 failed, 1 no-text)'],
];

describe('formatPageExcerpts (pinned to the console copy in apps/console/lib/progress.ts)', () => {
  test.each(PAGE_CASES)('%o → %s', (counts, line) => {
    expect(formatPageExcerpts(counts)).toBe(line);
  });
});

const DROPPED_VOCABULARY_CASES: [readonly DroppedVocabularyCard[], string][] = [
  [[], 'none'],
  [
    [{ storyId: 4, term: 'inference', reason: 'not verbatim in excerpt' }],
    '1 card — story 4 "inference" (not verbatim in excerpt)',
  ],
  [
    [
      { storyId: 9, term: 'quantization', reason: 'definition unsupported by source' },
      { storyId: 3, term: 'token', reason: 'gloss mismatches context' },
      { storyId: 3, term: 'agentic', reason: 'term absent from excerpt' },
    ],
    '3 cards — story 3 "agentic" (term absent from excerpt); story 3 "token" (gloss mismatches context); story 9 "quantization" (definition unsupported by source)',
  ],
];

describe('formatDroppedVocabulary (pinned to the console copy in apps/console/lib/progress.ts)', () => {
  test.each(DROPPED_VOCABULARY_CASES)('%o → %s', (cards, line) => {
    const snapshot = [...cards];
    expect(formatDroppedVocabulary(cards)).toBe(line);
    expect(cards).toEqual(snapshot);
  });
});

describe('getEditionStories & getVerifiedVocabularyForEdition (P1 prompt-version cliff + verified vocab)', () => {
  test('prefers PROMPT_VERSION when present, falls back to latest createdAt/promptVersion for historical rows, and returns editorial fields', () => {
    const db = openDb(':memory:');
    db.insert(schema.sources)
      .values([
        { id: 'src-a', name: 'Source A', feedUrl: 'https://a.example/rss', language: 'en' },
        { id: 'src-b', name: 'Source B', feedUrl: 'https://b.example/rss', language: 'en' },
      ])
      .run();
    const art1 = db
      .insert(schema.articles)
      .values({ sourceId: 'src-b', canonicalUrl: 'https://b.example/1', title: 'B1' })
      .returning({ id: schema.articles.id })
      .get();
    const art2 = db
      .insert(schema.articles)
      .values({ sourceId: 'src-a', canonicalUrl: 'https://a.example/2', title: 'A2' })
      .returning({ id: schema.articles.id })
      .get();

    // Story 1: historical legacy row stored only under 'v1' (createdAt fallback).
    const s1 = db
      .insert(schema.stories)
      .values({ editionDate: '2026-11-25', headline: 'Legacy story' })
      .returning({ id: schema.stories.id })
      .get();
    db.insert(schema.storyArticles)
      .values([
        { storyId: s1.id, articleId: art1.id },
        { storyId: s1.id, articleId: art2.id },
      ])
      .run();
    db.insert(schema.summaries)
      .values([
        {
          storyId: s1.id,
          promptVersion: 'v0',
          headlineEn: 'Oldest v0 headline',
          summaryEn: 'Oldest.',
          headlineZh: '旧标题',
          summaryZh: '旧摘要。',
          vocabulary: [],
          model: 'mock',
          createdAt: '2026-11-25T01:00:00.000Z',
        },
        {
          storyId: s1.id,
          promptVersion: 'v1',
          headlineEn: 'Historical v1 headline',
          summaryEn: 'Historical summary.',
          headlineZh: '历史标题',
          summaryZh: '历史摘要。',
          vocabulary: [{ term: 'latency', definitionEn: 'Response delay', glossZh: '延迟' }],
          model: 'mock',
          createdAt: '2026-11-25T02:00:00.000Z',
        },
      ])
      .run();

    // Story 2: has both 'v1' (newer timestamp) and PROMPT_VERSION (older timestamp); PROMPT_VERSION must win.
    const s2 = db
      .insert(schema.stories)
      .values({ editionDate: '2026-11-25', headline: 'Current prompt story' })
      .returning({ id: schema.stories.id })
      .get();
    db.insert(schema.summaries)
      .values([
        {
          storyId: s2.id,
          promptVersion: 'v1',
          headlineEn: 'Stale v1 headline',
          summaryEn: 'Stale.',
          headlineZh: '旧',
          summaryZh: '旧。',
          vocabulary: [],
          model: 'mock',
          createdAt: '2026-11-26T10:00:00.000Z',
        },
        {
          storyId: s2.id,
          promptVersion: PROMPT_VERSION,
          headlineEn: 'Current prompt headline',
          summaryEn: 'Current summary.',
          headlineZh: '当前标题',
          summaryZh: '当前摘要。',
          category: 'chips',
          significance: 'lead',
          whyItMattersEn: 'Supply shifts shape model training budgets.',
          whyItMattersZh: '供应变化影响模型训练预算。',
          vocabulary: [{ term: 'wafer', definitionEn: 'Silicon slice', glossZh: '晶圆' }],
          model: 'mock',
          createdAt: '2026-11-25T05:00:00.000Z',
        },
      ])
      .run();

    // Story 3: unsummarized story is left out.
    db.insert(schema.stories).values({ editionDate: '2026-11-25', headline: 'Failed story' }).run();

    const stories = getEditionStories(db, '2026-11-25');
    expect(stories).toHaveLength(2);
    expect(stories[0]).toEqual({
      storyId: s1.id,
      headlineEn: 'Historical v1 headline',
      summaryEn: 'Historical summary.',
      headlineZh: '历史标题',
      summaryZh: '历史摘要。',
      category: 'industry',
      significance: 'notable',
      whyItMattersEn: '',
      whyItMattersZh: '',
      vocabulary: [{ term: 'latency', definitionEn: 'Response delay', glossZh: '延迟' }],
      sources: [
        { name: 'Source B', url: 'https://b.example/1' },
        { name: 'Source A', url: 'https://a.example/2' },
      ],
    });
    expect(stories[1]).toEqual({
      storyId: s2.id,
      headlineEn: 'Current prompt headline',
      summaryEn: 'Current summary.',
      headlineZh: '当前标题',
      summaryZh: '当前摘要。',
      category: 'chips',
      significance: 'lead',
      whyItMattersEn: 'Supply shifts shape model training budgets.',
      whyItMattersZh: '供应变化影响模型训练预算。',
      vocabulary: [{ term: 'wafer', definitionEn: 'Silicon slice', glossZh: '晶圆' }],
      sources: [],
    });
  });

  test('getVerifiedVocabularyForEdition filters vocabularyVerdicts by passed === true and falls back on legacy rows', () => {
    const db = openDb(':memory:');

    // Story 1: P1 row with mixed verdicts (1 passed, 1 failed).
    const s1 = db
      .insert(schema.stories)
      .values({ editionDate: '2026-11-27', headline: 'Checked story' })
      .returning({ id: schema.stories.id })
      .get();
    db.insert(schema.summaries)
      .values({
        storyId: s1.id,
        promptVersion: PROMPT_VERSION,
        headlineEn: 'Checked headline',
        summaryEn: 'Summary.',
        headlineZh: '标题',
        summaryZh: '摘要。',
        vocabulary: [{ term: 'throughput', definitionEn: 'Units processed per second', glossZh: '吞吐量' }],
        vocabularyVerdicts: [
          {
            term: 'throughput',
            definitionEn: 'Units processed per second',
            glossZh: '吞吐量',
            passed: true,
          },
          {
            term: 'hallucinated-term',
            definitionEn: 'Not in source',
            glossZh: '无',
            passed: false,
            reason: 'term absent from excerpt',
          },
        ],
        model: 'mock',
      })
      .run();

    // Story 2: P1 row where every candidate failed (verdicts non-empty, 0 passed) -> returns none, no fallback.
    const s2 = db
      .insert(schema.stories)
      .values({ editionDate: '2026-11-27', headline: 'All pruned story' })
      .returning({ id: schema.stories.id })
      .get();
    db.insert(schema.summaries)
      .values({
        storyId: s2.id,
        promptVersion: PROMPT_VERSION,
        headlineEn: 'All pruned headline',
        summaryEn: 'Summary.',
        headlineZh: '标题',
        summaryZh: '摘要。',
        vocabulary: [{ term: 'stale', definitionEn: 'Should not surface', glossZh: '旧' }],
        vocabularyVerdicts: [
          {
            term: 'stale',
            definitionEn: 'Should not surface',
            glossZh: '旧',
            passed: false,
            reason: 'definition unsupported',
          },
        ],
        model: 'mock',
      })
      .run();

    // Story 3: legacy pre-P1 row ('v2', empty vocabularyVerdicts) -> falls back to summary.vocabulary.
    const s3 = db
      .insert(schema.stories)
      .values({ editionDate: '2026-11-27', headline: 'Legacy story' })
      .returning({ id: schema.stories.id })
      .get();
    db.insert(schema.summaries)
      .values({
        storyId: s3.id,
        promptVersion: 'v1',
        headlineEn: 'Legacy headline',
        summaryEn: 'Summary.',
        headlineZh: '标题',
        summaryZh: '摘要。',
        vocabulary: [{ term: 'benchmark', definitionEn: 'Standardized evaluation test', glossZh: '基准测试' }],
        vocabularyVerdicts: [],
        model: 'mock',
      })
      .run();

    expect(getVerifiedVocabularyForEdition(db, '2026-11-27')).toEqual([
      {
        storyId: s1.id,
        headlineEn: 'Checked headline',
        term: 'throughput',
        definitionEn: 'Units processed per second',
        glossZh: '吞吐量',
      },
      {
        storyId: s3.id,
        headlineEn: 'Legacy headline',
        term: 'benchmark',
        definitionEn: 'Standardized evaluation test',
        glossZh: '基准测试',
      },
    ]);
  });
});
