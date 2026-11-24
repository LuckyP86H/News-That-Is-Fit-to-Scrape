import { describe, expect, test } from 'vitest';
import { StorySummary } from '../src/index.ts';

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
