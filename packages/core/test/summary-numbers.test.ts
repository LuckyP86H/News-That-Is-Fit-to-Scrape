// Regression cases for deterministic summary number checks (value existence)
// and side-by-side number-context extraction (for semantic qualifier checking
// by the model fact-checker).
import { describe, expect, test } from 'vitest';
import { matchesSummaryNumber, summaryNumberContexts, summaryNumberProblems } from '../src/summary-numbers.ts';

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
      summaryNumberProblems(
        summary('Over a thousand founders and 100 startups attended.', '一千余位创始人和百余家企业参会。'),
        source('千余位创始人和百余家企业齐聚峰会。'),
      ),
    ).toEqual([]);
    expect(
      summaryNumberProblems(summary('', '将于 12 月 31 日关闭。'), source('It shuts down on December 31.')),
    ).toEqual([]);
  });

  test('idioms, distances, and vague Chinese prefixes do not masquerade as 100 or 1,000', () => {
    expect(
      summaryNumberProblems(summary('100 engineers built an encyclopedia.'), source('百度百科团队发布更新。')).join(
        '\n',
      ),
    ).toMatch(/"100" is not a figure/);
    expect(summaryNumberProblems(summary('A thousand teams joined.'), source('数千支队伍参与。')).join('\n')).toMatch(
      /"A thousand" is not a figure/,
    );
    expect(summaryNumberProblems(summary('100 schools debated.'), source('行业进入百家争鸣阶段。')).join('\n')).toMatch(
      /"100" is not a figure/,
    );
    expect(
      summaryNumberProblems(summary('1,000 products looked alike.'), source('业内产品千人一面，相隔近千里。')).join(
        '\n',
      ),
    ).toMatch(/"1,000" is not a figure/);
  });

  test('preserves Unicode superscript exponents, signed/fractional powers, full-width bases, and huge exponents', () => {
    expect(
      summaryNumberProblems(
        summary('Models trained under 10^26 FLOPs.', '训练算力不足 10²⁶ FLOPs。'),
        source('训练算力不足 １０²⁶ FLOPs。'),
      ),
    ).toEqual([]);
    expect(
      summaryNumberProblems(summary('Models trained under 1026 FLOPs.'), source('训练算力不足 １０²⁶ FLOPs。')).join(
        '\n',
      ),
    ).toMatch(/"1026" is not a figure/);
    expect(
      summaryNumberProblems(summary('Error rate fell to 10^-2 and 10^2.6 ops.'), source('Error rate 10⁻² at 10^2.6.')),
    ).toEqual([]);
    expect(
      summaryNumberProblems(summary('Cost dropped to 10^400 credits.'), source('Cost dropped to 20 credits.')).join(
        '\n',
      ),
    ).toMatch(/"400" is not a figure/);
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

  test('omits calendar date parts (month/day) so dates do not distract Numbers to verify', () => {
    const lines = summaryNumberContexts(
      summary('It shuts down on December 31 and January 4, 2027.', '将于 12 月 31 日关闭。'),
      source('It shuts down on December 31 and January 4, 2027.'),
    );
    expect(lines).toEqual([]);
  });

  test('does not split decimals or model versions at periods in extracted snippets (2026-12-05 stories 158 & 162)', () => {
    const lines = summaryNumberContexts(
      summary(
        'Model-15B-A2.5B reaches 3.6x throughput and uses 1/36.8 of baseline KV cache.',
        'Model-15B-A2.5B 的峰值吞吐量达到基线的 3.6 倍，全局 KV 占用仅为 1/36.8。',
      ),
      source('Model-15B-A2.5B 峰值吞吐达到传统基线的 3.6 倍，每个 token 的全局 KV 占用只有此前的 1/36.8。'),
    );
    const block = lines.join('\n');
    expect(block).toContain('3.6x throughput');
    expect(block).toContain('3.6 倍');
    expect(block).toContain('1/36.8');
    expect(block).toContain('Model-15B-A2.5B');
    expect(block).not.toContain('A2."');
    expect(block).not.toContain(' 3."');
  });

  test('excludes standalone calendar years and model IDs (including version-size chains and source side) while keeping bounded quantities and 1900-2100 counts', () => {
    const lines = summaryNumberContexts(
      summary(
        'In 2027, Northwind-6.2, Llama-3.1-8B, Qwen2.5-72B, Claude-4.5-200K, and Northwind-15B-A2.5B on GB200 beat over 30B rivals, stay below the 250-ton limit with sub-1T memory, ship 2000 cars with 1900 employees, and need less-than-30, up-to-30, and near-30 steps.',
      ),
      source(
        'Through most of 2027, Northwind-6.2, Llama-3.1-8B, Qwen2.5-72B, Claude-4.5-200K, and Northwind-15B-A2.5B on GB200 beat 30B以上 models, stay under 250 tons, fit 1T以下, deliver 2000 cars with 1900 employees, and run 30 steps.',
      ),
    );
    const block = lines.join('\n');
    expect(block).not.toContain('- 2027:');
    expect(block).not.toContain('- 6.2:');
    expect(block).not.toContain('- 8B:');
    expect(block).not.toContain('- 72B:');
    expect(block).not.toContain('- 200K:');
    expect(block).not.toContain('- 15B:');
    expect(block).not.toContain('- 2.5B:');
    expect(block).not.toContain('- 200:');
    expect(block).toContain('- 30B:');
    expect(block).toContain('- 250:');
    expect(block).toContain('- 1T:');
    expect(block).toContain('- 2000:');
    expect(block).toContain('- 1900:');
    expect(block).toContain('- 30:');
    expect(block).toContain('less-than-30');
    expect(block).toContain('up-to-30');
    expect(block).toContain('near-30');
  });

  test('does not ground a claimed quantity against a model-ID source snippet and breaks sentences cleanly after closing quotes', () => {
    const ungrounded = summaryNumberContexts(
      summary('The lab spent 72B tokens on training.'),
      source('The lab released Qwen2.5-72B last week.'),
    );
    expect(ungrounded).toEqual([]);

    const quoted = summaryNumberContexts(
      summary('He said "it beats 30B." Next it reached 40B.'),
      source('He said "it beats 30B." Next it reached 40B.'),
    ).join('\n');
    expect(quoted).toContain('He said "it beats 30B."');
    expect(quoted).not.toContain('30B." Next');
  });

  test('does not match integers inside decimals or powers, and skips season/event years and 3D/5G labels (2026-12-07 drops)', () => {
    // "3" must not match inside "3.6", and "10"/"26" must not match inside "10^26".
    const decimalAndPower = summaryNumberContexts(
      summary('Throughput hit 3.6x on 3 cards, and training used 10^26 FLOPs across 26 nodes.'),
      source('Throughput hit 3.6x on 3 cards, and training used 10^26 FLOPs across 26 nodes.'),
    ).join('\n');
    expect(decimalAndPower).toContain('- 3.6:');
    expect(decimalAndPower).toContain('on 3 cards');
    expect(decimalAndPower).toContain('- 10^26:');
    expect(decimalAndPower).toContain('- 26:');
    expect(decimalAndPower).toContain('across 26 nodes');

    // Season/half years ("In summer 2026", "by the first half of 2027"), event years ("2026 Boforum", "2026 论坛"), and "3D"/"5G" labels.
    const noise = summaryNumberContexts(
      summary(
        'In summer 2026, at the 2026 Boforum, a 3D simulator over 5G ran 40 tests ahead of the first half of 2027.',
        '2026 科学论坛上展示了 3D 模拟器，跑了 40 次测试。',
      ),
      source(
        'In summer 2026, at the 2026 Boforum (2026 科学论坛), a 3D simulator over 5G ran 40 tests by the first half of 2027.',
      ),
    ).join('\n');
    expect(noise).not.toContain('- 2026:');
    expect(noise).not.toContain('- 2027:');
    expect(noise).not.toContain('- 3:');
    expect(noise).not.toContain('- 5:');
    expect(noise).toContain('- 40:');
  });

  test('accepts scale-aware journalistic rounding of large figures and pairs them in context, while rejecting >5% or year shifts', () => {
    const src = source(
      'The verification suite checked 100,327 modules and 14,577,554 lines of proof at 51.48% load in 2027.',
    );
    expect(
      summaryNumberProblems(
        summary(
          'Suite checks over 100 thousand modules and 14 million lines at 51.5% load in 2027.',
          '验证套件检查了超 10 万个模块与超 1450 万行证明。',
        ),
        src,
      ),
    ).toEqual([]);

    const ctx = summaryNumberContexts(
      summary(
        'Suite checks over 100 thousand modules and 14 million lines.',
        '验证套件检查了超 10 万个模块与超 1450 万行证明。',
      ),
      src,
    ).join('\n');
    expect(ctx).toContain('- 14 million:');
    expect(ctx).toContain('- 1450 万:');
    expect(ctx).toContain('14,577,554');

    // Coarser-to-finer fabrications ($400M -> $410M) and year shifts (2027 -> 2020) still fail.
    expect(summaryNumberProblems(summary('Startup raised $410M.'), source('Startup raised $400M.'))).not.toEqual([]);
    expect(summaryNumberProblems(summary('Launch set for 2020.'), source('Launch set for 2027.'))).not.toEqual([]);
  });
});

