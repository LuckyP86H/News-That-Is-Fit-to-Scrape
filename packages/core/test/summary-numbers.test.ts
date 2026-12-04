// Regression cases for deterministic summary number checks (value existence)
// and side-by-side number-context extraction (for semantic qualifier checking
// by the model fact-checker).
import { describe, expect, test } from 'vitest';
import { summaryNumberContexts, summaryNumberProblems } from '../src/summary-numbers.ts';

const summary = (summaryEn: string, summaryZh = '') => ({
  headlineEn: 'A robot contest ends',
  summaryEn,
  headlineZh: '机器人比赛结束',
  summaryZh,
});
const source = (excerpt: string, title = 'Contest ends') => [{ title, excerpt }];

describe('summaryNumberProblems (deterministic numeric value gate)', () => {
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

  test("small counts may be the writer's own", () => {
    expect(summaryNumberProblems(summary('Two labs and three teams took part.'), source('Labs took part.'))).toEqual(
      [],
    );
  });

  test('bare Chinese magnitudes and localized dates pass without false alarms', () => {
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

  test('qualifiers in any phrasing are never false-alarmed by the value gate (2026-12-02 drops)', () => {
    expect(
      summaryNumberProblems(
        summary('Inference peaks at 2,200 tokens/s.', '推理速度封顶 2200 Token/s。'),
        source('万亿参数，2200 Token/s。推理速度最高可达 2200 Token/s。'),
      ),
    ).toEqual([]);
    expect(
      summaryNumberProblems(
        summary('Throughput is up to 5 times higher.', '吞吐量最高可达同类模型的 5 倍。'),
        source('Token 吞吐量最高可达同类模型的 5 倍。'),
      ),
    ).toEqual([]);
    expect(
      summaryNumberProblems(
        summary('A 3B model beat models over 30B.', '3B 模型超越多款超 30B 模型。'),
        source('以 3B 参数规模超越多款 30B 以上国际大模型。'),
      ),
    ).toEqual([]);
    expect(
      summaryNumberProblems(
        summary('Stays below the 250-ton threshold.', '排放低于 250 吨的项目适用较宽松规则。'),
        source('Federal rules are less stringent for projects that produce less than 250 tons.'),
      ),
    ).toEqual([]);
  });
});

describe('summaryNumberContexts (deterministic side-by-side grounding for the checker)', () => {
  test('pairs summary and source clauses side by side across English and Chinese scales', () => {
    const lines = summaryNumberContexts(
      summary(
        'Inference reaches up to 2,200 tokens/s and beats over 30B rivals.',
        '速度最高可达 2200 Token/s，超越超 30B 模型。',
      ),
      source('推理速度最高可达2200 Token/s！该模型超越了多款30B以上国际大模型。'),
    );
    const block = lines.join('\n');
    expect(block).toContain('- 2,200:');
    expect(block).toContain('Summary (EN): "Inference reaches up to 2,200 tokens/s');
    expect(block).toContain('Summary (ZH): "速度最高可达 2200 Token/s');
    expect(block).toContain('Sources: "推理速度最高可达2200 Token/s!"');
    expect(block).toContain('- 30B:');
    expect(block).toContain('30B以上国际大模型');
  });

  test('does not match a shorter number inside a longer one ("5" inside "15", 五 inside 十五)', () => {
    const lines = summaryNumberContexts(
      summary('Throughput is up to 5 times faster.', '吞吐量最高可达 5 倍。'),
      source('It is 15 times larger and up to 5 times faster. 十五倍规模，五倍吞吐量。'),
    );
    const block = lines.join('\n');
    expect(block).toContain('- 5:');
    expect(block).toContain('up to 5 times faster');
  });

  test('omits localized date parts with no numeric source match so the checker is not distracted', () => {
    const lines = summaryNumberContexts(summary('', '将于 12 月 31 日关闭。'), source('It shuts down on December 31.'));
    const block = lines.join('\n');
    expect(block).not.toContain('- 12:');
    expect(block).toContain('- 31:');
  });
});
