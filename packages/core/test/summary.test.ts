import { describe, expect, test } from 'vitest';
import { StorySummary, sourceMaterialProblems } from '../src/index.ts';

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

describe('StorySummary vocabulary bounds', () => {
  test('rejects fewer than 3 vocabulary items', () => {
    expect(StorySummary.safeParse(summaryWithVocabulary(2)).success).toBe(false);
    expect(() => StorySummary.parse(summaryWithVocabulary(2))).toThrow();
    expect(StorySummary.safeParse(summaryWithVocabulary(0)).success).toBe(false);
  });

  test('accepts 3, 4 and 5 vocabulary items', () => {
    for (const count of [3, 4, 5]) {
      expect(StorySummary.safeParse(summaryWithVocabulary(count)).success).toBe(true);
      expect(StorySummary.parse(summaryWithVocabulary(count)).vocabulary).toHaveLength(count);
    }
  });

  test('rejects more than 5 vocabulary items', () => {
    expect(StorySummary.safeParse(summaryWithVocabulary(6)).success).toBe(false);
    expect(() => StorySummary.parse(summaryWithVocabulary(6))).toThrow();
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
