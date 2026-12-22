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
  type EpisodeStory,
  flowProblems,
  materialSentences,
  ProducerPlan,
  parseTargetedProblems,
  repeatedRejections,
  runningOrder,
  type ScriptTurn,
  scriptMinutes,
  scrubUnkeptLinks,
  sentencesOf,
  showShape,
  speechUnits,
} from '@newsroom/core';
import { MockActivityEnvironment } from '@temporalio/testing';
import { MockLanguageModelV4 } from 'ai/test';
import { describe, expect, test } from 'vitest';
import { loadPodcastConfig, loadShowBible } from '../src/podcast/config.ts';
import {
  checkerPrompt,
  connectionLines,
  LINKS_MARKER,
  linksPrompt,
  PODCAST_PROMPT_VERSION,
  PRODUCER_MARKER,
  producerPrompt,
  repairPrompt,
  type ShowContext,
  signoffLine,
  storyBlock,
  writerPrompt,
} from '../src/podcast/prompts.ts';
import { guardProblems, nameStorySegments, planEpisode, tidyPlan, tidyPlanWithDrops } from '../src/podcast/script.ts';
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
import { mockModel, testDeps } from './helpers.ts';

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
  return guardProblems(context, script, tidyPlan(weeklyPlan(hostsOf(language)), context, [PRICE_CUTS]));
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
    name: '(2026-12-19 episode) a turn that reads out five figures',
    language: 'en',
    mutate: (s) =>
      withTurn(s, 26, () => "Contoso's 40 percent, the 24-hour window, Northwind's 20 free hours, and 90 down to 12."),
    turns: [26],
    says: 'numbers in one turn',
  },
  {
    name: '(2026-12-19 episode) a list of names in one sentence',
    language: 'en',
    mutate: (s) => withTurn(s, 26, () => 'Contoso, Northwind, Fabrikam, Tailspin, Acme and Example Wire all had news.'),
    turns: [26],
    says: 'a list of',
  },
  {
    name: '(2026-12-19 episode) a question left hanging as the story ends',
    language: 'en',
    mutate: (s) => withTurn(s, 26, () => 'Is that the default for new projects too?'),
    turns: [26],
    says: 'left hanging',
  },
  {
    name: '(2026-12-19 episode) a question answered with a question',
    language: 'en',
    mutate: (s) => withTurn(s, 20, () => 'Have you ever waited on a full type check after a one-line edit?'),
    turns: [20],
    says: 'answers a question with another question',
  },
  {
    name: '(owner, 2026-12-21) a weekly goodbye that never says next week',
    language: 'en',
    mutate: (s) => setTurns(s, { 33: "That's it from us. Thanks for listening, Leo.", 34: 'You too. Bye, everyone.' }),
    turns: [34],
    says: 'back next week',
  },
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
    name: '(2026-12-19 episode) a list of names in one sentence',
    language: 'zh',
    mutate: (s) => withTurn(s, 26, () => 'Contoso、Northwind、Fabrikam、Tailspin、Acme 这周都有动静。'),
    turns: [26],
    says: 'a list of',
  },
  {
    name: '(2026-12-19 episode) a question left hanging as the story ends',
    language: 'zh',
    mutate: (s) => withTurn(s, 26, () => '那新项目也是默认打开吗？'),
    turns: [26],
    says: 'left hanging',
  },
  {
    name: '(owner, 2026-12-21) a weekly goodbye that never says next week',
    language: 'zh',
    mutate: (s) => setTurns(s, { 33: '这周就聊到这儿，谢谢收听。', 34: '你也是。大家拜拜。' }),
    turns: [34],
    says: 'back next week',
  },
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

