// The deterministic half of the script check (design Section 4.4): cheap rules
// run in code before the model check. Every problem names its turn and says what
// to do, because the list is the rewrite's feedback. Pure.
import type { EpisodeScript, PodcastLanguage, ScriptTurn } from './episode.ts';
import { describesItsSources, type EpisodeMaterial, type ShowShape, storyDepth } from './podcast-material.ts';
import { numberMentions, unsupportedNumbers } from './podcast-numbers.ts';
import { backchannelsIn, scriptMinutes, speechUnits, VOICE_TAGS } from './podcast-text.ts';

export interface GuardContext {
  language: PodcastLanguage;
  date: string;
  hosts: readonly string[];
  material: EpisodeMaterial;
  shape: ShowShape;
  /** Story IDs the producer chose to discuss in depth; each needs its own segment. */
  plannedDeep?: readonly number[];
}

interface Banned {
  pattern: RegExp;
  why: string;
}

const COMMON_BANNED: readonly Banned[] = [
  { pattern: /\bexcerpts?\b|\bbody text\b|\btitle[- ]only\b|摘录|正文/i, why: 'talks about the source material' },
];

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

/** Every number the day's stories state, plus the edition's own metadata. */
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

/** Words before a number that make it approximate or a bound: "nearly 140", "over a million", 近 140, 最高可达 2200. */
const HEDGE_BEFORE_DIRECT =
  /(?:\b(nearly|almost|about|around|roughly|approximately|circa|some|no fewer than|not more than|not less than|not fewer than|no more than|no less than|over|more than|less than|fewer than|under|below|beneath|above|beyond|exceeding|up to|down to|at least|at most|as many as|as much as|as low as|as high as|as few as|as little as|close to|upwards of|just over|just under|well over|well under|capped at|(?:a )?(?:maximum|max|minimum|min)(?: of)?|(?:cap|limit|threshold) of)\s*$|\b(sub-)\s*$|(<=|>=|<|>|≤|≥)\s*$|(最低可达|最高仅|最高可达|最高可实现|最高达|最高|最多|至多|高达|可达|不超过|不高于|不大于|不少于|不低于|不小于|不到|不足|低于|少于|小于|未满|逼近|突破|超过|超|逾|高于|大于|多于|至少|起码|最少|最低|多达|近|将近|接近|约莫|约|大约|大概|差不多)\s*$)/i;
/** Multi-character Chinese qualifiers that may sit before a short comparison modifier: 最高可达同类模型的 5 倍, 高达其 10 倍, 最高可达每秒 2200. */
const HEDGE_BEFORE_CLAUSE =
  /(最低可达|最高可达|最高可实现|最高达|高达|可达|超过|不超过|不高于|不大于|不少于|不低于|不小于|低于|少于|小于|高于|大于|多于|逼近|突破|将近|接近)(?:了)?(?:[^\d,，。；;！？!?\n]{0,16}的|[^\d,，。；;！？!?\n]{0,6})\s*$/;
/** Words after a number that do the same: 140 左右, 140 多, 30B 以上, 250 吨以下, "140 or so", "30B+". */
const HEDGE_AFTER_DIRECT =
  /^\s*(?:(左右|多|余|上下|以上|以下|以内|开外|出头|起)|(?:%|percent|[A-Za-z/]+\s+)?(or so|-?odd|or more|or less|or fewer|or higher|or lower|plus)\b|(?:%|percent|[A-Za-z/]+)?\s*(\+)(?![0-9]))/i;
/** Unambiguous Chinese post-qualifiers that may follow a short unit: 250 吨以下, 50 万元以上, 140 年左右, 5 倍多. */
const HEDGE_AFTER_WITH_UNIT =
  /^\s*(?:(?:[%％]|[A-Za-z/]{1,10}|[\u4e00-\u9fff]{1,5})\s*(以上|以下|以内|开外|出头|左右|上下)|(?:[%％]|[A-Za-z/]{1,10}|[\u4e00-\u9fff]{1,2})\s*(多|余|起))/;
/** Threshold/limit nouns that preserve a source bound: "250-ton threshold", "250 吨上限". */
const HEDGE_AFTER_THRESHOLD =
  /^\s*(?:(?:%|-[A-Za-z]+|\s+[A-Za-z]+)?\s*(threshold|limit|cap|ceiling|floor|maximum|minimum|max|min)\b|[\u4e00-\u9fff]{0,2}(门槛|上限|下限|红线|限额|阈值))/i;

