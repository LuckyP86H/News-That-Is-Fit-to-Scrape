// Regression cases for the script faults that stopped the 2026-12-01 English
// backfill. Synthetic text in the same shape as the real failures: the checker
// rejected "a hundred and forty years" for a story that said "nearly 140 years",
// and hosts saying what a report does not tell them.
import {
  applyScriptPatch,
  droppedQualifiers,
  type EpisodeMaterial,
  type EpisodeScript,
  hedgedOnlyNumbers,
  parseTargetedProblems,
  repeatedRejections,
  scriptProblems,
} from '@newsroom/core';
import { describe, expect, test } from 'vitest';

const DATE = '2026-11-27';

const material = (summaryEn: string): EpisodeMaterial => ({
  date: DATE,
  stories: [
    {
      storyId: 1,
      headlineEn: 'An old maths problem falls',
      summaryEn,
      whyEn: 'It shows a new proof method at work.',
      headlineZh: '一道老数学题被解决',
      summaryZh: '一道近 140 年的难题被解决。',
      whyZh: '展示了新的证明方法。',
      sources: [{ name: 'Example Wire', title: 'Old problem solved', excerpt: '', url: 'https://example.com/a' }],
    },
  ],
  words: [],
  recentEpisodes: [],
  firstEpisode: false,
});

/** Guard findings for one turn, minus the structure findings a one-turn script always gets. */
function turnProblems(text: string, summary: string): string[] {
  const script: EpisodeScript = {
    language: 'en',
    date: DATE,
    title: 'Test',
    description: 'Test',
    segments: [{ kind: 'open', title: 'Open', turns: [{ speaker: 'Mia', kind: 'react', text }] }],
  };
  return scriptProblems(script, {
    language: 'en',
    date: DATE,
    hosts: ['Mia', 'Leo'],
    material: material(summary),
    shape: { deepStories: 0, briefStories: 1, targetMinutes: 1 },
  }).filter((p) => p.startsWith('Turn 1'));
}

describe('numbers keep the qualifier the material gives them', () => {
  const summary = 'A problem that stood for nearly 140 years was solved this week.';

  test('the 2026-11-27 fault: "nearly 140 years" said as "a hundred and forty years"', () => {
    const found = turnProblems('A hundred and forty years, and it finally falls.', summary);
    expect(found.join('\n')).toMatch(/drops the qualifier.*nearly 140/);
  });

  test('the same number with a qualifier passes, before or after it', () => {
    for (const text of [
      'Nearly a hundred and forty years, and it finally falls.',
      'Almost a hundred and forty years, and it finally falls.',
      'About 140 years, and it finally falls.',
      'A hundred and forty years or so, and it finally falls.',
    ]) {
      expect(turnProblems(text, summary), text).toEqual([]);
    }
  });

  test('a number the material also states plainly needs no qualifier', () => {
    const plainToo = `${summary} The proof is 140 pages long.`;
    expect(turnProblems('A hundred and forty pages of proof.', plainToo)).toEqual([]);
  });

  test('the same figure twice in one text is judged at each place it appears', () => {
    // Digits are read before words, so position must not be assumed from order.
    expect([...hedgedOnlyNumbers(['Nearly 140 years on, the 140-page proof stands.']).keys()]).toEqual([]);
    expect(
      droppedQualifiers(
        'Nearly 140 years, a hundred and forty of them wasted.',
        hedgedOnlyNumbers(['nearly 140 years']),
      ),
    ).toHaveLength(1);
  });

  test('a shorter figure is not claimed inside a longer one that contains it', () => {
    // "5" must not be judged at the "5" inside "15", nor 五 inside 十五.
    expect([...hedgedOnlyNumbers(['It is 15 times faster, over 5 times the baseline.']).keys()]).toEqual([5]);
    expect([...hedgedOnlyNumbers(['十五倍的提升，超过五倍的基线。']).keys()]).toEqual([5]);
  });

  test('hedge forms stay recognized: units, thresholds, clause 其, plus, and 最近 is not 近', () => {
    expect([...hedgedOnlyNumbers(['50 万元以上。']).keys()]).toEqual([500000]);
    expect([...hedgedOnlyNumbers(['140 年左右。']).keys()]).toEqual([140]);
    expect([...hedgedOnlyNumbers(['高达其 10 倍。']).keys()]).toEqual([10]);
    expect([...hedgedOnlyNumbers(['30B+ parameters.']).keys()]).toEqual([30000000000]);
    expect([...hedgedOnlyNumbers(['a 250-ton cap.']).keys()]).toEqual([250]);
    expect(droppedQualifiers('250 tons shipped.', hedgedOnlyNumbers(['a 250-ton cap.']))).toHaveLength(1);
    expect([...hedgedOnlyNumbers(['最近 30 天。']).keys()]).toEqual([]);
  });

  test('bounds count as qualifiers too, in English and Chinese', () => {
    expect([...hedgedOnlyNumbers(['More than 300 teams entered.']).entries()]).toEqual([[300, 'More than 300']]);
    expect([...hedgedOnlyNumbers(['超过 300 支队伍参赛。']).keys()]).toEqual([300]);
    expect([...hedgedOnlyNumbers(['300 左右的队伍参赛。']).keys()]).toEqual([300]);
    expect(droppedQualifiers('Three hundred teams entered.', hedgedOnlyNumbers(['over 300 teams']))).toHaveLength(1);
  });
});

