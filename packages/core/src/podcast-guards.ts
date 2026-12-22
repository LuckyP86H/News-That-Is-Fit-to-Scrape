// The deterministic half of the script check (design Section 4.4): cheap rules
// run in code before the model check. Every problem names its turn and says what
// to do, because the list is the rewrite's feedback. Pure.
import type { EpisodeScript, PodcastLanguage, ScriptTurn } from './episode.ts';
import { flowProblems } from './podcast-flow.ts';
import { describesItsSources, type EpisodeMaterial, type ShowShape, storyDepth } from './podcast-material.ts';
import { numberMentions, unsupportedNumbers } from './podcast-numbers.ts';
import type { PlanConnection } from './podcast-plan.ts';
import { backchannelsIn, scriptMinutes, speechUnits, VOICE_TAGS } from './podcast-text.ts';

export interface GuardContext {
  language: PodcastLanguage;
  date: string;
  hosts: readonly string[];
  material: EpisodeMaterial;
  shape: ShowShape;
  /** Story IDs the producer chose to discuss in depth; each needs its own segment. */
  plannedDeep?: readonly number[];
  /** Connections the plan kept after `checkConnections`; links outside them are flagged. */
  connections?: readonly Pick<PlanConnection, 'storyIds'>[];
  /** The show bible's example lines, which a script must not copy. */
  bibleExamples?: readonly string[];
  /** Outlet names as the show says them. */
  outlets?: readonly string[];
}

interface Banned {
  pattern: RegExp;
  why: string;
}

const COMMON_BANNED: readonly Banned[] = [
  { pattern: /\bexcerpts?\b|\bbody text\b|\btitle[- ]only\b|摘录|正文/i, why: 'talks about the source material' },
];

/**
 * A host given a job, a team or a past (the bibles: "they never invent a life").
 * Matched outside quotation marks, and not after "if": "if my team ran this"
 * is an opinion. 2026-12-20 audit: "As someone who's run these clusters" and
 * "我们公司也在试" passed every check.
 */
const INVENTED_LIFE: Record<PodcastLanguage, RegExp> = {
  en: /\bas someone who(?:'s| has| had)? (?:run|built|worked|managed|shipped|been)\b|\bin my experience\b|\bI(?:'ve| have) seen (?:this|that|it) (?:before|a lot|many times|so many times)\b|\b(?<!\bif )(?:my|our) (?:team|company|startup|employer|boss|colleagues?|coworkers?|producer|old job|day job)\b|\bback when I\b|\bI used to (?:work|build|run|manage|ship)\b|\bwhen I (?:worked|was working) (?:at|on)\b/i,
  zh: /(?<!(?:如果|要是|假如|换成|假设)\s*)(?:我们(?:公司|团队|组里)|我(?:的)?同事|我老板)|以我(?:的)?经验|我见过(?:太多|很多|不少)|作为(?:一个)?(?:工程师|开发者|程序员|产品经理)|我(?:平时|一直|天天)(?:都)?(?:在)?用|我以前(?:在|做)/,
};

