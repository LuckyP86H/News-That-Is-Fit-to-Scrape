import { describe, expect, test } from 'vitest';
import { formatDroppedVocabulary, vocabularyRuleProblem } from '../src/index.ts';

const context = { earlier: [] as string[], sourceText: 'Acme releases an open-source query engine.' };
const card = (term: string, definitionEn: string, glossZh: string) => ({ term, definitionEn, glossZh });

describe('vocabularyRuleProblem', () => {
  test('lets ordinary cards through, including a brand name kept in English', () => {
    expect(
      vocabularyRuleProblem(card('query engine', 'Software that runs queries', '查询引擎'), context),
    ).toBeUndefined();
    expect(vocabularyRuleProblem(card('Acme', 'The company releasing the engine', 'Acme'), context)).toBeUndefined();
    expect(vocabularyRuleProblem(card('open-source', 'With public source code', '开源'), context)).toBeUndefined();
  });

  test.each([
    ['bracket placeholder', card('Acme', '[Brand/Product Name]', '[品牌/产品名称]'), 'placeholder'],
    ['admitted unknown', card('Acme', 'Not defined in the source text.', '来源文本中未定义'), 'placeholder'],
    ['source talk', card('Acme', 'A name in the provided source', '公司'), 'source material'],
    ['Chinese source talk', card('engine', 'An engine', '引擎（此处保留英文原名）'), 'source material'],
    ['prompt word', card('fact-check', 'Verifying a claim', '事实核查'), "writer's instructions"],
    ['circular', card('Acme', 'Acme.', 'Acme'), 'repeats the term'],
  ])('rejects a %s', (_label, input, reason) => {
    expect(vocabularyRuleProblem(input, context)).toContain(reason);
  });

  test('keeps a prompt word the story really uses', () => {
    const sourceText = 'A new fact-check tool ships today.';
    expect(
      vocabularyRuleProblem(card('fact-check', 'Verifying a claim', '事实核查'), { earlier: [], sourceText }),
    ).toBeUndefined();
  });

  test('rejects a duplicate term regardless of case', () => {
    expect(vocabularyRuleProblem(card('Engine', 'A motor', '引擎'), { ...context, earlier: ['engine'] })).toContain(
      'duplicate',
    );
  });
});

test('formatDroppedVocabulary sorts by story and names unchecked cards', () => {
  expect(
    formatDroppedVocabulary([
      { storyId: 9, term: 'Widget', status: 'failed', reason: 'guessed from the name' },
      { storyId: 2, status: 'unchecked', reason: 'the vocabulary check did not complete' },
    ]),
  ).toBe(
    'story 2 all cards (unchecked: the vocabulary check did not complete); story 9 "Widget" (guessed from the name)',
  );
});
