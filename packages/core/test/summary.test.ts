import { describe, expect, test } from 'vitest';
import {
  AUDIENCE_PROFILE,
  PROMPT_VERSION,
  StorySummary,
  SummaryCheck,
  sourceMaterialProblems,
  vocabularyCardProblems,
} from '../src/index.ts';

function vocabularyItem(term: string) {
  return { term, definitionEn: `Definition of ${term}`, glossZh: '释义' };
}

function summaryWithVocabulary(count: number) {
  return {
    headlineEn: 'Nvidia posts record revenue',
    summaryEn: 'Nvidia reported record quarterly revenue driven by demand for AI chips.',
    headlineZh: '英伟达营收创纪录',
    summaryZh: '英伟达公布创纪录的季度营收，主要受 AI 芯片需求推动。',
    vocabulary: Array.from({ length: count }, (_, i) => vocabularyItem(`term-${i + 1}`)),
  };
}

describe('StorySummary schema and v3 editorial contracts', () => {
  test('bumps PROMPT_VERSION to v3 and defines SDE III AUDIENCE_PROFILE', () => {
    expect(PROMPT_VERSION).toBe('v3');
    expect(AUDIENCE_PROFILE).toContain('SDE III');
  });

  test('accepts 0 through 5 vocabulary items so thin stories can emit zero cards', () => {
    for (const count of [0, 1, 2, 3, 4, 5]) {
      expect(StorySummary.safeParse(summaryWithVocabulary(count)).success).toBe(true);
      expect(StorySummary.parse(summaryWithVocabulary(count)).vocabulary).toHaveLength(count);
    }
  });

  test('rejects more than 5 vocabulary items', () => {
    expect(StorySummary.safeParse(summaryWithVocabulary(6)).success).toBe(false);
    expect(() => StorySummary.parse(summaryWithVocabulary(6))).toThrow();
  });

  test('accepts optional editorial metadata fields and rejects unknown enum values', () => {
    const withEditorial = {
      ...summaryWithVocabulary(2),
      category: 'chips',
      significance: 'lead',
      whyItMattersEn: 'Record datacenter GPU shipments set a new quarterly baseline.',
      whyItMattersZh: '数据中心 GPU 出货量创下新高，确立了新的季度基准。',
    };
    expect(StorySummary.safeParse(withEditorial).success).toBe(true);
    expect(StorySummary.safeParse({ ...withEditorial, category: 'sports' }).success).toBe(false);
    expect(StorySummary.safeParse({ ...withEditorial, significance: 'breaking' }).success).toBe(false);
  });
});

describe('SummaryCheck schema', () => {
  test('defaults vocabularyProblems to empty array when omitted by mock checkers', () => {
    expect(SummaryCheck.parse({ ok: true, problems: [] })).toEqual({
      ok: true,
      problems: [],
      vocabularyProblems: [],
    });
  });

  test('allows ok: true with non-empty vocabularyProblems so bad cards prune without failing the story', () => {
    const parsed = SummaryCheck.parse({
      ok: true,
      problems: [],
      vocabularyProblems: [{ term: 'ClickBench', reason: 'Definition guesses click-worthy headlines' }],
    });
    expect(parsed.ok).toBe(true);
    expect(parsed.vocabularyProblems).toEqual([
      { term: 'ClickBench', reason: 'Definition guesses click-worthy headlines' },
    ]);
  });

  test('enforces consistency between ok and summary problems', () => {
    expect(SummaryCheck.safeParse({ ok: true, problems: ['invented figure'] }).success).toBe(false);
    expect(SummaryCheck.safeParse({ ok: false, problems: [] }).success).toBe(false);
  });
});

describe('sourceMaterialProblems (LEARNING.md proposal 1)', () => {
  test('flags the 2026-11-27 story-2 meta-summary, in both languages', () => {
    const problems = sourceMaterialProblems({
      headlineEn: 'Title-only listing lacks body text for story on Claude',
      summaryEn:
        "The provided source consists solely of a Hacker News article titled 'Claude sabotaging SOTA ML research tasks.' The excerpt section contains no text.",
      headlineZh: '仅包含标题的帖子缺少关于 Claude 正文文本',
      summaryZh: '摘录部分没有任何文本，无法提供关于该主题的任何细节。',
    });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('describes the source material');
    expect(problems[0]).toContain('"excerpt"');
    expect(problems[0]).toContain('"摘录"');
  });

  test('each language is caught on its own', () => {
    const clean = summaryWithVocabulary(3);
    expect(sourceMaterialProblems({ ...clean, summaryEn: 'The excerpts do not say when.' })).toHaveLength(1);
    expect(sourceMaterialProblems({ ...clean, summaryZh: '来源正文为空。' })).toHaveLength(1);
  });

  test('passes a normal summary and an honest title-based one', () => {
    expect(sourceMaterialProblems(summaryWithVocabulary(3))).toEqual([]);
    // The 2026-11-27 story-1 shape: built from an HN title alone, and fine.
    expect(
      sourceMaterialProblems({
        headlineEn: 'Fields Medalists express concern over lack of research on AI and encryption',
        summaryEn:
          "Fields-winning mathematicians have voiced worries about an 'eerie silence' regarding research on protecting encryption against AI.",
        headlineZh: '菲尔兹奖得主担心人工智能与加密领域研究陷入诡异的沉寂',
        summaryZh: '菲尔兹奖得主对保护加密免受人工智能威胁的研究陷入沉寂表示担忧。',
      }),
    ).toEqual([]);
  });
});