/**
 * The qualifier around the first occurrence of `mention` not yet taken. Mentions
 * do not arrive in text order (digits first, then words), so each occurrence is
 * claimed once instead of scanning forward.
 */
export function hedgeAt(rawText: string, mention: string, taken: Set<number>): string | undefined {
  return hedgeSpanAt(rawText, mention, taken)?.hedge;
}

/**
 * Claims the next standalone occurrence of `mention` and returns it with its
 * qualifier, so callers can judge that occurrence rather than the first.
 */
export function hedgeSpanAt(
  rawText: string,
  mention: string,
  taken: Set<number>,
): { hedge: string | undefined; at: number; phrase: string } | undefined {
  // Mentions are read from NFKC-normalized text, so claim occurrences in the
  // same normalization; indices stay consistent within one taken set.
  const text = rawText.normalize('NFKC');
  // An occurrence counts only when it stands as its own number: "5" inside
  // "15", 五 inside 十五, or "one" inside "someone" is a different mention.
  const standsAlone = (at: number): boolean => {
    const before = at > 0 ? (text[at - 1] as string) : '';
    const after = text[at + mention.length] ?? '';
    const first = mention[0] as string;
    if (/\d/.test(first)) return !/[\d.]/.test(before) && !/\d/.test(after);
    if (/[A-Za-z]/.test(first)) return !/[A-Za-z]/.test(before) && !/[A-Za-z]/.test(after);
    return (
      !/[零〇一二两三四五六七八九十百千万亿点]/.test(before) && !/[零〇一二两三四五六七八九十百千万亿点]/.test(after)
    );
  };
  let at = text.indexOf(mention);
  while (at >= 0 && (taken.has(at) || !standsAlone(at))) at = text.indexOf(mention, at + 1);
  if (at < 0) return undefined;
  taken.add(at);
  // The digit parser consumes "多"/"余" inside Chinese scaled figures like "20 多万".
  const embedded = /[多余]/.exec(mention)?.[0];
  if (embedded) return { hedge: embedded, at, phrase: mention };
  const beforeClause =
    text
      .slice(Math.max(0, at - 32), at)
      .split(/[,，。；;！？!?\n]/)
      .at(-1) ?? '';
  const clauseStart = at - beforeClause.length;
  // A range endpoint is hedged by the range itself: "100-200" states neither
  // endpoint as an exact figure.
  const rangeBefore = /(\d[\d.,]*)\s*[-–—~]\s*$/.exec(beforeClause);
  if (rangeBefore) {
    return {
      hedge: 'range-upper',
      at,
      phrase: text.slice(clauseStart + (rangeBefore.index ?? 0), at + mention.length).trim(),
    };
  }
  // "超过百分之三十": the qualifier sits before 百分之, the mention after it.
  const clause = beforeClause.replace(/百分之\s*$/, '');
  const beforeDirect = clause.match(HEDGE_BEFORE_DIRECT);
  const beforeMatch = beforeDirect ?? clause.match(HEDGE_BEFORE_CLAUSE);
  const before =
    (beforeDirect?.[1] ?? beforeDirect?.[2] ?? beforeDirect?.[3] ?? beforeDirect?.[4]) ||
    clause.match(HEDGE_BEFORE_CLAUSE)?.[1];
  if (before) {
    const hedgeStart = clauseStart + (beforeMatch?.index ?? clause.length - before.length);
    // 最近 ("recently") is not the approximator 近.
    if (!(before.trim() === '近' && text[hedgeStart - 1] === '最')) {
      return { hedge: before.trim(), at, phrase: text.slice(hedgeStart, at + mention.length).trim() };
    }
  }
  const tail = text.slice(at + mention.length, at + mention.length + 24);
  const rangeAfter = /^[-–—~]\s*\d[\d.,]*/.exec(tail);
  if (rangeAfter) {
    return { hedge: 'range-lower', at, phrase: text.slice(at, at + mention.length + rangeAfter[0].length).trim() };
  }
  const afterDirect = tail.match(HEDGE_AFTER_DIRECT);
  const afterWithUnit = tail.match(HEDGE_AFTER_WITH_UNIT);
  const afterThreshold = tail.match(HEDGE_AFTER_THRESHOLD);
  const afterMatch = afterDirect ?? afterWithUnit ?? afterThreshold;
  const after =
    (afterDirect?.[1] ?? afterDirect?.[2] ?? afterDirect?.[3]) ||
    (afterWithUnit?.[1] ?? afterWithUnit?.[2]) ||
    (afterThreshold?.[1] ?? afterThreshold?.[2]);
  const phrase = after ? text.slice(at, at + mention.length + (afterMatch?.[0].length ?? 0)).trim() : mention;
  return { hedge: after?.trim() || undefined, at, phrase };
}

