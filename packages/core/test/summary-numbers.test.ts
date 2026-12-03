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

  test('Chinese upper/lower bounds and post-qualifiers are recognized (2026-12-02 drops)', () => {
    // 最高可达 + plain lead mention (story 100 shape): "up to 2,200" is faithful.
    expect(
      summaryNumberProblems(
        summary('Inference speed reaches up to 2,200 tokens/s.', '推理速度最高可达 2200 Token/s。'),
        source('2200 Token/s。新模型推理速度最高可达 2200 Token/s。'),
      ),
    ).toEqual([]);
    // 最高可达同类模型的 5 倍 / 最高可实现 5 倍 (story 105 shape): "up to 5x" is faithful.
    expect(
      summaryNumberProblems(
        summary('Throughput is up to 5 times higher than peers.', '吞吐量最高可达同类模型的 5 倍。'),
        source('Super 版本的 Token 吞吐量最高可达同类模型的 5 倍，基准测试中最高可实现 5 倍吞吐量。'),
      ),
    ).toEqual([]);
    // 30B以上 (story 101 shape): "over 30B" and "超 30B" are faithful.
    expect(
      summaryNumberProblems(
        summary('A 3B model beat models with over 30B parameters.', '3B 模型超越多款超 30B 模型。'),
        source('以 3B 参数规模超越多款 30B 以上国际大模型。'),
      ),
    ).toEqual([]);
    // "less than 250 tons" matched by Chinese lower-bound phrases and threshold wording (story 115 shape).
    const limitSource = source('Rules are lighter for projects that emit less than 250 tons of pollutants.');
    for (const zh of [
      '排放低于 250 吨的项目适用较宽松规则。',
      '排放少于 250 吨的项目适用较宽松规则。',
      '排放不足 250 吨的项目适用较宽松规则。',
      '排放 250 吨以下的项目适用较宽松规则。',
      '排放 250 吨以内的项目适用较宽松规则。',
      '项目试图规避 250 吨上限。',
    ]) {
      expect(
        summaryNumberProblems(summary('Projects under the 250-ton threshold face lighter rules.', zh), limitSource),
        zh,
      ).toEqual([]);
    }
    // Embedded 多/余 inside Chinese scaled figures ("20 多万") counts as hedged.
    expect(
      summaryNumberProblems(summary('Over 200,000 units shipped.', '出货超 20 万台。'), source('出货 20 多万台。')),
    ).toEqual([]);
    // English "sub-" matches Chinese "以下" ("sub-1T" for "1T 以下").
    expect(
      summaryNumberProblems(
        summary('Ranks first among sub-1T models.', '1T 以下模型排名第一。'),
        source('1T 以下全球第一！'),
      ),
    ).toEqual([]);
  });

  test('added-qualifier feedback never tells the writer the source states the figure "exactly"', () => {
    const found = summaryNumberProblems(summary('Over 30 teams entered the contest.'), source('共有 30 支队伍参赛。'));
    expect(found).toHaveLength(1);
    expect(found[0]).not.toMatch(/\bexactly\b/i);
  });
});
