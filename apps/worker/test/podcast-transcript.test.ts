// Gates for what the show bibles ask of a transcript, so no bible rule lives
// only in prose (docs/recurring-errors.md row 13): links between stories only
// where the reporting shows them, no announced items, transitions said once,
// one language, only the two hosts with no life outside the show, no copied
// bible examples, a goodbye that fits the calendar, few laughs, nothing to look
// at. Synthetic material only (apps/worker/test/fixtures/podcast-transcripts.ts).
import {
  bibleExampleLines,
  checkConnections,
  type EpisodeMaterial,
  type EpisodePlan,
  type EpisodeScript,
  flowProblems,
  normalizeQuote,
  parseTargetedProblems,
  quoteInStory,
  quoteSaysSomething,
  repeatedRejections,
  scriptMinutes,
  scrubUnkeptLinks,
  showShape,
  speechUnits,
} from '@newsroom/core';
import { describe, expect, test } from 'vitest';
import { loadPodcastConfig, loadShowBible } from '../src/podcast/config.ts';
import {
  checkerPrompt,
  connectionLines,
  PODCAST_PROMPT_VERSION,
  producerPrompt,
  repairPrompt,
  type ShowContext,
  signoffLine,
  storyBlock,
  writerPrompt,
} from '../src/podcast/prompts.ts';
import { guardProblems, tidyPlan, tidyPlanWithDrops } from '../src/podcast/script.ts';
import {
  ACME,
  CONTOSO,
  dailyMaterial,
  EN_HOSTS,
  FABRIKAM,
  goodFridayEn,
  goodFridayZh,
  goodWeeklyEn,
  goodWeeklyZh,
  INCREMENTAL,
  NORTHWIND,
  PRICE_CUTS,
  TAILSPIN,
  weeklyMaterial,
  weeklyPlan,
  ZH_HOSTS,
} from './fixtures/podcast-transcripts.ts';

type Lang = 'en' | 'zh';
const config = loadPodcastConfig();
const hostsOf = (language: Lang) => (language === 'en' ? EN_HOSTS : ZH_HOSTS);

function contextFor(language: Lang, material: EpisodeMaterial = weeklyMaterial()): ShowContext {
  return {
    language,
    show: config.languages[language],
    bible: loadShowBible(language).text,
    material,
    shape: showShape(material.stories, { targetMinutes: 4, deepStories: 3, briefStories: 2 }),
  };
}

const goodWeekly = (language: Lang) => (language === 'en' ? goodWeeklyEn() : goodWeeklyZh());

function weeklyFindings(language: Lang, script: EpisodeScript): string[] {
  const context = contextFor(language);
  return guardProblems(context, script, tidyPlan(weeklyPlan(hostsOf(language)), context));
}

/** A copy of the script with flat turn `n` (1-based) changed. */
function withTurn(script: EpisodeScript, n: number, change: (text: string) => string): EpisodeScript {
  const copy = structuredClone(script);
  const turn = copy.segments.flatMap((s) => s.turns)[n - 1];
  if (!turn) throw new Error(`no turn ${n}`);
  turn.text = change(turn.text);
  return copy;
}
const setTurns = (script: EpisodeScript, turns: Record<number, string>) =>
  Object.entries(turns).reduce((s, [n, text]) => withTurn(s, Number(n), () => text), script);
const turnCount = (script: EpisodeScript) => script.segments.reduce((n, s) => n + s.turns.length, 0);

describe('GOOD weekly transcripts', () => {
  for (const language of ['en', 'zh'] as const) {
    test(`${language}: passes every deterministic guard with the real bible and plan`, () => {
      const script = goodWeekly(language);
      expect(weeklyFindings(language, script)).toEqual([]);
      // The shape the guards measure, so a later edit to the fixture stays honest.
      const lengths = script.segments.flatMap((s) => s.turns).map((t) => speechUnits(t.text, language));
      const short = lengths.filter((n) => n <= (language === 'en' ? 10 : 16)).length;
      expect(short / lengths.length).toBeGreaterThanOrEqual(0.15);
      expect(scriptMinutes(script)).toBeGreaterThanOrEqual(4 * 0.7);
      expect(scriptMinutes(script)).toBeLessThanOrEqual(4 * 1.35);
    });

    test(`${language}: shows a kept connection, a clarifying question, a plain explanation and a fitted goodbye`, () => {
      const script = goodWeekly(language);
      const flat = script.segments.flatMap((s) => s.turns.map((t) => ({ ...t, storyId: t.storyId ?? s.storyId })));
      const story = (id: number) => flat.filter((t) => t.storyId === id);
      // The connected stories sit next to each other, in the tidied plan's order.
      expect(script.segments.filter((s) => s.kind === 'story').map((s) => s.storyId)).toEqual([101, 102, 103]);
      // The concept is asked about by one host and explained by the other.
      const fabrikam = story(103);
      const ask = fabrikam.findIndex((t) => /\?|？/.test(t.text) && t.kind === 'react');
      expect(ask).toBeGreaterThan(-1);
      expect(fabrikam[ask + 1]?.kind).toBe('explain');
      expect(fabrikam[ask + 1]?.speaker).not.toBe(fabrikam[ask]?.speaker);
      // The weekly goodbye does not promise a day.
      const signoffs = flat
        .filter((t) => t.kind === 'signoff')
        .map((t) => t.text)
        .join(' ');
      expect(signoffs).not.toMatch(/tomorrow|明天/i);
    });
  }
});