/** Which way a bound qualifier points: a floor the figure clears, or a ceiling it stays under. */
export function boundDirection(hedge: string): 'lower' | 'upper' | undefined {
  const h = hedge.trim().toLowerCase();
  if (
    /^(?:over|more than|above|beyond|exceeding|at least|no less than|no fewer than|not less than|not fewer than|upwards of|just over|well over|down to|as low as|as few as|as little as|or more|or higher|plus|\+|>|≥|range-lower|超过|超|逾|高于|大于|多于|至少|起码|最少|最低|最低可达|不少于|不低于|不小于|突破|以上|开外|出头|起|多|余|下限|floor|minimum|min)$/.test(
      h,
    )
  )
    return 'lower';
  if (
    /^(?:under|below|beneath|less than|fewer than|up to|at most|no more than|not more than|as many as|as much as|as high as|just under|well under|sub-|or less|or fewer|or lower|<|≤|range-upper|最高可达|最高可实现|最高达|最高|最高仅|最多|至多|高达|可达|多达|不超过|不高于|不大于|不到|不足|低于|少于|小于|未满|以下|以内|上限|ceiling|cap|maximum|max|capped at)$/.test(
      h,
    )
  )
    return 'upper';
  return undefined;
}

/**
 * Numbers the material only ever states with a qualifier, mapped to how it
 * states them ("nearly 140"). A number also stated plainly somewhere is not
 * included: then the plain figure is supported.
 */
export function hedgedOnlyDetails(texts: readonly string[]): Map<number, { hedge: string; stated: string }> {
  const hedged = new Map<number, { hedge: string; stated: string }>();
  const plain = new Set<number>();
  for (const text of texts) {
    if (!text) continue;
    const taken = new Set<number>();
    for (const m of numberMentions(text)) {
      const span = hedgeSpanAt(text, m.text, taken);
      if (!m.claim) continue;
      // The first wording found is kept: English texts come before Chinese ones.
      if (span?.hedge) {
        if (!hedged.has(m.value)) hedged.set(m.value, { hedge: span.hedge, stated: span.phrase });
      } else plain.add(m.value);
    }
  }
  for (const value of plain) hedged.delete(value);
  return hedged;
}

export function hedgedOnlyNumbers(texts: readonly string[]): Map<number, string> {
  return new Map([...hedgedOnlyDetails(texts)].map(([value, d]) => [value, d.stated]));
}