describe('matchesSummaryNumber: the audit rounding table (proposal 2.4.4, 2026-12-15 story-327 and follow-ups)', () => {
  // [summary EN, summary ZH, source excerpt, passes?] — synthetic wording, the audit's own figures.
  const table: [string, string, string, boolean][] = [
    ['The suite checked 14.6 million lines.', '', 'The suite checked 14,577,554 lines of proof.', true],
    ['The suite checked 14 million lines.', '', 'The suite checked 14,577,554 lines of proof.', true],
    ['The suite checked over 14 million lines.', '', 'The suite checked 14,577,554 lines of proof.', true],
    ['', '验证套件检查了超过 1450 万行证明。', 'The suite checked 14,577,554 lines of proof.', true],
    ['The suite covers 100 thousand modules.', '套件覆盖约 10 万个模块。', 'It covers 100,327 modules.', true],
    ['The app reached 1 million users.', '', '该应用用户达 133万。', false],
    ['Launch is set for 2020.', '', 'Launch is set for 2027.', false],
    ['Load reached 51.5%.', '', 'Load reached 51.48%.', true],
    ['The round raised $1.2 billion.', '', 'The round raised $1.23B.', true],
    // From 1,000 the proposal allows a two-figure rounding; small counts, years and one-figure roundings stay exact.
    ['The cluster manages about 2,700 GPUs.', '', '涵盖 876 个机柜、2736 张 GPU 卡。', true],
    ['The cluster manages about 3,000 GPUs.', '', '涵盖 876 个机柜、2736 张 GPU 卡。', false],
    ['The cluster spans about 880 cabinets.', '', '涵盖 876 个机柜、2736 张 GPU 卡。', false],
    // Attached "bn" is a billion, like "B" and "billion".
    ['The round raised $1.2bn.', '', 'The company raised $1.23 billion.', true],
    // A Chinese compound figure is one number (1亿4577万 = 145,770,000).
    ['Funding reached 145.8 million yuan.', '融资达 1.46亿元。', '公司完成 1亿4577万元融资。', true],
    ['Funding reached 100 million yuan.', '', '公司完成 1亿4577万元融资。', false],
  ];
  test.each(table)('%s %s <- %s: passes=%s', (en, zh, excerpt, passes) => {
    const found = summaryNumberProblems(summary(en || 'A contest ends.', zh), source(excerpt));
    expect(found.length === 0, found.join('\n')).toBe(passes);
  });

  test('a same-precision decimal is never a rounding (2026-12-08 story-222: PUE 1.23 written as 1.22)', () => {
    // Figures up to 10 are left to the model check, but the matcher itself must never call them equal.
    expect(matchesSummaryNumber({ value: 1.22, text: '1.22' }, { value: 1.23, text: '1.23' })).toBe(false);
    expect(matchesSummaryNumber({ value: 1.2, text: '1.2' }, { value: 1.23, text: '1.23' })).toBe(true);
  });
});
