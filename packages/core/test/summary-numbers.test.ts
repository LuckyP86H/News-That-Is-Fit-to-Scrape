// Regression cases for the free summary number check. Synthetic text in the
// shape of the 2026-12-01 drop ("over 30 teams" for "30 支队伍") and the
// 2026-11-30 slip ("1 million" for 133万).
import { describe, expect, test } from 'vitest';
import { summaryNumberProblems } from '../src/summary-numbers.ts';

const summary = (summaryEn: string, summaryZh = '') => ({
  headlineEn: 'A robot contest ends',
  summaryEn,
  headlineZh: '机器人比赛结束',
  summaryZh,
});
const source = (excerpt: string, title = 'Contest ends') => [{ title, excerpt }];

describe('numbers in a summary match the sources', () => {
  test('the 2026-12-01 fault: a qualifier added to a plain figure', () => {
    const found = summaryNumberProblems(summary('Over 30 teams entered the contest.'), source('共有 30 支队伍参赛。'));
    expect(found.join('\n')).toMatch(/"Over 30" adds a qualifier.*Drop "Over"/);
  });

  test('the same in Chinese, with the qualifier before or after', () => {
    const src = source('There were 30 teams.');
    expect(summaryNumberProblems(summary('', '超过 30 支队伍参赛。'), src).join('\n')).toMatch(/adds a qualifier/);
    expect(summaryNumberProblems(summary('', '30 多支队伍参赛。'), src).join('\n')).toMatch(/adds a qualifier/);
  });

  test('a qualifier the sources give must stay', () => {
    const found = summaryNumberProblems(summary('30 teams entered.'), source('More than 30 teams entered.'));
    expect(found.join('\n')).toMatch(/drops the qualifier.*More than 30/);
  });

  test('the 2026-11-30 slip: a figure no source states', () => {
    const found = summaryNumberProblems(summary('The app reached 1 million users.'), source('该应用用户达 133万。'));
    expect(found.join('\n')).toMatch(/"1 million" is not a figure any source states/);
  });

  test('the same figure in another language or scale passes', () => {
    const src = source('融资 45亿元，用户 133万，共 30 支队伍。');
    expect(
      summaryNumberProblems(
        summary(
          'It raised 4.5 billion yuan, has 1.33 million users and 30 teams.',
          '融资 45 亿元，用户 133 万，30 支队伍。',
        ),
        src,
      ),
    ).toEqual([]);
  });

  test('a qualifier the sources also give, or a figure stated both ways, passes', () => {
    expect(summaryNumberProblems(summary('About 140 years.'), source('nearly 140 years'))).toEqual([]);
    expect(summaryNumberProblems(summary('Over 30 teams.'), source('Over 30 teams; 30 finished.'))).toEqual([]);
    expect(summaryNumberProblems(summary('30 teams.'), source('Over 30 teams; 30 finished.'))).toEqual([]);
  });

  test("small counts may be the writer's own", () => {
    expect(summaryNumberProblems(summary('Two labs and three teams took part.'), source('Labs took part.'))).toEqual(
      [],
    );
  });

  test('real-data false alarms stay quiet (2026-12-02 replay of stored summaries)', () => {
    // "over" meaning "during", an approximation added to an exact figure, a bare 万 or 亿, a month written as a word.
    expect(
      summaryNumberProblems(
        summary('20 agents ran 350 runs over four days.'),
        source('20 个智能体 4 天跑了 350 次实验。'),
      ),
    ).toEqual([]);
    expect(
      summaryNumberProblems(summary('It used about 40% of its budget.'), source('It used 40% of its budget.')),
    ).toEqual([]);
    expect(
      summaryNumberProblems(
        summary('Developers with 10,000 stars, and up to 100 million views.'),
        source('万星开发者入驻，亿级流量扶持。'),
      ),
    ).toEqual([]);
    expect(
      summaryNumberProblems(summary('', '将于 12 月 31 日关闭。'), source('It shuts down on December 31.')),
    ).toEqual([]);
  });

  test('a bare magnitude still has to be the same figure', () => {
    // 百亿 is ten billion, not one billion.
    expect(
      summaryNumberProblems(summary('Firms valued at over 1 billion USD.'), source('百亿具身独角兽。')).join('\n'),
    ).toMatch(/"1 billion" is not a figure/);
  });

  test('超, the short form of 超过, is a qualifier too (2026-12-02 eval)', () => {
    expect(summaryNumberProblems(summary('', '超 2000 款新游借助 AI。'), source('超过 2000 款借助 AI 制作。'))).toEqual(
      [],
    );
  });
});