/** Numbers said without the qualifier the material always gives them, or with one pointing the other way. */
export function droppedQualifiers(
  text: string,
  hedged: ReadonlyMap<number, string>,
): { said: string; stated: string }[] {
  if (hedged.size === 0) return [];
  const clean = text.replace(/<[^<>]*>/g, ' ').replaceAll('|', ' ');
  const taken = new Set<number>();
  return numberMentions(clean).flatMap((m) => {
    const span = hedgeSpanAt(clean, m.text, taken);
    const stated = m.claim ? hedged.get(m.value) : undefined;
    if (!stated) return [];
    if (!span?.hedge) return [{ said: m.text, stated }];
    const saidDirection = boundDirection(span.hedge);
    const head = stated.replace(/[\d.,][\s\S]*$/, '').trim();
    const statedDirection =
      boundDirection(head) ??
      boundDirection(
        /(最高可达|最高可实现|最低可达|超过|低于|少于|高于|大于|多于|至少|最多|高达|可达|突破)/.exec(head)?.[1] ?? '',
      ) ??
      boundDirection(
        /(以上|以下|以内|上限|下限|左右|上下|开外|出头|多|余|起|or more|or less|or fewer|or higher|or lower|plus|\+|threshold|limit|cap|ceiling|floor|maximum|minimum)$/i.exec(
          stated.trim(),
        )?.[1] ?? '',
      );
    return saidDirection && statedDirection && saidDirection !== statedDirection ? [{ said: span.phrase, stated }] : [];
  });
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

/** The first word (or two Chinese characters) of a turn, to catch repeated openers. */
function opener(text: string, language: PodcastLanguage): string {
  const clean = text.replace(/<[^<>]*>|\|[^|]*\|/g, ' ').trim();
  if (language === 'en') return /^[A-Za-z']+/.exec(clean)?.[0].toLowerCase() ?? '';
  return /^\p{Script=Han}{2}/u.exec(clean)?.[0] ?? '';
}

/** Openers so ordinary that only heavy repetition is a problem. */
const PLAIN_OPENERS = new Set(['the', 'a', 'and', 'it', 'i', 'this', '我们', '这个', '一个']);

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
  const hedged = hedgedOnlyNumbers(materialTexts(context.material));
  const label = (i: number, turn: ScriptTurn) => `Turn ${i + 1} (${turn.speaker}, ${turn.kind})`;

  // ---- Structure ------------------------------------------------------------
  const kinds = script.segments.map((s) => s.kind);
  if (kinds[0] !== 'open' || kinds.filter((k) => k === 'open').length !== 1) {
    problems.push('The show must start with exactly one "open" segment.');
  }
  if (kinds.at(-1) !== 'close' || kinds.filter((k) => k === 'close').length !== 1) {
    problems.push('The show must end with exactly one "close" segment.');
  }
  const deepSegments = script.segments.filter((s) => s.kind === 'story');
  for (const segment of deepSegments) {
    if (segment.storyId === undefined || !eligible.has(segment.storyId)) {
      problems.push(`Story segment "${segment.title}" needs the storyId of one of today's usable stories.`);
    }
  }
  const ids = deepSegments.map((s) => s.storyId);
  if (new Set(ids).size !== ids.length) problems.push('Two story segments are about the same story.');
  for (const id of context.plannedDeep ?? []) {
    if (!ids.includes(id)) problems.push(`The plan gives story ${id} its own segment, but there is none.`);
  }
  const closing = script.segments.find((s) => s.kind === 'close');
  if (closing && !closing.turns.some((t) => t.kind === 'reflect')) {
    problems.push('The "close" segment needs a "reflect" turn: the one-breath recap and the closing thought.');
  }
  if (flat.at(-1)?.turn.kind !== 'signoff') problems.push('The last turn must be the sign-off.');

  const wordTurns = flat.filter(({ segment, turn }) => segment.kind === 'word' || turn.kind === 'word');
  if (material.words.length === 0 && wordTurns.length > 0) {
    problems.push('No vocabulary card passed the check today: remove the word of the day entirely.');
  } else if (wordTurns.length > 0) {
    const said = wordTurns.map(({ turn }) => turn.text).join(' ');
    if (!material.words.some((w) => saysTerm(said, w.term))) {
      problems.push(`The word of the day must be one of: ${material.words.map((w) => w.term).join(', ')}.`);
    }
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

    for (const lost of droppedQualifiers(turn.text, hedged)) {
      problems.push(
        `${at}: "${lost.said}" drops the qualifier; today's stories say "${lost.stated}". Keep it ("nearly", "about", "over"...), as stated.`,
      );
    }

    const plain = turn.text.replace(/<[^<>]*>/g, ' ').replaceAll('|', ' ');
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
  if (language === 'en') {
    const formal = flat.flatMap(({ turn }) => turn.text.replaceAll('\u2019', "'").match(UNCONTRACTED) ?? []);
    if (formal.length > MAX_UNCONTRACTED) {
      problems.push(
        `${formal.length} uncontracted phrases ("${[...new Set(formal.map((f) => f.toLowerCase()))].slice(0, 4).join('", "')}") sound read aloud; contract them (it's, that's, I'm, don't).`,
      );
    }
  }
  const openers = new Map<string, number>();
  for (const { turn } of flat) {
    if (turn.kind === 'greeting' || turn.kind === 'signoff') continue;
    const first = opener(turn.text, language);
    if (first) openers.set(first, (openers.get(first) ?? 0) + 1);
  }
  const limit = Math.max(3, Math.ceil(flat.length * 0.13));
  for (const [first, count] of openers) {
    if (count > (PLAIN_OPENERS.has(first) ? limit * 2 : limit)) {
      problems.push(`${count} turns open with "${first}" (limit ${limit}); vary how turns begin.`);
    }
  }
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