describe('hosts do not say what the reporting leaves out', () => {
  const summary = 'A lab rated a new chip for local inference.';

  test('the 2026-11-28 fault: "what the grade doesn\'t tell me"', () => {
    expect(turnProblems("That's what the grade doesn't tell me.", summary).join('\n')).toMatch(/leaves out/);
  });

  test.each([
    "It doesn't tell us who ran the test.",
    'The price was not disclosed.',
    "The speed isn't mentioned anywhere.",
    'They left that out.',
  ])('flags "%s"', (text) => {
    expect(turnProblems(text, summary).join('\n')).toMatch(/leaves out/);
  });

  test.each([
    "I'd want to know who ran the test.",
    "Doesn't that change things for someone running it at home?",
    'The model tells you when it is unsure.',
  ])('allows a host\'s own question or a plain statement: "%s"', (text) => {
    expect(turnProblems(text, summary).filter((p) => /leaves out/.test(p))).toEqual([]);
  });
});

describe('hosts do not announce that they are AI (2026-12-01: disclosed in the show notes and on the site)', () => {
  const summary = 'A lab rated a new chip for local inference.';

  test.each([
    "Quick note, first episode: we're both AI voices, and this digest is AI-written.",
    "I'm Mia, that's Leo, and we're both AI voices.",
    'One thing up front: this is an AI-generated podcast.',
  ])('flags "%s"', (text) => {
    expect(turnProblems(text, summary).join('\n')).toMatch(/disclosure/);
  });

  test('flags the Chinese line from the 2026-11-30 episode', () => {
    const script: EpisodeScript = {
      language: 'zh',
      date: DATE,
      title: '测试',
      description: '测试',
      segments: [
        {
          kind: 'open',
          title: '开场',
          turns: [{ speaker: '小雨', kind: 'react', text: '我们俩是 AI 合成的声音，今天的内容也由 AI 整理。' }],
        },
      ],
    };
    const found = scriptProblems(script, {
      language: 'zh',
      date: DATE,
      hosts: ['小雨', '阿哲'],
      material: material(summary),
      shape: { deepStories: 0, briefStories: 1, targetMinutes: 1 },
    });
    expect(found.join('\n')).toMatch(/AI 声明/);
  });

  test('talking about AI voices as a news topic is fine', () => {
    expect(turnProblems('The lab says its AI voices now run offline on a phone.', summary)).toEqual([]);
  });
});

describe('Chinese hosts do not use loaded slang the material does not support', () => {
  test.each(['20 个 agent 刷榜', '20 个 agent 自己刷基准', '这个模型把分数刷爆了'])(
    'the 2026-12-02 zh backfill fault: "%s"',
    (text) => {
      const script: EpisodeScript = {
        language: 'zh',
        date: DATE,
        title: '测试',
        description: '测试',
        segments: [{ kind: 'open', title: '开场', turns: [{ speaker: '小雨', kind: 'react', text }] }],
      };
      const found = scriptProblems(script, {
        language: 'zh',
        date: DATE,
        hosts: ['小雨', '阿哲'],
        material: material('20 个智能体跑了 350 次实验，超过最佳公开成绩。'),
        shape: { deepStories: 0, briefStories: 1, targetMinutes: 1 },
      });
      expect(found.join('\n')).toMatch(/网络流行语/);
    },
  );
});