describe('GOOD daily transcripts with no connection', () => {
  test.each([
    ['en', goodFridayEn],
    ['zh', goodFridayZh],
  ] as const)('%s Friday: no flow findings', (language, make) => {
    const material = dailyMaterial('2026-12-18');
    expect(flowProblems(make(), { language, hosts: hostsOf(language), material, connections: [] })).toEqual([]);
  });
});

/** One mutation of a GOOD transcript, the turns it must flag and words each finding must carry. */
interface Case {
  name: string;
  language: Lang;
  mutate: (script: EpisodeScript) => EpisodeScript;
  turns: number[];
  says: string;
  title?: boolean;
}

const EN_CASES: Case[] = [
  {
    name: 'G1 bridge into an unconnected story',
    language: 'en',
    mutate: (s) =>
      withTurn(s, 18, () => 'Speaking of price cuts, Fabrikam shipped version 5 of Fabrikam Script on Thursday.'),
    turns: [18],
    says: 'links stories, but the plan keeps no connection',
  },
  {
    name: 'G1 link inside an unconnected story',
    language: 'en',
    mutate: (s) =>
      withTurn(s, 24, () => 'Same pattern as the last one, really. The very first full check is just as slow.'),
    turns: [24],
    says: 'links stories',
  },
  {
    name: 'G1 claim that every story is connected',
    language: 'en',
    mutate: (s) => withTurn(s, 2, () => "Morning. All three of this week's stories point the same way, if you ask me."),
    turns: [2],
    says: 'claims every story is connected',
  },
  {
    name: 'G1 theme in the title',
    language: 'en',
    mutate: (s) => ({ ...structuredClone(s), title: "This week's theme: everything gets cheaper" }),
    turns: [],
    title: true,
    says: 'claims every story is connected',
  },
  {
    name: 'G2 announcements before every item',
    language: 'en',
    mutate: (s) =>
      setTurns(s, {
        10: "Next up, Contoso wasn't the only one. On Wednesday Northwind cut the hourly price of its smallest GPU hosting plan in half.",
        18: 'Moving on. Fabrikam shipped version 5 of Fabrikam Script on Thursday, with incremental type checking on by default.',
        27: 'Next one: Tailspin put three years of anonymized flight-delay records out for researchers.',
        29: "And finally, Acme's note-taking app can now run its built-in assistant offline on recent laptops.",
      }),
    turns: [27, 29],
    says: 'to open with an announcement',
  },
  {
    name: 'G3 the same transition twice',
    language: 'en',
    mutate: (s) =>
      setTurns(s, {
        18: "Here's one for anyone who waits on a compiler. Fabrikam shipped version 5 of Fabrikam Script on Thursday.",
        27: "Here's one for anyone curious about data. Tailspin put three years of flight-delay records out for researchers.",
      }),
    turns: [27],
    says: 'starts the same way as turn 18',
  },
  {
    name: 'G4 Chinese characters in the English show',
    language: 'en',
    mutate: (s) => withTurn(s, 5, (t) => `${t} 示例日报 too.`),
    turns: [5],
    says: 'Chinese characters in the English show',
  },
  {
    name: 'G5 a third person in the greeting',
    language: 'en',
    mutate: (s) =>
      withTurn(s, 1, () => "Hi, I'm Mia, and with me is Sam. We've got the week to Saturday, December 19."),
    turns: [1],
    says: 'names someone who is not a host',
  },
  {
    name: 'G5 an invented past',
    language: 'en',
    mutate: (s) => withTurn(s, 9, () => 'In my experience, the longer window matters as much as the price.'),
    turns: [9],
    says: 'gives a host a job, team or past',
  },
  {
    name: 'G7 weekly goodbye promises tomorrow',
    language: 'en',
    mutate: (s) => withTurn(s, 33, () => "That's it from us. See you tomorrow, Leo."),
    turns: [33],
    says: 'the weekly show has no episode tomorrow',
  },
  {
    name: 'G8 a third laugh',
    language: 'en',
    mutate: (s) =>
      setTurns(s, { 4: "<laugh> Forty percent. That's a real cut.", 8: "<laugh> That part's easy to miss." }),
    turns: [23],
    says: 'laugh tag number 3',
  },
  {
    name: 'visual reference',
    language: 'en',
    mutate: (s) =>
      withTurn(
        s,
        22,
        () => 'Right. As you can see in the chart, a check after a one-line edit went from 90 seconds to 12.',
      ),
    turns: [22],
    says: 'points at something to look at',
  },
  {
    name: 'uncontracted speech',
    language: 'en',
    mutate: (s) =>
      setTurns(s, {
        4: 'Forty percent. That is a real cut.',
        6: 'So nobody has to touch their code? It is the same model.',
        8: 'It is easy to miss.',
        17: 'Fair. So it is an on-ramp, not a discount for everybody.',
        21: 'So one small edit does not mean rechecking everything.',
      }),
    turns: [4, 6, 8, 17, 21],
    says: 'sounds read aloud',
  },
];