describe('(2026-12-21 published episodes) the conversation has two roles and an ending', () => {
  const findings = (language: Lang, script: EpisodeScript) => weeklyFindings(language, script);
  const kinds = (script: EpisodeScript, change: Record<number, ScriptTurn['kind']>) => {
    const copy = structuredClone(script);
    copy.segments
      .flatMap((s) => s.turns)
      .forEach((turn, i) => {
        const kind = change[i + 1];
        if (kind) turn.kind = kind;
      });
    return copy;
  };
  test.each(['en', 'zh'] as const)('%s: four opinion turns in a row are flagged on the fourth', (language) => {
    const script = kinds(goodWeekly(language), { 23: 'observe', 24: 'observe', 25: 'observe', 26: 'observe' });
    expect(findings(language, script).filter((f) => f.includes('opinion turns in a row'))).toEqual([
      expect.stringMatching(/^Turn 26 /),
    ]);
  });
  test.each(['en', 'zh'] as const)('%s (2026-12-22): a question ends a run of opinions', (language) => {
    const script = kinds(goodWeekly(language), { 23: 'observe', 24: 'observe', 25: 'observe', 26: 'observe' });
    const third = script.segments.flatMap((s) => s.turns)[24];
    if (third) third.text = language === 'en' ? 'Does it?' : '是吗？';
    expect(findings(language, script).filter((f) => f.includes('opinion turns in a row'))).toEqual([]);
  });
  test.each(['en', 'zh'] as const)('%s: the host reading the facts instead of the explainer is flagged', (language) => {
    const script = structuredClone(goodWeekly(language));
    const [host, explainer] = hostsOf(language);
    for (const segment of script.segments.filter((s) => s.kind === 'story')) {
      for (const turn of segment.turns) turn.speaker = turn.speaker === host ? explainer : host;
    }
    expect(findings(language, script).some((f) => f.includes(`${host} reads more of the stories' facts`))).toBe(true);
  });
  test.each([
    ['en', 'If you build on it, this one is for you.', 'If you run a database, this one is for you.'],
    ['zh', '换个话题。做数据库的人，这条跟你有关。', '换个话题。做前端的人，这条跟你有关。'],
  ] as const)(
    '%s (2026-12-22 first weekly scripts): two transitions in one frame are flagged on the second',
    (language, one, two) => {
      const script = structuredClone(goodWeekly(language));
      const stories = script.segments.filter((s) => s.kind === 'story');
      [one, two].forEach((text, i) => {
        const turn = stories[i]?.turns[0];
        if (turn) Object.assign(turn, { text, kind: 'transition' });
      });
      expect(findings(language, script).filter((f) => f.includes('this transition reuses'))).toHaveLength(1);
      expect(findings(language, goodWeekly(language)).filter((f) => f.includes('this transition reuses'))).toEqual([]);
    },
  );
  test.each(['en', 'zh'] as const)(
    '%s (2026-12-22 first weekly scripts): a story told as an interview is flagged',
    (language) => {
      const script = structuredClone(goodWeekly(language));
      const story = script.segments.find((s) => s.kind === 'story');
      if (!story) throw new Error('no story');
      const [host, explainer] = hostsOf(language);
      const turn = (speaker: string, text: string): ScriptTurn => ({ speaker, kind: 'observe', text });
      story.turns = Array.from({ length: 6 }, (_, i) => [
        turn(host, language === 'en' ? `Question number ${i}?` : '那这个呢？'),
        turn(explainer, language === 'en' ? 'It does.' : '会的。'),
      ]).flat();
      expect(findings(language, script).some((f) => f.includes('are questions, an interview'))).toBe(true);
    },
  );
  test.each(['en', 'zh'] as const)('%s: a close of a recap and a goodbye is too abrupt', (language) => {
    const script = structuredClone(goodWeekly(language));
    const close = script.segments.at(-1);
    if (!close) throw new Error('no close');
    close.turns = [close.turns[0], close.turns.at(-1)].filter((t): t is ScriptTurn => Boolean(t));
    expect(findings(language, script).some((f) => f.startsWith('The close is too abrupt'))).toBe(true);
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
  const plan = (patch: Partial<ProducerPlan> = {}): ProducerPlan => ({ ...weeklyPlan(EN_HOSTS), ...patch });
  const sentence = (story: EpisodeStory, n: number) => materialSentences(story).find((s) => s.n === n)?.text;

  test('a link citing a sentence of each story is kept, with the sentences filled in by code', () => {
    const { plan: tidy, dropped } = tidyPlanWithDrops(plan(), context, [PRICE_CUTS]);
    expect(dropped).toEqual([]);
    expect(tidy.connections).toEqual([
      {
        kind: 'shared',
        storyIds: [101, 102],
        label: 'price cuts',
        idea: PRICE_CUTS.idea,
        evidence: [
          { storyId: 101, sentence: 8, quote: sentence(CONTOSO, 8) },
          { storyId: 102, sentence: 5, quote: sentence(NORTHWIND, 5) },
        ],
      },
    ]);
    expect(sentence(CONTOSO, 8)).toContain('the price cuts follow a move to its own chips');
    expect(sentence(NORTHWIND, 5)).toContain('the second round of price cuts');
  });

  test('a sentence number the story does not have drops the link', () => {
    const broken = {
      ...PRICE_CUTS,
      evidence: [
        { storyId: 101, sentence: 8 },
        { storyId: 102, sentence: 99 },
      ],
    };
    const { plan: tidy, dropped } = tidyPlanWithDrops(plan(), context, [broken]);
    expect(tidy.connections).toEqual([]);
    expect(dropped).toEqual([expect.stringContaining('no sentence of the material of story 102 is cited')]);
  });

  test('every listed story needs its own citation', () => {
    const lopsided = {
      ...PRICE_CUTS,
      evidence: [
        { storyId: 102, sentence: 5 },
        { storyId: 102, sentence: 6 },
      ],
    };
    expect(tidyPlanWithDrops(plan(), context, [lopsided]).dropped).toEqual([
      expect.stringContaining('story 101 is cited'),
    ]);
  });

  test('deep stories are reordered so connected stories sit together; the rest keep plan order', () => {
    expect(tidyPlan(plan(), context, [PRICE_CUTS]).deep.map((d) => d.storyId)).toEqual([101, 102, 103]);
    expect(tidyPlan(plan(), context).deep.map((d) => d.storyId)).toEqual([101, 103, 102]);
  });

  test('a third connection is dropped, and so are a link with no label or one story', () => {
    const second = {
      ...PRICE_CUTS,
      kind: 'contrast' as const,
      storyIds: [103, 104],
      label: 'faster tools, slower licenses',
      evidence: [
        { storyId: 103, sentence: 1 },
        { storyId: 104, sentence: 1 },
      ],
    };
    const third = {
      ...PRICE_CUTS,
      storyIds: [104, 105],
      label: 'data that stays put',
      evidence: [
        { storyId: 104, sentence: 2 },
        { storyId: 105, sentence: 1 },
      ],
    };
    const { plan: tidy, dropped } = tidyPlanWithDrops(plan(), context, [PRICE_CUTS, second, third]);
    expect(tidy.connections?.map((c) => c.label)).toEqual(['price cuts', 'faster tools, slower licenses']);
    expect(dropped).toEqual([expect.stringContaining('more than 2 connections')]);
    expect(tidyPlanWithDrops(plan(), context, [{ ...PRICE_CUTS, label: ' ' }]).dropped).toEqual([
      expect.stringContaining('no label'),
    ]);
    expect(tidyPlanWithDrops(plan(), context, [{ ...PRICE_CUTS, storyIds: [101, 101] }]).dropped).toEqual([
      expect.stringContaining('fewer than two stories'),
    ]);
  });

  test('(2026-12-21 review of PR 70) evidence is a whole sentence of the story, whatever language its names are in', () => {
    // A company the Chinese text names in Chinese (the summary prompt's own invented example).
    const lanshan: EpisodeStory = {
      ...TAILSPIN,
      storyId: 106,
      headlineZh: '蓝山机器人开源导航模型',
      summaryZh: '蓝山机器人开源了仓库机器人的导航模型。新模型在夜间光线下的定位误差减半。',
    };
    const material = { ...weeklyMaterial(), stories: [...weeklyMaterial().stories, lanshan] };
    const zhSentences = materialSentences(lanshan).filter((s) => s.part === 'summaryZh');
    expect(zhSentences.map((s) => s.text)).toEqual([
      '蓝山机器人开源了仓库机器人的导航模型。',
      '新模型在夜间光线下的定位误差减半。',
    ]);
    const cited = zhSentences[1]?.n as number;
    // Free text the model adds next to a citation ("quote") is never read: only the number is.
    const proposal = {
      ...PRICE_CUTS,
      storyIds: [104, 106],
      evidence: [
        { storyId: 104, sentence: 1 },
        { storyId: 106, sentence: cited, quote: '蓝山机器人' },
      ],
    };
    const { kept } = checkConnections([proposal], material, new Set([104, 106]));
    expect(kept[0]?.evidence[1]).toEqual({
      storyId: 106,
      sentence: cited,
      quote: '新模型在夜间光线下的定位误差减半。',
    });
  });

  test('(2026-12-20 review of PR 69) a dropped link takes its own words with it', () => {
    const invented = {
      ...PRICE_CUTS,
      label: 'a shared GPU shortage',
      idea: 'Both moves come from the same GPU shortage.',
      close: true,
      evidence: [{ storyId: 101, sentence: 8 }],
    };
    const { plan: tidy, dropped } = tidyPlanWithDrops(plan(), context, [invented]);
    expect(dropped).toEqual([expect.stringContaining('story 102 is cited')]);
    const written = JSON.stringify(tidy);
    expect(written).not.toContain('GPU shortage');
    expect(tidy.closing).toEqual(plan().closing);
  });

  test('the show closes on a link only when the link that asked for it is kept', () => {
    const closing = tidyPlan(plan(), context, [{ ...PRICE_CUTS, close: true }]).closing;
    expect(closing).toEqual({ strategy: 'thread', recap: plan().closing.recap, idea: PRICE_CUTS.idea });
    expect(tidyPlan(plan(), context, [PRICE_CUTS]).closing).toEqual(plan().closing);
    // A stored plan's own "thread" with no kept link becomes a takeaway; "thread" prose never survives.
    const stored: EpisodePlan = {
      ...plan(),
      connections: [],
      thread: 'cost',
      closing: { strategy: 'thread', recap: 'r', idea: 'everything is about cost' },
    };
    expect(tidyPlan(stored, context)).toMatchObject({ thread: '', closing: { strategy: 'takeaway', idea: '' } });
  });

  test('a plan sentence naming stories by ID that no kept link joins is removed', () => {
    const leaky = plan({
      coldOpen: 'Two price cuts in one week. Story 103 and story 104 are both about developer speed.',
      deep: weeklyPlan(EN_HOSTS).deep.map((d) =>
        d.storyId === 101
          ? {
              ...d,
              tension: 'Who benefits. Story 102 did the same.',
              listenerQuestions: ['见第 103、105 条。', 'When?'],
            }
          : d,
      ),
    });
    const { plan: tidy, dropped } = tidyPlanWithDrops(leaky, context);
    expect(tidy.coldOpen).toBe('Two price cuts in one week.');
    expect(tidy.deep.find((d) => d.storyId === 101)).toMatchObject({
      tension: 'Who benefits.',
      listenerQuestions: ['When?'],
    });
    expect(dropped).toEqual([
      'cold open: removed a sentence naming stories 103, 104',
      'story 101 tension: removed a sentence naming stories 101, 102',
      'story 101 question: removed a sentence naming stories 101, 103, 105',
    ]);
    // A kept link joins them, so the sentence stays.
    expect(tidyPlan(leaky, context, [PRICE_CUTS]).deep.find((d) => d.storyId === 101)?.tension).toBe(
      'Who benefits. Story 102 did the same.',
    );
    expect(scrubUnkeptLinks(tidyPlan(plan(), context, [PRICE_CUTS]), []).scrubbed).toEqual([]);
  });

  test('a link written in words, not IDs, is left to the script check: no code guesses which story a name means', () => {
    const named = plan({
      deep: weeklyPlan(EN_HOSTS).deep.map((d) =>
        d.storyId === 101 ? { ...d, tension: 'Northwind did the same thing two days later.' } : d,
      ),
    });
    expect(tidyPlanWithDrops(named, context).dropped).toEqual([]);
    // The script check is told to flag any link no kept connection makes.
    expect(checkerPrompt(context, goodWeeklyEn())).toContain(
      'unless it is one of the checked connections listed below',
    );
  });

  test('(2026-12-20 review of PR 69) a connected story may point back only to a partner already heard', () => {
    const early = withTurn(goodWeeklyEn(), 5, () => 'Same pattern as the last one, really. The cut starts in January.');
    expect(weeklyFindings('en', early)).toEqual([
      expect.stringMatching(/^Turn 5 \(.*links back before the connected story/),
    ]);
    // Turn 13 is inside Northwind, after Contoso: the kept connection licenses it.
    expect(weeklyFindings('en', goodWeeklyEn())).toEqual([]);
  });

  test('a story outside the plan drops the link', () => {
    const toAcme = {
      ...PRICE_CUTS,
      storyIds: [101, 105],
      evidence: [
        { storyId: 101, sentence: 7 },
        { storyId: 105, sentence: 1 },
      ],
    };
    expect(tidyPlanWithDrops(plan({ brief: [{ storyId: 104, point: 'license' }] }), context, [toAcme]).dropped).toEqual(
      [expect.stringContaining('story 105 is not in the plan')],
    );
    expect(checkConnections([toAcme], weeklyMaterial(), new Set([101, 105])).kept).toHaveLength(1);
  });

  test('only one cited sentence per listed story survives, and the same stories connect once', () => {
    const padded = {
      ...PRICE_CUTS,
      evidence: [...PRICE_CUTS.evidence, { storyId: 999, sentence: 1 }, { storyId: 101, sentence: 2 }],
    };
    const { kept, dropped } = checkConnections(
      [padded, { ...PRICE_CUTS, kind: 'contrast' as const, label: 'same pair again' }],
      weeklyMaterial(),
      new Set([101, 102, 103, 104, 105]),
    );
    expect(kept).toHaveLength(1);
    expect(kept[0]?.evidence.map((e) => [e.storyId, e.sentence])).toEqual([
      [101, 8],
      [102, 5],
    ]);
    expect(dropped).toEqual([expect.stringContaining('same stories as a connection already kept')]);
  });

  test('(2026-12-22 first weekly scripts) the explaining host brings every deep story', () => {
    const same = plan({ deep: plan().deep.map((d) => ({ ...d, lead: 'mia' })) });
    expect(tidyPlan(same, context).deep.map((d) => d.lead)).toEqual(['Leo', 'Leo', 'Leo']);
  });

  test('the producer plans with no links; the links step sees the planned stories, every sentence numbered', () => {
    expect('connections' in ProducerPlan.shape).toBe(false);
    expect(ProducerPlan.shape.closing.shape.strategy.options).toEqual(['question', 'takeaway']);
    const producer = producerPrompt(context);
    expect(producer).toContain('Links between stories are a separate step after this plan');
    expect(producer).not.toContain('copy a short phrase');
    const links = linksPrompt(context, { deep: plan().deep, brief: [] });
    expect(links).toContain(LINKS_MARKER);
    expect(links).toContain('story 101, story 103, story 102, in that order');
    expect(links).toContain(`[8] ${sentence(CONTOSO, 8)}`);
    expect(links).toContain('the same story on another day of the week');
    expect(links).not.toContain('### story 104');
  });

  test('sentences are cut where a sentence ends, in any language (recurring error 18: never at "Mr." or "U.S.")', () => {
    expect(sentencesOf('NovaModel 3.5 costs $0.40 per million tokens. It ships in January.')).toEqual([
      'NovaModel 3.5 costs $0.40 per million tokens.',
      'It ships in January.',
    ]);
    expect(sentencesOf('降价从 1 月起生效。真的吗？是的！')).toEqual(['降价从 1 月起生效。', '真的吗？', '是的！']);
    expect(sentencesOf('Mr. Lin of the U.S. unit cut prices on Jan. 4. Rivals waited.')).toEqual([
      'Mr. Lin of the U.S. unit cut prices on Jan. 4.',
      'Rivals waited.',
    ]);
    expect(materialSentences(CONTOSO).map((s) => s.part)).toEqual([
      'summaryEn',
      'summaryEn',
      'summaryZh',
      'summaryZh',
      'whyEn',
      'whyZh',
      'source0',
      'source0',
      'source0',
      'source0',
    ]);
  });
});

describe('the producer in two steps', () => {
  /** A model that answers the producer with `plan` and the links step with `links`, recording every prompt. */
  function producerModel(plan: ProducerPlan, links: unknown) {
    const prompts: string[] = [];
    const planReply = mockModel(JSON.stringify(plan));
    const linksReply = mockModel(JSON.stringify(links));
    const model = new MockLanguageModelV4({
      modelId: 'mock-model',
      doStream: async (options) => {
        const prompt = JSON.stringify(options.prompt);
        prompts.push(prompt);
        return prompt.includes(LINKS_MARKER) ? linksReply.doStream(options) : planReply.doStream(options);
      },
    });
    return { prompts, deps: testDeps({ model }) };
  }

  test('(2026-12-21) the plan comes first with no links in view; links come second, cite numbers and are checked by lookup', async () => {
    const invented = {
      ...PRICE_CUTS,
      storyIds: [103, 104],
      label: 'a shared GPU shortage',
      idea: 'Both moves come from one GPU shortage.',
      evidence: [
        { storyId: 103, sentence: 1 },
        { storyId: 104, sentence: 99 },
      ],
    };
    const { prompts, deps } = producerModel(weeklyPlan(EN_HOSTS), { connections: [PRICE_CUTS, invented] });
    const { plan, droppedConnections } = await new MockActivityEnvironment().run(() =>
      planEpisode(deps, config, contextFor('en')),
    );
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).toContain(PRODUCER_MARKER);
    expect(prompts[0]).not.toContain('[8] ');
    expect(prompts[1]).toContain(LINKS_MARKER);
    expect(prompts[1]).toContain('[8] The company said the price cuts follow');
    expect(plan.connections?.map((c) => c.label)).toEqual(['price cuts']);
    expect(droppedConnections).toEqual([expect.stringContaining('no sentence of the material of story 104 is cited')]);
    expect(JSON.stringify(plan)).not.toContain('GPU shortage');
  });

  test('with fewer than two stories planned there is nothing to link, and no links step', async () => {
    const one = { ...weeklyPlan(EN_HOSTS), deep: weeklyPlan(EN_HOSTS).deep.slice(0, 1), brief: [] };
    const { prompts, deps } = producerModel(one, { connections: [PRICE_CUTS] });
    const { plan } = await new MockActivityEnvironment().run(() => planEpisode(deps, config, contextFor('en')));
    expect(prompts).toHaveLength(1);
    expect(plan.connections).toEqual([]);
  });
});

describe('prompt lines written by code', () => {
  const context = contextFor('en');
  const zh = contextFor('zh');
  const kept = tidyPlan(weeklyPlan(EN_HOSTS), context, [PRICE_CUTS]);
  const none = tidyPlan(weeklyPlan(EN_HOSTS), context);

  test('connections: none, or each kept one with its evidence and its limit', () => {
    expect(connectionLines(none, 'en')).toMatch(
      /^Connections: none in this episode\. The stories are separate: don't link them/,
    );
    expect(connectionLines(none, 'zh')).toMatch(/^主线：这一期没有/);
    expect(connectionLines(kept, 'en')).toContain('shared "price cuts", stories 101 and 102');
    expect(connectionLines(kept, 'en')).toContain('story 102: "Northwind is cutting the hourly price');
    expect(connectionLines(kept, 'en')).toContain(`${PRICE_CUTS.idea} Stay inside that limit`);
    expect(connectionLines(kept, 'en')).toContain('claim no more than those sentences show');
    expect(connectionLines(kept, 'en')).toContain('Stay inside that limit');
    expect(connectionLines(kept, 'zh')).toContain('不要超出这个范围');
  });

  test('the goodbye line follows the calendar', () => {
    expect(signoffLine(dailyMaterial('2026-12-18'), 'en')).toContain("it's Friday");
    expect(signoffLine(dailyMaterial('2026-12-14'), 'en')).toContain('without promising when the next show is');
    expect(signoffLine(weeklyMaterial(), 'en')).toContain('never say "tomorrow"');
    expect(signoffLine(weeklyMaterial(), 'zh')).toContain('一周的道别');
  });

  test('(2026-12-22 PR 72 review) a one-day episode is told the weekly bible wording does not apply', () => {
    for (const language of ['en', 'zh'] as const) {
      const daily = contextFor(language, dailyMaterial('2026-12-14'));
      expect(writerPrompt(daily, none)).toContain('This is a one-day episode, not the weekly show');
      expect(producerPrompt(daily)).toContain('This is a one-day episode, not the weekly show');
      expect(writerPrompt(contextFor(language), none)).not.toContain('This is a one-day episode');
    }
  });

  test('(2026-12-22 PR 72 review) the quick round is connected only through the item that opens it', () => {
    const brief = (storyId: number) => ({ ...(none.brief[0] as EpisodePlan['brief'][number]), storyId, with: null });
    const deep = none.deep.slice(0, 1);
    const last = (deep[0] as EpisodePlan['deep'][number]).storyId;
    const link = {
      ...(kept.connections?.[0] as NonNullable<EpisodePlan['connections']>[number]),
      storyIds: [last, 903],
    };
    const plan = { deep, brief: [901, 902, 903].map(brief), connections: [link] };
    expect(runningOrder(plan).at(-1)).toMatchObject({ storyIds: [903, 901, 902], link: 'connected' });
    expect(runningOrder({ ...plan, connections: [] }).at(-1)).toMatchObject({
      storyIds: [901, 902, 903],
      link: 'new-subject',
    });
  });

  test('(2026-12-22 first weekly scripts) story segments without an ID take the planned one', () => {
    const script = goodWeeklyEn();
    const stories = script.segments.filter((s) => s.kind === 'story');
    const planned = { deep: stories.map((s) => ({ storyId: s.storyId })) } as Pick<EpisodePlan, 'deep'>;
    for (const s of stories) delete s.storyId;
    expect(nameStorySegments(script, planned)).toEqual(goodWeeklyEn());
    // A different number of story segments is a real mistake, left for the guards.
    expect(nameStorySegments(script, { deep: planned.deep.slice(1) })).toEqual(script);
  });

  test('(2026-12-22 first weekly scripts) the checker knows the hosts by name', () => {
    expect(checkerPrompt(context, goodWeeklyEn(), kept)).toContain('they are Mia and Leo, and may introduce');
  });

  test('a story block carries both "why" lines and its concepts', () => {
    const block = storyBlock(FABRIKAM, 'en', true, [INCREMENTAL]);
    expect(block).toContain('why it matters (zh): 大型代码库');
    expect(block).toContain('concept a listener may not know: incremental type checking: Checking only the code');
  });

  test('producer and writer', () => {
    const producer = producerPrompt(context);
    expect(producer).not.toContain('can be one deep story');
    expect(producer).not.toContain('"thread" only');
    const writer = writerPrompt(context, kept);
    expect(writer).toContain(connectionLines(kept, 'en'));
    expect(writer).toContain(signoffLine(context.material, 'en'));
    expect(writer).toContain('does the material above state it');
    expect(writer).toContain('"my read is"');
    expect(writer).toContain('the other host asks about it once');
    expect(writerPrompt(context, none)).toContain('Connections: none in this episode');
  });

  test('repair and checker', () => {
    const target = { turns: [3], metaTitle: false, metaDescription: false, metaSegments: [] };
    expect(repairPrompt(zh, goodWeeklyZh(), 'Turn 3: x', target)).toContain('新写的句子用中文口语');
    expect(repairPrompt(context, goodWeeklyEn(), 'Turn 3: x', target)).toContain('in English');
    const checker = checkerPrompt(context, goodWeeklyEn());
    expect(checker).toContain('gives a host another name, a job, employer, team or past');
    expect(checker).toContain('claims two stories share something, contrast or continue each other');
    expect(checker).toContain('claiming no more than the sentences it quotes show');
  });

  test('versions moved with the meaning', () => {
    expect(PODCAST_PROMPT_VERSION).toBe('p9');
    expect(loadShowBible('en').version).toBe('12');
    expect(loadShowBible('zh').version).toBe('17');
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