describe('a rewrite does not bring back a line a check rejected (2026-12-02 zh backfill)', () => {
  const zh = (text: string, title = '开场'): EpisodeScript => ({
    language: 'zh',
    date: DATE,
    title: '测试',
    description: '测试',
    segments: [{ kind: 'open', title, turns: [{ speaker: '小雨', kind: 'react', text }] }],
  });
  const feedback = '- Turn 65: "一群 agent 自己排实验" — 材料没有这么说。\n- Turn 9: “差出一个量级” — 放大了对比。';

  test('the Nov 27 repeat is caught, in a turn or a chapter title, with either kind of quote mark', () => {
    expect(repeatedRejections(zh('最后再说一句，一群 agent 自己排实验。'), feedback).join('\n')).toMatch(
      /Turn 1 repeats/,
    );
    expect(repeatedRejections(zh('好。', '开场：一群 agent 自己排实验'), feedback).join('\n')).toMatch(/chapter title/);
    expect(repeatedRejections(zh('两个数差出一个量级。'), feedback)).toHaveLength(1);
  });

  test('a stray quote mark in one finding does not shift the others (found replaying the real Nov 27 findings)', () => {
    const messy =
      '- Turn 3: "自己排、自己跑" — 材料只说"组队完成。\n- Turn 65: "一群 agent 自己排实验" — 材料没有这么说。';
    expect(repeatedRejections(zh('一群 agent 自己排实验。'), messy)).toHaveLength(1);
  });

  test('a draft without the rejected words passes', () => {
    expect(repeatedRejections(zh('20 个 agent 跑了 350 次实验。'), feedback)).toEqual([]);
    expect(repeatedRejections(zh('一群 agent 跑实验。'), '')).toEqual([]);
  });
});