const ZH_CASES: Case[] = [
  {
    name: 'G1 bridge into an unconnected story',
    language: 'zh',
    mutate: (s) => withTurn(s, 18, (t) => `说到这个，${t}`),
    turns: [18],
    says: 'links stories',
  },
  {
    name: 'G1 link inside an unconnected story',
    language: 'zh',
    mutate: (s) => withTurn(s, 24, () => '跟刚才那条其实是一回事，第一次完整检查还是跟以前一样慢。'),
    turns: [24],
    says: 'links stories',
  },
  {
    name: 'G1 claim that every story is connected',
    language: 'zh',
    mutate: (s) => withTurn(s, 2, () => '早啊。这周这几条其实都指向同一件事。'),
    turns: [2],
    says: 'claims every story is connected',
  },
  {
    name: 'G2 announcements before every item',
    language: 'zh',
    mutate: (s) =>
      setTurns(s, {
        10: '接下来，降价的还不止 Contoso。周三，Northwind 把最小一档 GPU 托管套餐的小时价格砍了一半。',
        18: '再来看一条。Fabrikam 周四发布了 Fabrikam Script 第 5 版。',
        27: '下一条，Tailspin 公开了三年的匿名航班延误记录。',
        29: '最后一条，Acme 的笔记应用现在能离线运行内置助手。',
      }),
    turns: [27, 29],
    says: 'to open with an announcement',
  },
  {
    name: 'G3 the same transition twice',
    language: 'zh',
    mutate: (s) =>
      setTurns(s, {
        18: '这条挺实用的。Fabrikam 周四发布了 Fabrikam Script 第 5 版。',
        27: '这条挺实用的。Tailspin 公开了三年的匿名航班延误记录。',
      }),
    turns: [27],
    says: 'starts the same way as turn 18',
  },
  {
    name: 'G4 a whole English turn',
    language: 'zh',
    mutate: (s) => withTurn(s, 8, () => "That part's easy to miss."),
    turns: [8],
    says: '整句是英文',
  },
  {
    name: 'G4 an English sentence inside a turn',
    language: 'zh',
    mutate: (s) => withTurn(s, 6, () => '那用的人不用改代码吧？this is a big deal。'),
    turns: [6],
    says: '是一句英文',
  },
  {
    name: 'G4 an English backchannel',
    language: 'zh',
    mutate: (s) => withTurn(s, 7, (t) => t.replace('对，', '对，|yeah| ')),
    turns: [7],
    says: '应和是英文的',
  },
  {
    name: 'G5 a third person in the greeting',
    language: 'zh',
    mutate: (s) => withTurn(s, 1, () => '嗨，我是小雨，旁边是小李。这是到 12 月 19 号、星期六为止的一周。'),
    turns: [1],
    says: 'names someone who is not a host',
  },
  {
    name: 'G5 an invented team',
    language: 'zh',
    mutate: (s) => withTurn(s, 30, () => '离线、数据不出设备，我们公司也在找这样的。'),
    turns: [30],
    says: 'gives a host a job, team or past',
  },
  {
    name: 'G7 weekly goodbye promises tomorrow',
    language: 'zh',
    mutate: (s) => withTurn(s, 33, () => '这周就聊到这儿，明天见。'),
    turns: [33],
    says: 'the weekly show has no episode tomorrow',
  },
  {
    name: 'G8 a fourth laugh',
    language: 'zh',
    mutate: (s) =>
      setTurns(s, {
        4: '<laugh> 40%？这可不少。',
        8: '<laugh> 这个细节挺容易漏掉的。',
        11: '<laugh> 砍一半？哪些客户能享受？',
      }),
    turns: [23],
    says: 'laugh tag number 4',
  },
  {
    name: 'G9 the 对 opener everywhere',
    language: 'zh',
    mutate: (s) => [4, 6, 8, 9, 11, 13, 15, 17, 19, 21, 24].reduce((x, n) => withTurn(x, n, (t) => `对，${t}`), s),
    turns: [21, 24],
    says: "open with '对'",
  },
  {
    name: 'visual reference in the show',
    language: 'zh',
    mutate: (s) => withTurn(s, 22, () => '没错，如图所示，检查时间从 90 秒降到了 12 秒。'),
    turns: [22],
    says: 'points at something to look at',
  },
  {
    name: 'link in the description',
    language: 'zh',
    mutate: (s) => withTurn(s, 25, () => '链接放在简介里了，在 CI 里也只要加一个参数就能打开。'),
    turns: [25],
    says: 'points at something to look at',
  },
];