const BANNED: Record<PodcastLanguage, readonly Banned[]> = {
  en: [
    {
      pattern: /\b(?:the|our|this|these|my) (?:source|sources|summary|article says)\b(?![- ]code)/i,
      why: 'talks about the source material; name the outlet or just say what happened',
    },
    {
      pattern: /\baccording to (?:the|our) (?:source|article|report summary)/i,
      why: 'talks about the source material',
    },
    {
      pattern: /\b(?:great|good|excellent|fantastic|awesome) question\b|\bthat's a great point\b/i,
      why: 'AI-podcast cliché; just answer',
    },
    {
      pattern:
        /\b(?:delve|deep dive|dive (?:right )?in(?:to)?|buckle up|game[- ]changer|without further ado|stay tuned|only time will tell|in today's (?:fast-paced )?world|the possibilities are endless|mind[- ]blow(?:n|ing)|it's worth noting|let's unpack|in a world where)\b/i,
      why: 'AI-podcast cliché; say it plainly',
    },
    {
      pattern: /\b(?:breaking news|in other news|our listeners|ladies and gentlemen|this just in|welcome back to)\b/i,
      why: 'announcer register',
    },
    { pattern: /\bas an AI\b|\blanguage model like me\b/i, why: 'the hosts never talk about being a model mid-show' },
    {
      pattern:
        /\b(?:we(?:'re| are)|I'm|I am|both)(?: both)? AI(?:[- ]generated)? voices\b|\bAI[- ](?:written|generated) (?:digest|show|episode|podcast)\b/i,
      why: 'the AI disclosure is in the show notes and on the site, not spoken',
    },
    {
      pattern:
        /\b(?:the )?report (?:only|doesn't|does not|didn't|did not)\b|\bno word (?:on|yet)\b|\b(?:doesn't|does not|didn't|did not|don't|do not|won't) (?:tell|show|explain|mention) (?:me|us|you|anyone)\b|\b(?:isn't|wasn't|aren't|weren't|is not|was not) (?:mentioned|stated|specified|disclosed)\b|\b(?:leaves|left) (?:that|it|this) out\b|\b(?:hasn't|haven't|didn't|has not|did not) (?:said|say|specified|specify|disclosed|disclose|commented|comment)\b|\bwe (?:have )?(?:got )?(?:zero|no) (?:numbers|details|information)\b/i,
      why: 'claims about what the reporting leaves out; ask it as your own question instead',
    },
    {
      pattern: /\bnotorious(?:ly)?\b|\bfamously\b|\beveryone knows\b/i,
      why: 'a sweeping claim the material does not make',
    },
    {
      pattern:
        /\bI(?:'ve| have)? (?:just )?(?:tried|tested|used|installed|benchmarked|played (?:around )?with|ran) (?:it|this|that|them|one)\b|\bI(?:'ve| have) been (?:using|testing|running)\b|\b(?:yesterday|last night|last week),? I\b|\bin my (?:last|old|previous) job\b/i,
      why: 'invented personal experience',
    },
  ],
  zh: [
    {
      pattern: /来源(?:称|显示|提到|指出|里|中)|消息来源|原文|该摘要|摘要(?:里|中|指出|显示)|据来源/,
      why: '在谈论资料本身',
    },
    {
      pattern: /(?:好|这)个?问题问得(?:很)?好|问得(?:很)?好|好问题|你说得太对了|说得太好了/,
      why: 'AI 播客套话，直接回答',
    },
    {
      pattern:
        /值得一提的是|让我们拭目以待|拭目以待|不得不说|综上所述|总而言之|话不多说|让我们一起|让我们深入|深入探讨|在(?:当今|这个)(?:快节奏|日新月异)的|未来可期|赋能|保驾护航|重磅(?:消息|来袭)|干货满满/,
      why: '套话或书面腔，换成口语',
    },
    { pattern: /各位听众|听众朋友|欢迎收听|本台|下面播报|据悉|(?:^|[。！？])据报道/, why: '播音腔' },
    { pattern: /作为(?:一个)?(?:AI|人工智能)/, why: '节目里不以模型身份说话' },
    { pattern: /AI ?合成的声音|(?:由|是) ?AI ?(?:整理|生成|写)/, why: 'AI 声明在节目简介和网站上，节目里不说' },
    { pattern: /我(?:自己)?(?:试(?:了|过)|用过|亲测|测过|装过|跑过)|我(?:昨天|上周|前几天)/, why: '虚构个人经历' },
    {
      pattern: /(?:报道|消息|官方|他们|公司)(?:里|中)?(?:并)?(?:没有?|未)(?:提|说|透露|公布|说明|回应|给出)/,
      why: '评论报道没说什么；改成你自己的问题',
    },
    { pattern: /众所周知|大家都知道|向来如此/, why: '材料里没有的泛泛断言' },
    {
      pattern:
        /(?:完全|全都|压根|一概)没(?:有)?(?:提|说|给|讲)|(?:规格|数字|数据|细节|型号|时间表)(?:上)?(?:也|都)(?:没|未)(?:有)?(?:给|提|说|公布)|没(?:有)?(?:给出?)?具体(?:的)?(?:数字|数据|细节)/,
      why: '评论报道没说什么；改成你自己的问题',
    },
    { pattern: /别脑补|咱们不脑补|别猜动机|按材料|根据材料/, why: '节目里不谈写作规则' },
    {
      // "材料" alone is an ordinary word (materials science); these forms mean the writer's source material.
      pattern: /材料(?:里|中|上|只|也?没|并没|显示|提到|写)|(?:手头|今天)的材料|稿子里|报道里/,
      why: '在谈论资料本身；直接说发生了什么，或说成你自己的疑问',
    },
    {
      pattern: /马甲|滑跪|脑抽|摆烂|下绊子|内鬼|下黑手|炸毛|招谁惹谁|吊打|硬刚|绝绝子|干翻|缺肉|刷榜|刷分|刷基准|刷爆/,
      why: '网络流行语或夸张说法，换成平常的说法',
    },
  ],
};

/** Full forms a person talking would contract; a few are emphasis, many sound read aloud. */
const UNCONTRACTED =
  /\b(?:it is|that is|there is|what is|here is|I am|we are|you are|they are|do not|does not|is not|are not|cannot|I would|we will)\b/gi;
const MAX_UNCONTRACTED = 4;

/** Most percentages one Mandarin turn may say. */
const MAX_ZH_PERCENTAGES = 2;

const MAX_TURN_UNITS: Record<PodcastLanguage, number> = { en: 75, zh: 140 };
const SHORT_TURN_UNITS: Record<PodcastLanguage, number> = { en: 10, zh: 16 };
const LENGTH_RANGE = { min: 0.7, max: 1.35 };

/** Most numbers one turn may say (a "one" is ordinary speech, not a figure). */
const MAX_NUMBERS_PER_TURN = 3;
/** Most opinion turns in a row before someone answers, asks or adds a fact. */
const MAX_OBSERVE_RUN = 3;
/** The most of the first host's turns in one story that may be questions. */
const MAX_QUESTION_SHARE = 0.6;
/** A phrase this long (words; Mandarin: characters) in two transitions is a template. */
const TEMPLATE_UNITS = { en: 4, zh: 5 } as const;
const phrasesOf = (text: string, language: PodcastLanguage): Set<string> => {
  const plain = text.toLowerCase().replace(/<[^<>]*>|\|[^|]*\|/g, ' ');
  const size = TEMPLATE_UNITS[language];
  const phrases = new Set<string>();
  // Phrases stay inside a clause, so punctuation never joins two halves.
  for (const clause of plain.split(/[,.;:!?—，。；：！？、]/)) {
    // Mandarin units are Han characters, but a Latin name is one unit too: two transitions
    // that differ only in the company they name are not the same frame.
    const units = clause.match(language === 'en' ? /[\p{L}\p{N}'’]+/gu : /\p{Script=Han}|[\p{L}\p{N}]+/gu) ?? [];
    for (let k = 0; k + size <= units.length; k++)
      phrases.add(units.slice(k, k + size).join(language === 'en' ? ' ' : ''));
  }
  return phrases;
};

export const isQuestion = (text: string): boolean =>
  /(?:[?？][?!！？"'”’)]*|吗[。．.])\s*$/.test(
    text
      .replace(/<[^<>]*>|\|[^|]*\|/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );

/** The longest list said in one sentence: items between commas (en) or 顿号 (zh). */
export function longestList(text: string, language: PodcastLanguage): number {
  const plain = text.replace(/<[^<>]*>|\|[^|]*\|/g, ' ');
  let longest = 0;
  for (const sentence of plain.split(/[.!?。！？；;]+/)) {
    if (language === 'zh') {
      longest = Math.max(longest, (sentence.match(/、/g)?.length ?? 0) + 1);
      continue;
    }
    // Commas inside a number ("1,200") do not separate items.
    const parts = sentence.split(/,(?!\d{3}\b)/).map((p) => p.trim().split(/\s+/).filter(Boolean).length);
    if (parts.length < 5) continue;
    const sorted = [...parts].sort((a, b) => a - b);
    // A list's items are short; a sentence of long clauses is not a list.
    if ((sorted[Math.floor(sorted.length / 2)] ?? 99) <= 4) longest = Math.max(longest, parts.length);
  }
  return longest;
}

/** Every text of the day's material a number may be stated in. */
function materialTexts(material: EpisodeMaterial): string[] {
  const texts: string[] = [];
  for (const s of material.stories) {
    texts.push(s.headlineEn, s.summaryEn, s.whyEn, s.headlineZh, s.summaryZh, s.whyZh);
    for (const source of s.sources) texts.push(source.name, source.title, source.excerpt);
  }
  for (const w of material.words) texts.push(w.term, w.definitionEn, w.glossZh);
  return texts;
}

export function allowedNumbers(context: Pick<GuardContext, 'material' | 'shape' | 'date'>): number[] {
  const { material, shape, date } = context;
  const texts = materialTexts(material);
  for (const e of material.recentEpisodes) texts.push(e.title, ...e.date.split('-'));
  const values = texts.flatMap((t) => numberMentions(t).map((m) => m.value));
  const [year = 0, month = 0, day = 0] = date.split('-').map(Number);
  const speakable = material.stories.filter((s) => storyDepth(s) !== 'none').length;
  return [
    ...values,
    year,
    month,
    day,
    material.stories.length,
    speakable,
    shape.deepStories,
    shape.briefStories,
    shape.deepStories + shape.briefStories,
    Math.round(shape.targetMinutes),
  ];
}

const sentences = (text: string, language: PodcastLanguage): number =>
  text.split(/[.!?。！？]+(?:\s|$|(?=\p{Script=Han}))/u).filter((s) => speechUnits(s, language) >= 6).length;

/**
 * The first word of a turn, to catch repeated openers. In Mandarin: a
 * one-character opener set off by punctuation ("对，", "嗯，", "那，"), else the
 * first two characters. 2026-12-20 audit: taking two characters always made
 * "对，" invisible, though the bible names it as the opener not to overuse.
 */
export function opener(text: string, language: PodcastLanguage): string {
  const clean = text.replace(/<[^<>]*>|\|[^|]*\|/g, ' ').trim();
  if (language === 'en') return /^[A-Za-z']+/.exec(clean)?.[0].toLowerCase() ?? '';
  const single = /^([对嗯那哦诶好])[，,。！!、…—\s]/u.exec(clean);
  if (single?.[1]) return single[1];
  return /^\p{Script=Han}{2}/u.exec(clean)?.[0] ?? '';
}

/** Openers so ordinary that only heavy repetition is a problem. */
const PLAIN_OPENERS = new Set(['the', 'a', 'and', 'it', 'i', 'this', '我们', '这个', '一个', '对', '嗯']);

/**
 * Whether spoken text names a vocabulary term. Terms often carry a gloss or an
 * abbreviation in brackets, "Crypto Irregularity Review Group (CIRG)" or
 * "MoE（Mixture of Experts）", which no host says verbatim: either part counts.
 * Latin-script parts must match as whole words, so "MoE" is not found in "Moenia".
 */
export function saysTerm(said: string, term: string): boolean {
  const normalize = (value: string) =>
    value.replace(/（/g, '(').replace(/）/g, ')').replace(/[’‘]/g, "'").toLowerCase().replace(/\s+/g, ' ').trim();
  const text = normalize(said);
  const normalized = normalize(term);
  const inners = [...normalized.matchAll(/\(([^()]+)\)/g)].map((match) => match[1]);
  const outer = normalized.replace(/\([^()]*\)/g, ' ');
  const parts = [normalized, outer, ...inners]
    .map((x) => x?.replace(/\s+/g, ' ').trim())
    .filter((x): x is string => Boolean(x && (x.length >= 2 || x === normalized)));
  return parts.some((part) => {
    if (!/^[\x20-\x7e]+$/.test(part)) return text.includes(part);
    const escaped = part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![a-z0-9])${escaped}(?:s|es)?(?![a-z0-9])`).test(text);
  });
}

export function scriptProblems(script: EpisodeScript, context: GuardContext): string[] {
  const { language, hosts, material, shape } = context;
  const problems: string[] = [];
  if (script.language !== language) problems.push(`The script language is ${script.language}, expected ${language}.`);

  const eligible = new Map(
    material.stories.filter((s) => storyDepth(s) !== 'none').map((s) => [s.storyId, s] as const),
  );
  const flat = script.segments.flatMap((segment) => segment.turns.map((turn) => ({ segment, turn })));
  const allowed = allowedNumbers(context);
  const label = (i: number, turn: ScriptTurn) => `Turn ${i + 1} (${turn.speaker}, ${turn.kind})`;

  // ---- Structure ------------------------------------------------------------
  const kinds = script.segments.map((s) => s.kind);
  if (kinds[0] !== 'open' || kinds.filter((k) => k === 'open').length !== 1) {
    problems.push('The show must start with exactly one open segment.');
  }
  if (kinds.at(-1) !== 'close' || kinds.filter((k) => k === 'close').length !== 1) {
    problems.push('The show must end with exactly one close segment.');
  }
  const deepSegments = script.segments.filter((s) => s.kind === 'story');
  for (const segment of deepSegments) {
    if (segment.storyId === undefined || !eligible.has(segment.storyId)) {
      problems.push(`Story segment '${segment.title}' needs the storyId of one of today's usable stories.`);
    }
  }
  const ids = deepSegments.map((s) => s.storyId);
  if (new Set(ids).size !== ids.length) problems.push('Two story segments are about the same story.');
  for (const id of context.plannedDeep ?? []) {
    if (!ids.includes(id)) problems.push(`The plan gives story ${id} its own segment, but there is none.`);
  }
  const closing = script.segments.find((s) => s.kind === 'close');
  if (closing && !closing.turns.some((t) => t.kind === 'reflect')) {
    problems.push('The close segment needs a reflect turn: the one-breath recap and the closing thought.');
  }
  if (flat.at(-1)?.turn.kind !== 'signoff') problems.push('The last turn must be the sign-off.');

  const wordTurns = flat.filter(({ segment, turn }) => segment.kind === 'word' || turn.kind === 'word');
  // The show explains a term inside its story, when a host asks; a separate
  // word segment turns the episode into a glossary (owner, 2026-12-20).
  if (wordTurns.length > 0) {
    problems.push(
      'Remove the word segment: explain a term inside its own story, when a host asks about it, never as a separate glossary item.',
    );
  }

  // ---- Turn by turn ---------------------------------------------------------
  const share = new Map<string, number>(hosts.map((h) => [h, 0]));
  let run = 0;
  let backchannels = 0;
  flat.forEach(({ segment, turn }, i) => {
    const at = label(i, turn);
    if (!hosts.includes(turn.speaker)) problems.push(`${at}: the only speakers are ${hosts.join(' and ')}.`);
    share.set(turn.speaker, (share.get(turn.speaker) ?? 0) + speechUnits(turn.text, language));
    run = flat[i - 1]?.turn.speaker === turn.speaker ? run + 1 : 1;
    if (run === 4) problems.push(`${at}: one host has four turns in a row; let the other in, or merge turns.`);

    const storyId = turn.storyId ?? segment.storyId;
    if (storyId !== undefined && !eligible.has(storyId)) {
      problems.push(`${at}: story ${storyId} is not one of today's usable stories.`);
    }
    if (turn.kind === 'news' && storyId === undefined) problems.push(`${at}: a news turn needs a storyId.`);

    const units = speechUnits(turn.text, language);
    if (units > MAX_TURN_UNITS[language]) {
      problems.push(
        `${at}: too long to say in one breath (${units} ${language === 'en' ? 'words' : '字'}, limit ${MAX_TURN_UNITS[language]}); split it with a reaction or question from the other host.`,
      );
    }
    if (turn.kind === 'explain' && sentences(turn.text, language) > 3) {
      problems.push(`${at}: an explanation is at most two sentences.`);
    }

    const numbers = unsupportedNumbers(turn.text.replaceAll('|', ' '), allowed);
    if (numbers.length > 0) {
      problems.push(
        `${at}: ${numbers.map((n) => `"${n}"`).join(', ')} is not a number any of today's stories states; use only stated numbers, with no arithmetic or rounding, or drop it.`,
      );
    }

    const plain = turn.text.replace(/<[^<>]*>/g, ' ').replaceAll('|', ' ');
    const figures = numberMentions(turn.text.replace(/<[^<>]*>|\|[^|]*\|/g, ' ')).filter((m) => m.value !== 1);
    if (figures.length > MAX_NUMBERS_PER_TURN) {
      problems.push(
        `${at}: ${figures.length} numbers in one turn; say the one or two that matter and leave the rest to the reading site.`,
      );
    }
    const list = longestList(turn.text, language);
    if (list > 4) {
      problems.push(
        `${at}: a list of ${list} things in one sentence; name the two that matter, or say how many there are.`,
      );
    }
    // The recap carries no figures (show bible). In a live Mandarin episode the
    // voice read a recap's "83 倍" as 83 percent.
    if (language === 'zh' && turn.kind === 'reflect' && /\d\s*(?:倍|[%％])|百分之/.test(plain)) {
      problems.push(`${at}: 结尾回顾不带数字（倍数、百分比都不说），用话说清发生了什么。`);
    }
    // Percentages read out in a row are noise in the ear (owner's feedback on the Mandarin show).
    if (language === 'zh' && (plain.match(/[%％]|百分之/g)?.length ?? 0) > MAX_ZH_PERCENTAGES) {
      problems.push(`${at}: 一次发言最多 ${MAX_ZH_PERCENTAGES} 个百分比；只说最相关的，或拆成两个人的对话。`);
    }
    for (const { pattern, why } of [...COMMON_BANNED, ...BANNED[language]]) {
      const hit = pattern.exec(plain);
      if (hit) problems.push(`${at}: "${hit[0].trim()}" is banned (${why}).`);
    }
    const life = INVENTED_LIFE[language].exec(plain.replace(/"[^"]*"|“[^”]*”|「[^」]*」/g, ' '));
    if (life) {
      problems.push(
        `${at}: "${life[0].trim()}" gives a host a job, team or past; the hosts have no life outside the show. Say it as an opinion or a question.`,
      );
    }

    for (const tag of turn.text.match(/<[^<>]*>/g) ?? []) {
      if (!(VOICE_TAGS as readonly string[]).includes(tag)) {
        problems.push(`${at}: ${tag} is not an allowed voice tag (${VOICE_TAGS.join(' ')}).`);
      }
    }
    if ((turn.text.match(/\|/g)?.length ?? 0) % 2 !== 0) problems.push(`${at}: unbalanced | around a backchannel.`);
    const inside = backchannelsIn(turn.text);
    backchannels += inside.length;
    if (inside.length > 1) problems.push(`${at}: at most one backchannel in a turn.`);
    if (inside.some((b) => speechUnits(b, language) > 4)) {
      problems.push(`${at}: a |backchannel| is a short listener sound, not a sentence.`);
    }
    if (/\*[^*]+\*|https?:\/\/|[#`[\]]|[(（](?:laughs?|pause|chuckles?|笑|停顿)/i.test(turn.text)) {
      problems.push(`${at}: contains stage directions, markdown or a link; write only spoken words and voice tags.`);
    }
    if (describesAsSource(turn.text)) problems.push(`${at}: talks about the sources instead of the news.`);
  });

  // ---- Conversation --------------------------------------------------------
  // Each pattern below was measured in the published episodes (2026-12-21):
  // about half of all turns were opinions in a row, either host read the news,
  // and the close was a list and a goodbye. Structure only (turn kinds,
  // speakers, punctuation): whether a reply dodges is the model checker's call.
  let observeRun = 0;
  flat.forEach(({ segment, turn }, i) => {
    const at = label(i, turn);
    // A question asks something, whatever kind the writer gave it, so it ends the run.
    observeRun = turn.kind === 'observe' && !isQuestion(turn.text) ? observeRun + 1 : 0;
    if (observeRun === MAX_OBSERVE_RUN + 1) {
      problems.push(
        `${at}: ${observeRun} opinion turns in a row; let the other host answer, ask, or add the next fact instead.`,
      );
    }
    if (!isQuestion(turn.text) || segment.kind === 'close' || turn.kind === 'reflect' || turn.kind === 'signoff')
      return;
    const next = flat[i + 1];
    if (!next || next.segment !== segment) {
      problems.push(`${at}: the question is left hanging as the segment ends; answer it in the next turn, or cut it.`);
      return;
    }
    if (next.turn.speaker === turn.speaker) return;
    const reply = next.turn.text.replace(/<[^<>]*>|\|[^|]*\|/g, ' ').trim();
    if (isQuestion(reply) && sentences(reply, language) <= 1 && speechUnits(reply, language) > 4) {
      problems.push(`${label(i + 1, next.turn)}: answers a question with another question; answer it first.`);
    }
  });
  // The first Mandarin script on the new prompts (2026-12-22) introduced four
  // stories with one sentence frame and asked a question in most of the host's
  // turns: roles without a conversation. Counted, never matched against a list.
  const framed = new Map<string, number>();
  flat.forEach(({ segment, turn }, i) => {
    if (turn.kind !== 'transition' || segment.kind === 'open' || segment.kind === 'close') return;
    const phrases = phrasesOf(turn.text, language);
    const seen = [...phrases].find((p) => framed.has(p));
    if (seen) {
      problems.push(
        `${label(i, turn)}: this transition reuses '${seen}' from turn ${framed.get(seen)}; lead in with other words.`,
      );
    }
    for (const p of phrases) if (!framed.has(p)) framed.set(p, i + 1);
  });
  for (const segment of script.segments) {
    if (segment.kind !== 'story' || !hosts[0]) continue;
    const mine = flat.map((f, i) => ({ ...f, i })).filter((f) => f.segment === segment && f.turn.speaker === hosts[0]);
    const asked = mine.filter((f) => isQuestion(f.turn.text));
    if (mine.length < 6 || asked.length <= mine.length * MAX_QUESTION_SHARE) continue;
    // Named one by one so the surgical repair can change just enough of them.
    for (const f of asked.slice(Math.floor(mine.length * MAX_QUESTION_SHARE))) {
      problems.push(
        `${label(f.i, f.turn)}: ${asked.length} of ${hosts[0]}'s ${mine.length} turns in this story are questions, an interview; react, finish the thought or doubt it here instead of asking.`,
      );
    }
  }
  if (closing) {
    const speakers = new Set(closing.turns.map((t) => t.speaker));
    if (closing.turns.length < 3 || speakers.size < 2) {
      problems.push(
        'The close is too abrupt: the first host signals the wrap, the takeaway with a short recap, the other host answers once, then the goodbye (at least three turns, both hosts).',
      );
    }
  }
  const [host, explainer] = hosts;
  if (host && explainer) {
    const facts = (name: string) =>
      flat.filter(({ segment, turn }) => segment.kind === 'story' && turn.kind === 'news' && turn.speaker === name)
        .length;
    if (facts(host) >= 3 && facts(host) > facts(explainer)) {
      problems.push(
        `${host} reads more of the stories' facts (${facts(host)} news turns) than ${explainer} (${facts(explainer)}); ${host} hosts and asks, ${explainer} brings the facts.`,
      );
    }
  }

  // Titles and the description are read by listeners too.
  for (const text of [script.title, script.description, ...script.segments.map((s) => s.title)]) {
    const numbers = unsupportedNumbers(text, allowed);
    if (numbers.length > 0) {
      problems.push(`Title or description "${text}": ${numbers.join(', ')} is not a number today's stories state.`);
    }
    const hit = [...COMMON_BANNED, ...BANNED[language]].map((b) => b.pattern.exec(text)?.[0]).find(Boolean);
    if (hit) problems.push(`Title or description "${text}": "${hit}" is banned.`);
  }

  // ---- The show as a whole --------------------------------------------------
  const total = [...share.values()].reduce((a, b) => a + b, 0);
  for (const host of hosts) {
    if (total > 0 && (share.get(host) ?? 0) / total < 0.25) {
      problems.push(`${host} says less than a quarter of the show; make it a conversation between two people.`);
    }
  }
  if (backchannels > Math.ceil(flat.length * 0.4)) {
    problems.push(
      `${backchannels} backchannels in ${flat.length} turns is too many; keep about one every three turns.`,
    );
  }
  // These two name the turns to change, so the surgical repair can fix them in
  // place, and put the words in single quotes: a double-quoted "okay" or "this"
  // would be banned from every later draft by repeatedRejections (2026-12-20).
  if (language === 'en') {
    const formal = flat.map(({ turn }) => turn.text.replaceAll('\u2019', "'").match(UNCONTRACTED) ?? []);
    if (formal.flat().length > MAX_UNCONTRACTED) {
      formal.forEach((found, i) => {
        const turn = flat[i]?.turn;
        if (found.length === 0 || !turn) return;
        const phrases = [...new Set(found.map((f) => f.toLowerCase()))].map((f) => `'${f}'`).join(', ');
        problems.push(`${label(i, turn)}: ${phrases} sounds read aloud; contract it (it's, that's, I'm, don't).`);
      });
    }
  }
  const limit = Math.max(3, Math.ceil(flat.length * 0.13));
  const openers = new Map<string, number>();
  flat.forEach(({ turn }, i) => {
    if (turn.kind === 'greeting' || turn.kind === 'signoff') return;
    const first = opener(turn.text, language);
    if (!first) return;
    const count = (openers.get(first) ?? 0) + 1;
    openers.set(first, count);
    const max = PLAIN_OPENERS.has(first) ? limit * 2 : limit;
    if (count > max) {
      problems.push(
        `${label(i, turn)}: ${count} turns so far open with '${first}' (limit ${max}); start this one another way.`,
      );
    }
  });
  const lengths = flat.map(({ turn }) => speechUnits(turn.text, language));
  if (lengths.length >= 12) {
    const short = lengths.filter((n) => n <= SHORT_TURN_UNITS[language]).length;
    if (short / lengths.length < 0.15) {
      problems.push(
        `Only ${short} of ${lengths.length} turns are short (${SHORT_TURN_UNITS[language]} ${language === 'en' ? 'words' : '字'} or fewer); real talk has many quick reactions and short questions, about one turn in four.`,
      );
    }
    const mean = lengths.reduce((a, b) => a + b, 0) / lengths.length;
    const spread = Math.sqrt(lengths.reduce((a, b) => a + (b - mean) ** 2, 0) / lengths.length) / mean;
    if (spread < 0.35) {
      problems.push('The turns are all about the same length; mix very short reactions with longer explanations.');
    }
  }
  const minutes = scriptMinutes(script);
  if (minutes < shape.targetMinutes * LENGTH_RANGE.min || minutes > shape.targetMinutes * LENGTH_RANGE.max) {
    const wanted = Math.round(shape.targetMinutes * (language === 'en' ? 165 : 260));
    const have = Math.round(minutes * (language === 'en' ? 165 : 260));
    problems.push(
      `The show runs about ${minutes.toFixed(1)} minutes (${have} ${language === 'en' ? 'words' : '字'}); aim for ${shape.targetMinutes} minutes (about ${wanted}).`,
    );
  }
  problems.push(
    ...flowProblems(script, {
      language,
      hosts,
      material,
      ...(context.connections ? { connections: context.connections } : {}),
      ...(context.bibleExamples ? { bibleExamples: context.bibleExamples } : {}),
      ...(context.outlets ? { outlets: context.outlets } : {}),
    }),
  );
  return problems;
}

/** A turn that says the material is missing, in the words older meta-summaries used. */
function describesAsSource(text: string): boolean {
  return describesItsSources({
    storyId: 0,
    headlineEn: text,
    summaryEn: '',
    whyEn: '',
    headlineZh: '',
    summaryZh: '',
    whyZh: '',
    sources: [],
  });
}

/**
 * Lines a rewrite brings back after a check rejected them. The checker quotes
 * the words it rejects ("Turn 65: "…" — why"); a later draft that contains the
 * same words again fails for free, before the paid check sees it.
 * 2026-12-02: the third Nov 27 zh draft repeated, word for word, a sentence
 * the first check had rejected, because only the latest findings were passed on.
 */
export function repeatedRejections(script: EpisodeScript, feedback: string): string[] {
  // One finding per line, its quoted words first: "Turn 65: "…" — why". Only
  // that first quote counts, so a stray quote mark in the reason cannot shift
  // the pairing of every quote after it.
  const quotes = new Set(
    feedback
      .split('\n')
      .map((line) => /["“]([^"“”\n]{4,120})["”]/.exec(line)?.[1]?.trim() ?? '')
      .filter((q) => q.length >= 4),
  );
  if (quotes.size === 0) return [];
  const places: { at: string; text: string }[] = [
    { at: 'The title', text: script.title },
    { at: 'The description', text: script.description },
  ];
  let n = 0;
  for (const segment of script.segments) {
    places.push({ at: `The chapter title "${segment.title}"`, text: segment.title });
    for (const turn of segment.turns) {
      n++;
      places.push({ at: `Turn ${n}`, text: turn.text });
    }
  }
  const problems: string[] = [];
  for (const quote of quotes) {
    for (const place of places) {
      if (place.text.includes(quote)) {
        problems.push(
          `${place.at} repeats "${quote}", which a check already rejected. Leave it out, or ask it as a plain question.`,
        );
      }
    }
  }
  return problems;
}
