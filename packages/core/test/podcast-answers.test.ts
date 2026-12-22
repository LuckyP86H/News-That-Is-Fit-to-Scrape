import { describe, expect, test } from 'vitest';
import {
  type AnswerVerdict,
  answerProblems,
  answerVerdictFor,
  type EpisodeScript,
  parseTargetedProblems,
  questionPairs,
} from '../src/index.ts';

const turn = (speaker: string, text: string, kind = 'observe') => ({ speaker, text, kind });
const script = (turns: ReturnType<typeof turn>[], kind = 'story'): EpisodeScript =>
  ({
    language: 'en',
    date: '2026-01-02',
    title: 'T',
    description: 'D',
    segments: [
      { kind: 'open', title: 'Welcome', turns: [turn('Mia', 'Hello.'), turn('Leo', 'Hi.')] },
      { kind, title: 'S', storyId: 1, turns },
    ],
  }) as EpisodeScript;
const verdict = (...answers: [number, string, string][]): AnswerVerdict => ({
  answers: answers.map(([t, asks, answer]) => ({ turn: t, asks, answer })),
});

describe('(2026-12-22 the hosts sound like two separate narrations) every question gets its own answer', () => {
  const pairs = questionPairs(
    script([
      turn('Mia', 'Four states sued Contoso? <short pause>'),
      turn('Leo', 'Attorneys general are the top legal officers of a state.'),
      turn('Mia', 'Who runs it now?'),
      turn('Leo', 'Right, |mm| Northwind does, since May.'),
    ]),
  );

  test('finds each question put to the other host, numbered over the whole script', () => {
    expect(pairs.map((p) => p.turn)).toEqual([3, 5]);
  });

  test('a definition instead of the answer is a finding on the reply, and only that turn is repaired', () => {
    const problems = answerProblems(
      pairs,
      verdict([3, 'whether four states sued', ''], [5, 'who', 'Northwind does']),
      'en',
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^Turn 4: does not answer turn 3, which asks: whether four states sued/);
    expect(parseTargetedProblems(problems.join('\n'), 6)?.turns).toEqual([4]);
    // The first weekly draft repaired with "say so" came back with "No answer on that yet", which the
    // checker rejects as a claim about the reporting, so the two rules failed each other's fix.
    expect(problems[0]).toContain('never with a claim that nobody has said');
  });

  test('words the reply does not contain are no answer; tags and punctuation do not matter', () => {
    expect(
      answerProblems(pairs, verdict([3, 'x', 'Yes, four'], [5, 'who', 'Right, Northwind does']), 'en'),
    ).toHaveLength(1);
  });

  test('an answer after a sentence of context comes too late', () => {
    const late = questionPairs(
      script([
        turn('Mia', 'What do they say?'),
        turn(
          'Leo',
          'The statements were filed on Wednesday as part of a lawsuit from four states. The policy was loosened a week before launch.',
        ),
      ]),
    );
    const [problem] = answerProblems(late, verdict([3, 'what they say', 'The policy was loosened']), 'en');
    expect(problem).toMatch(/^Turn 4: answers turn 3 only after 14 words of context/);
  });

  test('a Mandarin answer is found and its lead counted in characters', () => {
    const zh = questionPairs(script([turn('小雨', '标签能指出哪块被改过吗？'), turn('阿哲', '不能。只能说明用过。')]));
    expect(answerProblems(zh, verdict([3, '能不能', '不能']), 'zh')).toEqual([]);
  });

  test('a verdict that skips a question is not valid, so none goes unjudged', () => {
    const schema = answerVerdictFor(pairs);
    expect(schema.safeParse(verdict([3, 'x', ''])).success).toBe(false);
    expect(schema.safeParse(verdict([3, 'x', ''], [5, 'y', 'z'])).success).toBe(true);
    // Exactly one entry each: a duplicate or an unlisted turn is not a verdict.
    expect(schema.safeParse(verdict([3, 'x', ''], [3, 'x', 'Yes'], [5, 'y', 'z'])).success).toBe(false);
    expect(schema.safeParse(verdict([3, 'x', ''], [5, 'y', 'z'], [99, 'w', 'q'])).success).toBe(false);
    expect(schema.safeParse(verdict([3, '', ''], [5, 'y', 'z'])).success).toBe(false);
  });

  test('a short answer inside another word is no answer', () => {
    const no = questionPairs(script([turn('Mia', 'Does it ship Friday?'), turn('Leo', 'Northwind does, since May.')]));
    expect(answerProblems(no, verdict([3, 'whether it ships', 'no']), 'en')).toHaveLength(1);
    const yes = questionPairs(script([turn('Mia', 'Did it ship?'), turn('Leo', 'Yesterday it shipped, quietly.')]));
    expect(answerProblems(yes, verdict([3, 'whether it shipped', 'yes']), 'en')).toHaveLength(1);
    // Nor may the quote join words across a sentence the replier spoke separately.
    const joined = questionPairs(script([turn('Mia', 'Who runs it?'), turn('Leo', 'North. Wind does the rest.')]));
    expect(answerProblems(joined, verdict([3, 'who', 'Northwind does']), 'en')).toHaveLength(1);
  });

  test.each([
    ['en', 'What does it cost?', 'It costs $5.50 a month, up from four.', '$5.50 a month'],
    ['en', 'Who filed it?', 'Four U.S. states did, on Tuesday.', 'Four U.S. states did'],
    ['en', 'Did they agree?', 'Yes. All four of them.', 'Yes. All four of them.'],
    ['zh', '标签能指出哪块被改过吗？', '不能。只能说明用过。', '不能。只能说明用过'],
  ] as const)('(%s) an answer copied with its own full stops is found: %s', (language, asked, reply, quote) => {
    const pairs = questionPairs(script([turn('Mia', asked), turn('Leo', reply)]));
    expect(answerProblems(pairs, verdict([3, 'it', quote]), language)).toEqual([]);
  });

  test('a question ending ?! or 吗。 is still a question', () => {
    expect(questionPairs(script([turn('Mia', 'Who runs it now?!'), turn('Leo', 'Northwind does.')]))).toHaveLength(1);
    expect(questionPairs(script([turn('小雨', '标签能指出哪块被改过吗。'), turn('阿哲', '不能。')]))).toHaveLength(1);
  });

  test('the close may leave a question with the listener', () => {
    expect(questionPairs(script([turn('Mia', 'Who checks it?'), turn('Leo', 'Worth a thought.')], 'close'))).toEqual(
      [],
    );
  });
});