describe('BAD: one mutation of a GOOD weekly transcript', () => {
  for (const c of [...EN_CASES, ...ZH_CASES]) {
    test(`${c.language}: ${c.name}`, () => {
      const good = goodWeekly(c.language);
      const bad = c.mutate(good);
      const found = weeklyFindings(c.language, bad);
      expect(found.length).toBeGreaterThan(0);
      for (const finding of found) expect(finding).toContain(c.says);
      // Every finding names its turn, so the surgical repair takes exactly those.
      const target = parseTargetedProblems(found.join('\n'), turnCount(bad), bad);
      expect(target?.turns).toEqual(c.turns);
      expect(target?.metaTitle ?? false).toBe(c.title ?? false);
      // The feedback bans nothing the GOOD transcript says (2026-12-20: quoting
      // 'yeah', 'this', 'open' banned those words from every rewrite).
      expect(repeatedRejections(good, found.join('\n'))).toEqual([]);
      // Quoted text is always a clause: two words, or four Chinese characters.
      for (const finding of found) {
        const quoted = /["“]([^"“”\n]{4,120})["”]/.exec(finding)?.[1];
        if (quoted) expect(quoted.trim().split(/\s+/).length >= 2 || /\p{Script=Han}{4}/u.test(quoted)).toBe(true);
      }
    });
  }

  test('the older messages did ban common words: the gate catches that kind of line', () => {
    const good = goodWeeklyEn();
    const old = ['Turn 4: "yeah" opens too many turns.', 'Turn 6: "this" is overused.'].join('\n');
    expect(
      repeatedRejections(
        withTurn(good, 6, () => 'So yeah, this is the same model.'),
        old,
      ).length,
    ).toBeGreaterThan(0);
  });
});