describe('vocabularyCardProblems (P1 deterministic vocabulary guard)', () => {
  test('flags placeholder and missing-definition text in definitionEn or glossZh', () => {
    const problems = vocabularyCardProblems([
      { term: 'Claude', definitionEn: '[Brand/Product Name]', glossZh: '聊天机器人' },
      { term: 'ClickBench', definitionEn: 'Not defined in the source text', glossZh: '来源文本中未定义' },
      { term: 'Qwen', definitionEn: 'Open-weight model series', glossZh: '[品牌/产品名称]' },
      { term: 'Helios', definitionEn: 'Custom interconnect fabric', glossZh: '未提供定义' },
    ]);
    expect(problems.map((p) => p.term)).toEqual(['Claude', 'ClickBench', 'Qwen', 'Helios']);
  });

  test('flags prompt-scaffolding terms and meta-instructions leaked into definitions or glosses', () => {
    const problems = vocabularyCardProblems([
      { term: 'fact-check', definitionEn: 'Verifying factual accuracy', glossZh: '事实核查' },
      { term: 'excerpt', definitionEn: 'A short passage from an article', glossZh: '摘录' },
      { term: 'TensorRT', definitionEn: 'Inference optimizer; keep them in English', glossZh: '推理优化器' },
      { term: 'vLLM', definitionEn: 'High-throughput serving engine', glossZh: 'vLLM（此处保留英文原名）' },
      { term: 'NVLink', definitionEn: 'Mentioned in the provided source and excerpt section', glossZh: '高速互连' },
    ]);
    expect(problems.map((p) => p.term)).toEqual(['fact-check', 'excerpt', 'TensorRT', 'vLLM', 'NVLink']);
  });

  test('flags trivial SDE III baseline terms while allowing fixture business terms', () => {
    const trivial = vocabularyCardProblems([
      { term: 'AI', definitionEn: 'Artificial intelligence', glossZh: '人工智能' },
      { term: 'web apps', definitionEn: 'Applications running in browsers', glossZh: '网页应用' },
      { term: 'fun', definitionEn: 'Enjoyable activity', glossZh: '有趣的' },
      { term: 'enterprise', definitionEn: 'A large business organization', glossZh: '企业' },
      { term: 'API', definitionEn: 'Application programming interface', glossZh: '应用程序接口' },
    ]);
    expect(trivial.map((p) => p.term)).toEqual(['AI', 'web apps', 'fun', 'enterprise', 'API']);

    const goodFixtureCards = [
      { term: 'revenue', definitionEn: 'Money a company earns from its business', glossZh: '营收' },
      { term: 'quarterly', definitionEn: 'Happening every three months', glossZh: '每季度的' },
      { term: 'demand', definitionEn: 'How much people want to buy something', glossZh: '需求' },
    ];
    expect(
      vocabularyCardProblems(goodFixtureCards, {
        headlineEn: 'Nvidia posts record revenue',
        summaryEn: 'Nvidia reported record quarterly revenue driven by demand for AI chips.',
      }),
    ).toEqual([]);
  });

  test('flags subsequent case-insensitive duplicate terms in the same story', () => {
    const problems = vocabularyCardProblems([
      { term: 'LoRA', definitionEn: 'Low-rank adaptation of weights', glossZh: '低秩适应' },
      { term: 'lora', definitionEn: 'Low-rank adaptation method', glossZh: '低秩微调' },
    ]);
    expect(problems).toHaveLength(1);
    expect(problems[0]?.term).toBe('lora');
    expect(problems[0]?.reason).toContain('Duplicate');
  });

  test('flags ungrounded terms while passing specialized stems and SOTA <-> state-of-the-art', () => {
    const context = {
      headlineEn: 'Lab releases quantized SOTA model with speculative decoding',
      summaryEn: 'The open-weight release cuts memory bandwidth with 4-bit quantized weights.',
      sourceText: 'Source 1 (Blog)\nTitle: Speculative decoding & SOTA benchmarks\nExcerpt: (none)',
    };
    const problems = vocabularyCardProblems(
      [
        {
          term: 'speculative decoding',
          definitionEn: 'Draft-and-verify token generation technique',
          glossZh: '投机解码',
        },
        {
          term: 'quantization',
          definitionEn: 'Representing weights in lower numerical precision',
          glossZh: '量化',
        },
        {
          term: 'state-of-the-art',
          definitionEn: 'Highest achieved performance level on current benchmarks',
          glossZh: '最先进的',
        },
        {
          term: 'ClickBench',
          definitionEn: 'Analytical DBMS benchmark suite',
          glossZh: '分析型数据库基准测试',
        },
      ],
      context,
    );
    expect(problems.map((p) => p.term)).toEqual(['ClickBench']);
    expect(problems[0]?.reason).toContain('not grounded');
  });
});