describe('surgical turn-level script repair (2026-12-02 episode-2026-12-01-zh)', () => {
  const sampleScript: EpisodeScript = {
    language: 'zh',
    date: DATE,
    title: '原标题',
    description: '原简介',
    segments: [
      {
        kind: 'open',
        title: '开场',
        turns: [
          { speaker: '小雨', kind: 'greeting', text: '大家好，欢迎来到今天这期。' },
          { speaker: '阿哲', kind: 'news', text: '第一条消息。', storyId: 1 },
        ],
      },
      {
        kind: 'story',
        title: '结构化格',
        storyId: 1,
        turns: [
          { speaker: '阿哲', kind: 'news', text: 'OpenAI 做了经典攻击。', storyId: 1 },
          { speaker: '小雨', kind: 'observe', text: '路子不同。', storyId: 1 },
          { speaker: '阿哲', kind: 'observe', text: '但都盯着那份对称性。', storyId: 1 },
        ],
      },
      {
        kind: 'close',
        title: '结尾',
        turns: [
          { speaker: '小雨', kind: 'reflect', text: '今天聊了这件事。' },
          { speaker: '阿哲', kind: 'signoff', text: '明天见。' },
        ],
      },
    ],
  };

  test('parseTargetedProblems extracts only current flagged turns and ignores earlier-draft constraints', () => {
    const feedback = [
      '- Turn 5: "但都盯着那份对称性。" — 材料未说明 OpenAI 攻击也针对对称性。',
      '',
      'Rejected in an earlier draft too; do not bring any of these back:',
      '- Turn 2: "去改一页幻灯片" — 范围扩大。',
      '- Turn 99: "理论上能破格密码" — 范围扩大。',
    ].join('\n');
    expect(parseTargetedProblems(feedback, 7)).toEqual({
      turns: [5],
      metaTitle: false,
      metaDescription: false,
      metaSegments: [],
    });
  });

  test('parseTargetedProblems recognizes Turn 0 and metadata guards, and falls back for whole-show findings', () => {
    expect(parseTargetedProblems('- Turn 0: "刷榜" — 不当用词\n- Turn 5: "但都盯着那份对称性。" — 无依据', 7)).toEqual({
      turns: [5],
      metaTitle: true,
      metaDescription: true,
      metaSegments: 'all',
    });
    expect(parseTargetedProblems('- Title or description "测试": "刷榜" is banned.', 7)).toEqual({
      turns: [],
      metaTitle: true,
      metaDescription: true,
      metaSegments: [],
    });
    // A whole-show line beside turn findings does not block the patch; alone it still rewrites.
    expect(parseTargetedProblems('- Turn 5: bad\n- The show runs about 4.0 minutes; aim for 9 minutes.', 7)).toEqual({
      turns: [5],
      metaTitle: false,
      metaDescription: false,
      metaSegments: [],
    });
    expect(parseTargetedProblems('- The show runs about 4.0 minutes; aim for 9 minutes.', 7)).toBeNull();
    expect(parseTargetedProblems('- Turn 99: hallucinated turn', 7)).toBeNull();
    expect(parseTargetedProblems('', 7)).toBeNull();
    expect(parseTargetedProblems('- Turn 3 (Mia, news): unsupported claim', 7)).toEqual({
      turns: [3],
      metaTitle: false,
      metaDescription: false,
      metaSegments: [],
    });
  });

  test('parseTargetedProblems scopes metadata findings to the flagged field when the script identifies it', () => {
    expect(
      parseTargetedProblems('- The description repeats "刷榜", which a check already rejected.', 7, sampleScript),
    ).toEqual({ turns: [], metaTitle: false, metaDescription: true, metaSegments: [] });
    expect(
      parseTargetedProblems(
        '- The chapter title "结构化格" repeats "刷榜", which a check already rejected.',
        7,
        sampleScript,
      ),
    ).toEqual({ turns: [], metaTitle: false, metaDescription: false, metaSegments: [1] });
    expect(parseTargetedProblems('- Turn 0: "原简介" — 不当用词', 7, sampleScript)).toEqual({
      turns: [],
      metaTitle: false,
      metaDescription: true,
      metaSegments: [],
    });
  });

  test('applyScriptPatch edits only targeted turns and keeps every other turn byte-for-byte unchanged', () => {
    const target = { turns: [5], metaTitle: false, metaDescription: false, metaSegments: [] as number[] };
    const { script, changed } = applyScriptPatch(
      sampleScript,
      {
        title: '擅自改标题',
        description: '擅自改简介',
        segmentTitles: [{ segmentIndex: 1, title: '擅自改章节' }],
        turns: [
          { turn: 1, text: '擅自改第一句' },
          { turn: 5, text: '两条路子都在试探结构化格。' },
        ],
      },
      target,
    );
    expect(changed).toBe(true);
    expect(script.title).toBe('原标题');
    expect(script.description).toBe('原简介');
    expect(script.segments[1]?.title).toBe('结构化格');
    expect(script.segments[0]?.turns[0]?.text).toBe('大家好，欢迎来到今天这期。');
    expect(script.segments[1]?.turns[0]).toEqual(sampleScript.segments[1]?.turns[0]);
    expect(script.segments[1]?.turns[1]).toEqual(sampleScript.segments[1]?.turns[1]);
    expect(script.segments[1]?.turns[2]?.text).toBe('两条路子都在试探结构化格。');
  });

  test('applyScriptPatch can delete an unnecessary aside turn but never deletes signoff or sole reflect', () => {
    const dropped = applyScriptPatch(
      sampleScript,
      { segmentTitles: [], turns: [{ turn: 5, text: '' }] },
      { turns: [5], metaTitle: false, metaDescription: false, metaSegments: [] },
    );
    expect(dropped.changed).toBe(true);
    expect(dropped.script.segments[1]?.turns).toHaveLength(2);

    const protectedClose = applyScriptPatch(
      sampleScript,
      {
        segmentTitles: [],
        turns: [
          { turn: 6, text: '' },
          { turn: 7, text: '' },
        ],
      },
      { turns: [6, 7], metaTitle: false, metaDescription: false, metaSegments: [] },
    );
    expect(protectedClose.changed).toBe(false);
    expect(protectedClose.script.segments[2]?.turns).toHaveLength(2);
  });

  test('applyScriptPatch keeps one reflect when two close reflects are deleted in one patch, and blocks kind stripping', () => {
    const twoReflects: EpisodeScript = {
      ...sampleScript,
      segments: sampleScript.segments.map((segment) =>
        segment.kind === 'close'
          ? {
              ...segment,
              turns: [
                { speaker: '小雨', kind: 'reflect' as const, text: '今天聊了这件事。' },
                { speaker: '阿哲', kind: 'reflect' as const, text: '也聊了那件事。' },
                { speaker: '阿哲', kind: 'signoff' as const, text: '明天见。' },
              ],
            }
          : segment,
      ),
    };
    const noMeta = { metaTitle: false, metaDescription: false, metaSegments: [] as number[] };
    const deleted = applyScriptPatch(
      twoReflects,
      {
        segmentTitles: [],
        turns: [
          { turn: 6, text: '' },
          { turn: 7, text: '' },
        ],
      },
      { turns: [6, 7], ...noMeta },
    );
    expect(deleted.script.segments[2]?.turns.filter((t) => t.kind === 'reflect')).toHaveLength(1);
    expect(deleted.addressedAll).toBe(false);

    const kindStripped = applyScriptPatch(
      sampleScript,
      {
        segmentTitles: [],
        turns: [
          { turn: 6, text: '换个说法收尾。', kind: 'observe' },
          { turn: 7, text: '就这样吧。', kind: 'react' },
        ],
      },
      { turns: [6, 7], ...noMeta },
    );
    expect(kindStripped.script.segments[2]?.turns[0]?.kind).toBe('reflect');
    expect(kindStripped.script.segments[2]?.turns[1]?.kind).toBe('signoff');
  });

  test('applyScriptPatch reports addressedAll only when every flagged turn and metadata field changed', () => {
    const noMeta = { metaTitle: false, metaDescription: false, metaSegments: [] as number[] };
    const partial = applyScriptPatch(
      sampleScript,
      { segmentTitles: [], turns: [{ turn: 5, text: '两条路子都在试探结构化格。' }] },
      { turns: [4, 5], ...noMeta },
    );
    expect(partial.changed).toBe(true);
    expect(partial.addressedAll).toBe(false);

    const metaOnly = applyScriptPatch(
      sampleScript,
      { title: '新标题', segmentTitles: [], turns: [] },
      { turns: [], metaTitle: true, metaDescription: false, metaSegments: [] },
    );
    expect(metaOnly.script.title).toBe('新标题');
    expect(metaOnly.script.description).toBe('原简介');
    expect(metaOnly.addressedAll).toBe(true);
  });

  test('applyScriptPatch never empties a segment, preserves speaker/storyId, and ignores whitespace-only edits', () => {
    const noMeta = { metaTitle: false, metaDescription: false, metaSegments: [] as number[] };
    const emptied = applyScriptPatch(
      sampleScript,
      {
        segmentTitles: [],
        turns: [
          { turn: 1, text: '' },
          { turn: 2, text: '' },
        ],
      },
      { turns: [1, 2], ...noMeta },
    );
    expect(emptied.script.segments[0]?.turns).toHaveLength(2);
    expect(emptied.changed).toBe(false);

    const edited = applyScriptPatch(
      sampleScript,
      { segmentTitles: [], turns: [{ turn: 5, text: '  两条路子都在试探结构化格。  ' }] },
      { turns: [5], ...noMeta },
    );
    expect(edited.script.segments[1]?.turns[2]?.speaker).toBe('阿哲');
    expect(edited.script.segments[1]?.turns[2]?.storyId).toBe(1);

    const whitespaceOnly = applyScriptPatch(
      sampleScript,
      { segmentTitles: [], turns: [{ turn: 5, text: '但都盯着那份对称性。' }] },
      { turns: [5], ...noMeta },
    );
    expect(whitespaceOnly.changed).toBe(false);
    expect(whitespaceOnly.addressedAll).toBe(false);
  });
});