describe('the calendar in daily goodbyes', () => {
  const daily = (date: string, script: EpisodeScript, signoff: string, language: Lang = 'en') =>
    flowProblems(
      withTurn({ ...script, date }, turnCount(script), () => signoff),
      { language, hosts: hostsOf(language), material: dailyMaterial(date), connections: [] },
    );

  test('Friday: no promise of tomorrow', () => {
    expect(daily('2026-12-18', goodFridayEn(), 'See you tomorrow, everyone.')).toEqual([
      expect.stringMatching(/^Turn 9 .*it's Friday, so there is no show tomorrow/),
    ]);
    expect(daily('2026-12-18', goodFridayZh(), '大家明天见。', 'zh')).toEqual([
      expect.stringMatching(/^Turn 9 .*Friday/),
    ]);
  });

  test('Monday to Thursday: no weekend, no next week; the goodbye is for today', () => {
    expect(daily('2026-12-14', goodFridayEn(), 'Have a good weekend, everyone.')).toEqual([
      expect.stringMatching(/^Turn 9 .*it's a weekday/),
    ]);
    expect(daily('2026-12-15', goodFridayZh(), '下周见，拜拜。', 'zh')).toEqual([
      expect.stringMatching(/^Turn 9 .*weekday/),
    ]);
    expect(daily('2026-12-16', goodFridayEn(), 'See you Monday, everyone.')).toEqual([
      expect.stringMatching(/^Turn 9 .*weekday/),
    ]);
    expect(daily('2026-12-17', goodFridayZh(), '周一见，拜拜。', 'zh')).toEqual([
      expect.stringMatching(/^Turn 9 .*weekday/),
    ]);
    // Naming today is not a promise.
    expect(daily('2026-12-14', goodFridayEn(), 'That was Monday. Bye for now.')).toEqual([]);
    expect(daily('2026-12-14', goodFridayZh(), '今天是周一，就聊到这儿，拜拜。', 'zh')).toEqual([]);
  });

  test('a daily with no connection: a theme in the title or the open is flagged', () => {
    const script = { ...goodFridayEn(), title: "Today's theme: faster tools" };
    const found = flowProblems(
      withTurn(script, 2, () => 'Hey. One theme today: everything gets faster.'),
      {
        language: 'en',
        hosts: EN_HOSTS,
        material: dailyMaterial('2026-12-18'),
        connections: [],
      },
    );
    expect(found).toEqual([
      expect.stringMatching(/^Turn 2 .*claims every story is connected/),
      expect.stringMatching(/^The title: .*claims every story is connected/),
    ]);
  });
});

describe('natural lines are not flagged', () => {
  // Placed in turn 21 of the GOOD weekly: inside the Fabrikam story, which no
  // connection covers, so any link pattern that fires here is a false positive.
  const EN_LINES = [
    'Both numbers come from the same test project.',
    'You can see why that would help a big codebase.',
    "I see what they're going for.",
    'The screenshot tests are a separate thing, I assume.',
    'Is the first check still slow on a fresh laptop?',
    'So the editor plugin turns it on for you.',
    "That's the bit I'd test first.",
    'Twelve seconds is still a pause, just a shorter one.',
    'Wait, so the record of imports is kept between runs?',
    'Then a big refactor would still be slow.',
    'Each edit only touches a few files, usually.',
    'Every file that imports it gets checked again.',
    'All the files that import it get rechecked.',
    "It's one flag, which is about as easy as it gets.",
    "The thread pool settings don't change.",
    "Tomorrow's build won't be any slower.",
    "Next time I open a big project, I'd notice that.",
    'Moving the check into CI is the obvious next step.',
    'On screen readers, nothing changes.',
    'The description of the feature is pretty short.',
    "Let's be fair, a one-line edit is the best case.",
    'What happens with a change to a shared type?',
    "My guess is that's where it slows down again.",
    'Hmm. So the gain depends on how the files are wired together.',
    "That's a nice thing to get for free.",
    'Same compiler, just less waiting.',
    "Speaking honestly, I didn't expect the first check to stay the same.",
    "There's a lot in common with a build cache, in spirit.",
    'The whole point is you stop waiting.',
    'Okay, that I get.',
    'Is that the default for new projects too?',
    "Look at it from the reviewer's side: faster checks, faster feedback.",
    'Check out how small that change is.',
    "I'd still want the full check before a release.",
  ];
  const ZH_LINES = [
    '这两个数字都来自同一个测试项目。',
    '我看到这个数字的时候也愣了一下。',
    '点一下就能打开，这点挺方便。',
    '屏幕阅读器用户应该不受影响吧？',
    '第一次检查还是慢，这个得记住。',
    '那大改动是不是还是得等？',
    '每个文件都要重查吗？',
    '所以编辑器插件会自动帮你打开。',
    '十二秒也还是要等一下，只是短多了。',
    '等一下，引用关系是存下来的？',
    '改一个共享的类型会怎么样？',
    '我猜那种情况会慢回去。',
    '说到底，还是看文件之间怎么连的。',
    '这功能白送的，挺好。',
    '同一个编译器，就是少等一会儿。',
    '明天的构建也不会变慢。',
    '下次打开大项目，我应该能感觉到。',
    '接下来要做的，大概就是放进 CI。',
    '简介里写得很短。',
    '图省事的话，默认打开就行。',
    '公平地说，改一行是最理想的情况。',
    '新项目也是默认打开吗？',
    '从评审的角度看，反馈也更快了。',
    '发布前我还是想跑一遍完整检查。',
    '这一条我挺喜欢的。',
    '嗯，这个我明白了。',
  ];
  const flowOf = (language: Lang, script: EpisodeScript) =>
    flowProblems(script, { language, hosts: hostsOf(language), material: weeklyMaterial(), connections: [PRICE_CUTS] });

  test.each([
    ['en', EN_LINES],
    ['zh', ZH_LINES],
  ] as const)('%s corpus', (language, lines) => {
    expect(lines.length).toBeGreaterThanOrEqual(language === 'en' ? 30 : 24);
    const flagged = lines.filter(
      (line) =>
        flowOf(
          language,
          withTurn(goodWeekly(language), 21, () => line),
        ).length > 0,
    );
    expect(flagged).toEqual([]);
  });
});

describe('connections in the plan', () => {
  const context = contextFor('en');
  const plan = (patch: Partial<EpisodePlan> = {}): EpisodePlan => ({ ...weeklyPlan(EN_HOSTS), ...patch });

  test('a grounded "price cuts" connection across two stories is kept', () => {
    const { plan: tidy, dropped } = tidyPlanWithDrops(plan(), context);
    expect(dropped).toEqual([]);
    expect(tidy.connections).toEqual([PRICE_CUTS]);
  });

  test('one quote missing from its story drops the connection', () => {
    const broken = {
      ...PRICE_CUTS,
      evidence: [
        PRICE_CUTS.evidence[0] as { storyId: number; quote: string },
        { storyId: 102, quote: 'a third round of price cuts' },
      ],
    };
    const { plan: tidy, dropped } = tidyPlanWithDrops(plan({ connections: [broken] }), context);
    expect(tidy.connections).toEqual([]);
    expect(dropped).toEqual([expect.stringContaining('no quote from the material of story 102')]);
  });

  test('a quote from the other story does not count for this one', () => {
    const swapped = {
      ...PRICE_CUTS,
      evidence: [
        { storyId: 101, quote: 'the second round of price cuts' },
        PRICE_CUTS.evidence[1] as { storyId: number; quote: string },
      ],
    };
    expect(tidyPlanWithDrops(plan({ connections: [swapped] }), context).dropped).toEqual([
      expect.stringContaining('story 101'),
    ]);
  });

  test('deep stories are reordered so connected stories sit together; the rest keep plan order', () => {
    const tidy = tidyPlan(plan(), context);
    expect(tidy.deep.map((d) => d.storyId)).toEqual([101, 102, 103]);
    const unlinked = tidyPlan(plan({ connections: [] }), context);
    expect(unlinked.deep.map((d) => d.storyId)).toEqual([101, 103, 102]);
  });

  test('a third connection is dropped', () => {
    const second = {
      kind: 'contrast' as const,
      storyIds: [103, 104],
      label: 'faster tools, slower licenses',
      evidence: [
        { storyId: 103, quote: 'rechecks only the changed files' },
        { storyId: 104, quote: 'non-commercial license' },
      ],
    };
    const third = {
      kind: 'shared' as const,
      storyIds: [104, 105],
      label: 'data that stays put',
      evidence: [
        { storyId: 104, quote: 'anonymized flight-delay records' },
        { storyId: 105, quote: 'keeping notes on the device' },
      ],
    };
    const { plan: tidy, dropped } = tidyPlanWithDrops(plan({ connections: [PRICE_CUTS, second, third] }), context);
    expect(tidy.connections?.map((c) => c.label)).toEqual(['price cuts', 'faster tools, slower licenses']);
    expect(dropped).toEqual([expect.stringContaining('more than 2 connections')]);
  });

  test('an abstract word is not evidence, and a label needs quotes', () => {
    expect(quoteInStory('AI', CONTOSO)).toBe(false);
    expect(quoteInStory('GPU', NORTHWIND)).toBe(false);
    expect(quoteInStory('The Price-Cuts  follow a move!', CONTOSO)).toBe(true);
    expect(normalizeQuote('Price  cuts, “follow”')).toBe('pricecutsfollow');
    const vague = {
      ...PRICE_CUTS,
      evidence: [
        { storyId: 101, quote: 'NovaModel' },
        { storyId: 102, quote: 'GPU' },
      ],
    };
    expect(tidyPlanWithDrops(plan({ connections: [vague] }), context).dropped).toEqual([
      expect.stringContaining('no quote from the material of story 101, 102'),
    ]);
    const unlabeled = { ...PRICE_CUTS, label: ' ' };
    expect(tidyPlanWithDrops(plan({ connections: [unlabeled] }), context).dropped).toEqual([
      expect.stringContaining('no label'),
    ]);
  });

  test('(2026-12-20 review of PR 69) a name alone is not evidence: two stories naming NovaModel are not thereby linked', () => {
    for (const name of [
      'NovaModel',
      'Example Lab',
      'NovaModel 3',
      'Contoso Cloud',
      '降价',
      // A function word next to a name still says nothing about what happened.
      'the NovaModel',
      'for NovaModel',
      'with Example Lab',
      'a NovaModel 3',
      'NovaModel is',
    ]) {
      expect(quoteSaysSomething(name)).toBe(false);
    }
    for (const clause of [
      'cut prices for NovaModel inference',
      'non-commercial license',
      '第二轮降价',
      'The Price-Cuts  follow a move!',
    ]) {
      expect(quoteSaysSomething(clause)).toBe(true);
    }
    expect(quoteInStory('NovaModel', CONTOSO)).toBe(false);
    expect(quoteInStory('cut prices for NovaModel inference', CONTOSO)).toBe(true);
  });

  test('(2026-12-20 review of PR 69) a dropped connection does not reach the writer through the plan prose', () => {
    const leaky = plan({
      connections: [],
      coldOpen: 'Two price cuts in one week. Story 103 and story 104 are both about developer speed.',
      deep: weeklyPlan(EN_HOSTS).deep.map((d) =>
        d.storyId === 101
          ? {
              ...d,
              tension: 'Who benefits. Northwind did the same thing two days later.',
              listenerQuestions: ['Is Fabrikam cheaper now too?', 'When does the cut start?'],
            }
          : d,
      ),
    });
    const { plan: tidy, dropped } = tidyPlanWithDrops(leaky, context);
    const contoso = tidy.deep.find((d) => d.storyId === 101);
    expect(contoso?.tension).toBe('Who benefits.');
    expect(contoso?.listenerQuestions).toEqual(['When does the cut start?']);
    expect(tidy.coldOpen).toBe('Two price cuts in one week.');
    expect(dropped).toEqual([
      'cold open: removed a sentence linking stories 103, 104',
      'story 101 tension: removed a sentence linking stories 101, 102',
      'story 101 question: removed a sentence linking stories 101, 103',
    ]);
  });

  test('(2026-12-21 review of PR 70) a common word inside a name is not that name: a script change is not Fabrikam Script', () => {
    const plain = plan({
      connections: [],
      deep: weeklyPlan(EN_HOSTS).deep.map((d) =>
        d.storyId === 101 ? { ...d, tension: 'Batch users may not need a script change.' } : d,
      ),
    });
    const { plan: tidy, dropped } = tidyPlanWithDrops(plain, context);
    expect(tidy.deep.find((d) => d.storyId === 101)?.tension).toBe('Batch users may not need a script change.');
    expect(dropped).toEqual([]);
    // Written as the name, it is still a link the plan does not keep.
    const named = plan({
      connections: [],
      deep: weeklyPlan(EN_HOSTS).deep.map((d) =>
        d.storyId === 101 ? { ...d, tension: 'Who benefits. Fabrikam Script users, maybe.' } : d,
      ),
    });
    expect(tidyPlanWithDrops(named, context).plan.deep.find((d) => d.storyId === 101)?.tension).toBe('Who benefits.');
  });

  test('a kept connection, and a story citing its own reporting, keep their sentences', () => {
    const withLink = plan({
      deep: weeklyPlan(EN_HOSTS).deep.map((d) =>
        d.storyId === 101 ? { ...d, tension: 'Who benefits. Northwind did the same thing two days later.' } : d,
      ),
    });
    expect(tidyPlanWithDrops(withLink, context).plan.deep.find((d) => d.storyId === 101)?.tension).toBe(
      'Who benefits. Northwind did the same thing two days later.',
    );
    // Northwind's own excerpt says its cut came after Contoso's: that is its reporting, not an invented link.
    const own = plan({
      connections: [],
      deep: weeklyPlan(EN_HOSTS).deep.map((d) =>
        d.storyId === 102 ? { ...d, why: "It is the second round of price cuts, after Contoso's." } : d,
      ),
    });
    const { plan: tidy, dropped } = tidyPlanWithDrops(own, context);
    expect(tidy.deep.find((d) => d.storyId === 102)?.why).toBe(
      "It is the second round of price cuts, after Contoso's.",
    );
    expect(dropped).toEqual([]);
    expect(scrubUnkeptLinks(weeklyPlan(EN_HOSTS), weeklyMaterial(), [PRICE_CUTS]).scrubbed).toEqual([]);
  });

  test('(2026-12-20 review of PR 69) a connected story may point back only to a partner already heard', () => {
    const early = withTurn(goodWeeklyEn(), 5, () => 'Same pattern as the last one, really. The cut starts in January.');
    expect(weeklyFindings('en', early)).toEqual([
      expect.stringMatching(/^Turn 5 \(.*links back before the connected story/),
    ]);
    // Turn 13 is inside Northwind, after Contoso: the kept connection licenses it.
    expect(weeklyFindings('en', goodWeeklyEn())).toEqual([]);
  });

  test('a story outside the plan drops the connection', () => {
    const onlyTailspin = plan({ brief: [{ storyId: 104, point: 'license' }] });
    const toAcme = {
      kind: 'continues' as const,
      storyIds: [101, 105],
      label: 'cheaper runs',
      evidence: [
        { storyId: 101, quote: 'cut prices for NovaModel inference' },
        { storyId: 105, quote: 'run its built-in assistant offline' },
      ],
    };
    expect(tidyPlanWithDrops({ ...onlyTailspin, connections: [toAcme] }, context).dropped).toEqual([
      expect.stringContaining('story 105 is not in the plan'),
    ]);
    expect(checkConnections([toAcme], weeklyMaterial(), new Set([101, 105])).kept).toHaveLength(1);
  });

  test('only validated evidence survives, and the same stories connect once', () => {
    const padded = {
      ...PRICE_CUTS,
      evidence: [
        ...PRICE_CUTS.evidence,
        { storyId: 999, quote: 'invented words never reported' },
        { storyId: 101, quote: 'a second invented quote' },
      ],
    };
    const { kept, dropped } = checkConnections(
      [padded, { ...PRICE_CUTS, kind: 'contrast' as const, label: 'same pair again' }],
      weeklyMaterial(),
      new Set([101, 102, 103, 104, 105]),
    );
    expect(kept).toHaveLength(1);
    expect(kept[0]?.evidence).toEqual(PRICE_CUTS.evidence);
    expect(dropped).toEqual([expect.stringContaining('same stories as a connection already kept')]);
  });

  test('leads alternate between the two hosts and use their spelling', () => {
    const same = plan({ deep: plan().deep.map((d) => ({ ...d, lead: 'mia' })) });
    expect(tidyPlan(same, context).deep.map((d) => d.lead)).toEqual(['Mia', 'Leo', 'Mia']);
  });

  test('a thread closing with no kept connection becomes a takeaway', () => {
    const thread = { strategy: 'thread' as const, recap: 'r', idea: 'everything is about cost' };
    expect(tidyPlan(plan({ connections: [], closing: thread }), context).closing).toMatchObject({
      strategy: 'takeaway',
      idea: '',
    });
    expect(tidyPlan(plan({ closing: thread }), context).closing).toMatchObject({ strategy: 'thread' });
    expect(tidyPlan(plan({ thread: 'cost' }), context).thread).toBe('');
  });
});

describe('prompt lines written by code', () => {
  const context = contextFor('en');
  const zh = contextFor('zh');
  const kept = tidyPlan(weeklyPlan(EN_HOSTS), context);
  const none = tidyPlan({ ...weeklyPlan(EN_HOSTS), connections: [] }, context);

  test('connections: none, or each kept one with its evidence and its limit', () => {
    expect(connectionLines(none, 'en')).toMatch(/^Connections: none today\. The stories are separate: don't link them/);
    expect(connectionLines(none, 'zh')).toMatch(/^主线：今天没有/);
    expect(connectionLines(kept, 'en')).toContain('shared "price cuts", stories 101 and 102');
    expect(connectionLines(kept, 'en')).toContain('story 102: "the second round of price cuts"');
    expect(connectionLines(kept, 'en')).toContain('Say where the comparison stops.');
    expect(connectionLines(kept, 'zh')).toContain('要说清这个对比到哪里就不成立了');
  });

  test('the goodbye line follows the calendar', () => {
    expect(signoffLine(dailyMaterial('2026-12-18'), 'en')).toContain("it's Friday");
    expect(signoffLine(dailyMaterial('2026-12-14'), 'en')).toContain('without promising when the next show is');
    expect(signoffLine(weeklyMaterial(), 'en')).toContain('never say "tomorrow"');
    expect(signoffLine(weeklyMaterial(), 'zh')).toContain('一周的道别');
  });

  test('a story block carries both "why" lines and its concepts', () => {
    const block = storyBlock(FABRIKAM, 'en', true, [INCREMENTAL]);
    expect(block).toContain('why it matters (zh): 大型代码库');
    expect(block).toContain('concept a listener may not know: incremental type checking: Checking only the code');
  });

  test('producer and writer', () => {
    const producer = producerPrompt(context);
    expect(producer).toContain('becomes one "continues" connection');
    expect(producer).not.toContain('can be one deep story');
    expect(producer).toContain('copy a short phrase word for word');
    const writer = writerPrompt(context, kept);
    expect(writer).toContain(connectionLines(kept, 'en'));
    expect(writer).toContain(signoffLine(context.material, 'en'));
    expect(writer).toContain('does the material above state it');
    expect(writer).toContain('"my read is"');
    expect(writer).toContain('the other host asks about it once');
    expect(writerPrompt(context, none)).toContain('Connections: none today');
  });

  test('repair and checker', () => {
    const target = { turns: [3], metaTitle: false, metaDescription: false, metaSegments: [] };
    expect(repairPrompt(zh, goodWeeklyZh(), 'Turn 3: x', target)).toContain('新写的句子用中文口语');
    expect(repairPrompt(context, goodWeeklyEn(), 'Turn 3: x', target)).toContain('in English');
    const checker = checkerPrompt(context, goodWeeklyEn());
    expect(checker).toContain('gives a host a name, job, employer, team or past');
    expect(checker).toContain('claims two stories share something, contrast or continue each other');
  });

  test('versions moved with the meaning', () => {
    expect(PODCAST_PROMPT_VERSION).toBe('p5');
    expect(loadShowBible('en').version).toBe('10');
    expect(loadShowBible('zh').version).toBe('14');
  });
});

describe('the show bibles', () => {
  test.each(['en', 'zh'] as const)('%s: no transition templates, quotas or promised days', (language) => {
    const text = loadShowBible(language).text;
    for (const gone of ["Next one's", 'At least twice', '下一条是', '量子位这条', 'Transition library']) {
      expect(text).not.toContain(gone);
    }
    for (const line of text.split('\n').filter((l) => /see you tomorrow|明天见/i.test(l))) {
      expect(line).toMatch(/never|不说/);
    }
  });

  test.each(['en', 'zh'] as const)('%s: names the configured hosts', (language) => {
    const text = loadShowBible(language).text;
    for (const host of config.languages[language].hosts) expect(text).toContain(host.name);
  });

  // A short reaction ("Ah. There it is.") is too ordinary to call a copy; every
  // longer example is caught.
  test.each(['en', 'zh'] as const)(
    '%s: every example line of five words or eight characters pasted into a turn is flagged',
    (language) => {
      const examples = bibleExampleLines(loadShowBible(language).text);
      expect(examples.length).toBeGreaterThan(5);
      const copied = (line: string) =>
        flowProblems(
          withTurn(goodWeekly(language), 21, () => line),
          {
            language,
            hosts: hostsOf(language),
            material: weeklyMaterial(),
            connections: [PRICE_CUTS],
            bibleExamples: examples,
          },
        ).some((f) => f.startsWith('Turn 21') && f.includes('copied from a show-bible example'));
      const long = (line: string) =>
        language === 'en' ? line.split(/\s+/).length >= 5 : (line.match(/\p{Script=Han}/gu)?.length ?? 0) >= 8;
      expect(examples.filter((line) => long(line) && !copied(line))).toEqual([]);
      expect(examples.filter(long).length).toBeGreaterThan(5);
    },
  );
});

test('fixtures use only the synthetic companies', () => {
  const names = [CONTOSO, NORTHWIND, FABRIKAM, TAILSPIN, ACME].map((s) => s.headlineEn.split(/[ ']/)[0]);
  expect(names).toEqual(['Contoso', 'Northwind', 'Fabrikam', 'Tailspin', 'Acme']);
});
