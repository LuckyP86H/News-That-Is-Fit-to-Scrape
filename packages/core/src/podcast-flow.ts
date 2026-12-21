// How an episode hangs together, checked in code: which links between stories
// the reporting supports, and the free guards on flow and voice (links the
// plan did not keep, announcements before every item, reused transitions,
// language mixing, invented host identities, copied show-bible examples, a
// sign-off that ignores the calendar, too many laughs, visual references).
// Links are checked by lookup, never by reading names out of text. Pure. Every finding names its turn, so the surgical repair can take it, and
// double-quotes only a clause of at least two words: `repeatedRejections` bans
// any double-quoted text of the feedback from later drafts, so a quoted name or
// common word would ban it everywhere (2026-12-20 audit).
import type { EpisodeScript, PodcastLanguage, ScriptSegment, ScriptTurn } from './episode.ts';
import type { EpisodeMaterial, EpisodeStory } from './podcast-material.ts';
import type { CitedSentence, EpisodePlan, PlanConnection } from './podcast-plan.ts';
import { sentences } from './sentences.ts';

// ---- Connections in the plan ------------------------------------------------

/** The most connections one episode is built around; more reads as a forced theme. */
export const MAX_CONNECTIONS = 2;

/** Everything a story's material says, in both languages. */
export function storyTexts(story: EpisodeStory): string[] {
  return [
    story.headlineEn,
    story.summaryEn,
    story.whyEn,
    story.headlineZh,
    story.summaryZh,
    story.whyZh,
    ...story.sources.flatMap((s) => [s.title, s.excerpt]),
  ];
}

/**
 * A text cut into its sentences, trimmed: the splitter the site's teasers use, which
 * keeps "Mr. Lin" and "the U.S. unit" whole (Intl.Segmenter cut them into two
 * citations; recurring error 18).
 */
export const sentencesOf = (text: string): string[] => sentences(text);

/** One numbered sentence of a story's material, and the part of the material it comes from. */
export interface MaterialSentence {
  n: number;
  part: 'summaryEn' | 'summaryZh' | 'whyEn' | 'whyZh' | `source${number}`;
  text: string;
}

/**
 * The sentences a link may cite, numbered from 1 in the order the producer reads
 * them: the summary and why-it-matters in both languages, then each source's
 * article text. Headlines and titles are labels, not reporting. A link cites
 * these by number, so evidence is always a whole sentence of the story's own
 * material, whatever language or names it is written in; there is nothing to
 * match and nothing to judge about a free-text quote (2026-12-21).
 */
export function materialSentences(story: EpisodeStory): MaterialSentence[] {
  const parts: [MaterialSentence['part'], string][] = [
    ['summaryEn', story.summaryEn],
    ['summaryZh', story.summaryZh],
    ['whyEn', story.whyEn],
    ['whyZh', story.whyZh],
    ...story.sources.map((s, i): [MaterialSentence['part'], string] => [`source${i}`, s.excerpt]),
  ];
  const out: MaterialSentence[] = [];
  for (const [part, text] of parts) {
    for (const sentence of sentencesOf(text)) out.push({ n: out.length + 1, part, text: sentence });
  }
  return out;
}

/** A link as the producer proposes it: what code reads of a `ConnectionProposal`. */
export interface ProposedConnection {
  kind: PlanConnection['kind'];
  storyIds: readonly number[];
  label: string;
  evidence: readonly CitedSentence[];
  idea?: string | null;
  close?: boolean | null;
}

/**
 * Keeps the links the material can carry: a label, two or more distinct stories
 * that are all in the plan, and for every story a sentence number that exists in
 * its own material; the sentence text is filled in from the number. Everything
 * here is a lookup: whether the cited sentences really show the link is for the
 * script check, which sees them quoted next to every link the script draws. At
 * most MAX_CONNECTIONS are kept; `closeOn` is the kept link the show closes on,
 * if one asked to be. The reasons for every drop are returned for the log.
 */
export function checkConnections(
  proposals: readonly ProposedConnection[],
  material: EpisodeMaterial,
  planned: ReadonlySet<number>,
): { kept: PlanConnection[]; dropped: string[]; closeOn?: PlanConnection } {
  const sentences = new Map(material.stories.map((s) => [s.storyId, materialSentences(s)] as const));
  const kept: PlanConnection[] = [];
  const dropped: string[] = [];
  let closeOn: PlanConnection | undefined;
  for (const proposal of proposals) {
    const name = `connection "${proposal.label}" (${proposal.storyIds.join(', ')})`;
    const ids = [...new Set(proposal.storyIds)];
    if (proposal.label.trim() === '') {
      dropped.push(`${name}: no label`);
      continue;
    }
    if (ids.length < 2) {
      dropped.push(`${name}: fewer than two stories`);
      continue;
    }
    const outside = ids.filter((id) => !planned.has(id));
    if (outside.length > 0) {
      dropped.push(`${name}: story ${outside.join(', ')} is not in the plan`);
      continue;
    }
    // One cited sentence per listed story: the first number that exists in that
    // story's own material. Citations of other stories, or extra ones, go no further.
    const evidence = ids.map((id) => {
      for (const cite of proposal.evidence) {
        if (cite.storyId !== id) continue;
        const found = sentences.get(id)?.find((s) => s.n === cite.sentence);
        if (found) return { storyId: id, sentence: found.n, quote: found.text };
      }
      return undefined;
    });
    const uncited = ids.filter((_, i) => !evidence[i]);
    if (uncited.length > 0) {
      dropped.push(`${name}: no sentence of the material of story ${uncited.join(', ')} is cited`);
      continue;
    }
    if (kept.some((k) => k.storyIds.length === ids.length && k.storyIds.every((id) => ids.includes(id)))) {
      dropped.push(`${name}: same stories as a connection already kept`);
      continue;
    }
    if (kept.length >= MAX_CONNECTIONS) {
      dropped.push(`${name}: more than ${MAX_CONNECTIONS} connections`);
      continue;
    }
    const idea = proposal.idea?.trim();
    const connection: PlanConnection = {
      kind: proposal.kind,
      label: proposal.label.trim().slice(0, 120),
      storyIds: ids,
      evidence: evidence.filter((e) => e !== undefined),
      ...(idea ? { idea: idea.slice(0, 400) } : {}),
    };
    kept.push(connection);
    if (proposal.close && !closeOn) closeOn = connection;
  }
  return { kept, dropped, ...(closeOn ? { closeOn } : {}) };
}

/**
 * The running order with each kept connection's stories next to each other:
 * when a connected story comes up, its partners in the same list follow it.
 * Everything else keeps the plan's order.
 */
export function groupByConnections<T extends { storyId: number }>(
  items: readonly T[],
  connections: readonly Pick<PlanConnection, 'storyIds'>[],
): T[] {
  const out: T[] = [];
  const placed = new Set<number>();
  const place = (item: T) => {
    if (placed.has(item.storyId)) return;
    placed.add(item.storyId);
    out.push(item);
    for (const connection of connections) {
      if (!connection.storyIds.includes(item.storyId)) continue;
      for (const partner of items) {
        if (connection.storyIds.includes(partner.storyId)) place(partner);
      }
    }
  };
  for (const item of items) place(item);
  return out;
}

// ---- Story IDs in the plan's prose ------------------------------------------

/** "story 103", "stories 103 and 104", "第 103 条", "第 103、104 条": the forms the prompts themselves use. */
const STORY_ID_REF =
  /\bstor(?:y|ies)\s+#?(\d+(?:\s*(?:,|and|&)\s*#?\d+)*)|第\s*(\d+(?:\s*[、,，和与及]\s*\d+)*)\s*条/gi;

/**
 * The plan with every sentence of its prose that names, by ID, stories no kept
 * connection links, removed. The plan is written before links are proposed, so
 * a dropped link has no prose in it; IDs are the one way prose can refer to a
 * story without anyone having to guess which story a name belongs to. Links
 * written in words are the script check's to judge. Returns the plan and one
 * note per removed sentence.
 */
export function scrubUnkeptLinks(
  plan: EpisodePlan,
  kept: readonly Pick<PlanConnection, 'storyIds'>[],
): { plan: EpisodePlan; scrubbed: string[] } {
  const planned = new Set([...plan.deep, ...plan.brief].map((item) => item.storyId));
  const refs = (sentence: string, owner?: number): Set<number> => {
    const found = new Set<number>(owner !== undefined ? [owner] : []);
    for (const m of sentence.matchAll(STORY_ID_REF)) {
      for (const digits of (m[1] ?? m[2] ?? '').match(/\d+/g) ?? []) {
        if (planned.has(Number(digits))) found.add(Number(digits));
      }
    }
    return found;
  };
  const allowed = (ids: Set<number>) =>
    ids.size < 2 || kept.some((c) => [...ids].every((id) => c.storyIds.includes(id)));
  const scrubbed: string[] = [];
  const clean = (text: string, where: string, owner?: number): string => {
    const sentences = sentencesOf(text);
    const keep = sentences.filter((sentence) => {
      const ids = refs(sentence, owner);
      if (allowed(ids)) return true;
      scrubbed.push(`${where}: removed a sentence naming stories ${[...ids].sort((a, b) => a - b).join(', ')}`);
      return false;
    });
    return keep.length === sentences.length ? text : keep.join(' ').trim();
  };

  return {
    plan: {
      ...plan,
      coldOpen: clean(plan.coldOpen, 'cold open'),
      callbacks: clean(plan.callbacks, 'callbacks'),
      deep: plan.deep.map((d) => ({
        ...d,
        why: clean(d.why, `story ${d.storyId} why`, d.storyId),
        tension: clean(d.tension, `story ${d.storyId} tension`, d.storyId),
        explain: clean(d.explain, `story ${d.storyId} explain`, d.storyId),
        disagreement: clean(d.disagreement, `story ${d.storyId} disagreement`, d.storyId),
        listenerQuestions: d.listenerQuestions
          .map((q) => clean(q, `story ${d.storyId} question`, d.storyId))
          .filter((q) => q.length > 0),
      })),
      brief: plan.brief.map((b) => ({ ...b, point: clean(b.point, `story ${b.storyId} point`, b.storyId) })),
      closing: {
        ...plan.closing,
        recap: clean(plan.closing.recap, 'closing recap'),
        idea: clean(plan.closing.idea, 'closing idea'),
      },
    },
    scrubbed,
  };
}

// ---- Guards on flow and voice -----------------------------------------------

export interface FlowContext {
  language: PodcastLanguage;
  hosts: readonly string[];
  material: EpisodeMaterial;
  /** Connections the plan kept; links outside them are flagged. */
  connections?: readonly Pick<PlanConnection, 'storyIds'>[];
  /** The show bible's example lines (`> ` lines), which a script must never copy. */
  bibleExamples?: readonly string[];
  /** Outlet names as the show says them. */
  outlets?: readonly string[];
}

interface Turn {
  segment: ScriptSegment;
  turn: ScriptTurn;
  at: string;
  /** The story the turn is about, if any. */
  storyId?: number;
}

const plainText = (text: string) =>
  text
    .replace(/<[^<>]*>/g, ' ')
    .replace(/\|[^|]*\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Leading interjections that do not change what a turn opens with. */
const LEAD_EN = /^(?:(?:okay|ok|so|and|well|oh|right|alright|all right|now)\b[,.!—-]*\s*)+/i;
const LEAD_ZH = /^(?:(?:好的|好|行|那|嗯|对|哦|OK)[，,。！!\s]*)+/;

// ---- Links between stories --------------------------------------------------

/** A claim about the whole day or week: it needs a connection covering every story. */
const ALL_STORIES_EN =
  /\b(?:all|each|every)(?: (?:two|three|four|five))?(?: of)? (?:these|today's|this week's|the|our|those) (?:\w+ )?(?:stories|ones|items)\b|\ball (?:(?:two|three|four|five) )?stories\b|\b(?:today's|this week's) theme\b|\bthe theme (?:today|this week)\b|\bone theme\b|\ball (?:about|pointing at|pointing to) the same\b/i;
const LINK_EN =
  /\b(?:the|a) common thread\b(?!\s*(?:pool|count|model|safety))|\b(?:have|has|share|shares) (?:one thing|something|a lot|that) in common\b|\bboth (?:of )?(?:these |those |the )?stories\b|\bties? (?:it all|these|them|today|this week|everything) together\b|\bties? (?:in|back) to (?:the|that|our) (?:last|previous|first|earlier) (?:one|story)\b|\b(?:same|similar) (?:story|pattern|theme|idea|move|thing) as (?:the|that|our) (?:last|previous|first|earlier) (?:one|story)\b|\b(?:running theme|through-?line)\b/i;
const ALL_STORIES_ZH =
  /(?:今天|这周|本周)(?:的)?(?:这)?几条(?:消息)?(?:其实)?都|这几条(?:消息)?(?:其实)?都|(?:三|四|五|几)条(?:消息)?(?:其实)?都|(?:今天|这周|本周)的主题|一个主题/;
const LINK_ZH =
  /共同点|一条线|串(?:起来|在一起)|都指向同一|都绕不开|跟(?:刚才|上一条)(?:那条|那个)?(?:其实)?(?:是)?(?:一回事|一个道理|一样|差不多|异曲同工)|和上一条(?:一样|类似|差不多)/;
/** A bridge at the start of an item; inside a story it is ordinary talk. */
const BRIDGE_EN = /^speaking of\b/i;
const BRIDGE_ZH = /^(?:说到这个|说起(?:这个|刚才))/;

// ---- Item starts and announcements -----------------------------------------

const ANNOUNCE_EN =
  /^(?:next(?: up| one| story)?|up next|moving on|switching gears|on to|another one|one more|last one|finally|(?:a )?quick one|first up|(?:our|the) (?:next|first|last) (?:story|one|item)|let's (?:talk about|turn to|move on to|move to|look at|switch to)|different corner|now for|story (?:number )?(?:one|two|three|four|\d+))\b/i;
const ANNOUNCE_ZH =
  /^(?:下一条|接下来|再来看|再看一条|换个话题|换个方向|最后一条|最后再|还有一条|再说一条|第[一二三四五六七八九十\d]条|先说|来看看|我们来看|走之前|再快速)/;

/** Announcements one episode may use before its items: a "first up" and a "last one" are fine. */
const MAX_ANNOUNCED_ITEMS = 2;

// ---- Language ---------------------------------------------------------------

/** English words that make a run of Latin words a sentence rather than a name or term. */
const ENGLISH_GRAMMAR = new Set(
  "i me my you your we us our they them he she it it's that's this what is are was were be been have has had do does did don't doesn't can can't will won't would should just really yeah so but".split(
    ' ',
  ),
);

// ---- Identity ---------------------------------------------------------------

const NAME_EN =
  /\b(?:i'm|i am|this is|with me(?: as always)?(?: is)?|joined by|alongside|thanks|thank you|see you(?: next \w+| tomorrow| soon| then)?|bye|cheers|take care)[,!]?\s+([A-Z][a-z]+)\b/gi;
const NAME_ZH =
  /(?:我是|我叫|旁边是|身边是|和我一起的(?:还)?是|谢谢|拜拜)\s*(\p{Script=Han}{2,3}?)(?=[，。！、,.!\s]|和|跟|$)/gu;
const NOT_NAMES_EN = new Set(
  'Today Tomorrow Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April May June July August September October November December Everyone Everybody All Folks There Here Again Next Soon Back Then For You The This That'.split(
    ' ',
  ),
);
const NOT_NAMES_ZH = new Set([
  '大家',
  '收听',
  '你们',
  '各位',
  '觉得',
  '认为',
  '真的',
  '今天',
  '明天',
  '这么',
  '那么',
  '这周',
  '本周',
]);

// ---- Sign-off and visual references ----------------------------------------

const TOMORROW = { en: /\btomorrow\b/i, zh: /明天|明儿/ };
// "Monday" only as a promise ("see you Monday"): "that was Monday" on a Monday is fine.
const NEXT_WEEK = {
  en: /\b(?:next week|weekend)\b|\b(?:see you|until|till|back|catch you)(?: on)? monday\b/i,
  zh: /下周|下礼拜|周末|(?:周一|礼拜一|星期一)(?:见|再见|再聊)/,
};

const VISUAL: Record<PodcastLanguage, RegExp> = {
  en: /\bas you can see\b|\b(?:see|look at|check out) (?:the|this|that|our) (?:chart|graph|table|diagram|image|picture|screenshot|slide)s?\b|\b(?:links?|details) (?:is |are )?(?:in|below) (?:the )?(?:description|show notes|episode notes)\b|\bin the show notes\b|\bclick (?:here|on|the link|below|through)\b|\bon (?:your|the) screen\b|\bon screen now\b/i,
  zh: /如图|看图|看(?:一下)?(?:这张)?图(?:表)?|链接(?:在|放在)(?:节目)?简介|简介里(?:有|的)链接|点击(?:链接|这里|下方|简介)|(?:屏幕|画面)上(?:可以)?看到/,
};

/** Laughs a show may carry, from each bible: "a couple" in English, "两三次" in Mandarin. */
const MAX_LAUGHS: Record<PodcastLanguage, number> = { en: 2, zh: 3 };

// ---- Show-bible examples ----------------------------------------------------

/** The bible's example lines: blockquotes, speaker labels and quote marks removed. */
export function bibleExampleLines(bible: string): string[] {
  return bible
    .split('\n')
    .filter((line) => line.startsWith('> '))
    .map((line) =>
      line
        .slice(2)
        .replace(/^\*\*[^*]+\*\*\s*/, '')
        .replace(/^["“]|["”]$/g, '')
        .trim(),
    )
    .filter(Boolean);
}

const FUNCTION_WORDS = new Set(
  "a an the and or but so to of in on at for with it it's is are was be that that's this i i'm you we they he she my your our there here what if just".split(
    ' ',
  ),
);

const englishWords = (text: string) =>
  plainText(text)
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9' ]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

/** Stretches of an example a script would only have by copying it. */
function exampleShingles(line: string, language: PodcastLanguage): string[] {
  if (language === 'zh') {
    const han = plainText(line).replace(/[^\p{Script=Han}]/gu, '');
    return Array.from({ length: Math.max(han.length - 7, 0) }, (_, i) => han.slice(i, i + 8));
  }
  const words = englishWords(line);
  const out: string[] = [];
  for (let i = 0; i + 5 <= words.length; i++) {
    const gram = words.slice(i, i + 5);
    if (gram.filter((w) => !FUNCTION_WORDS.has(w)).length >= 2) out.push(gram.join(' '));
  }
  return out;
}

// ---- The guards -------------------------------------------------------------

/** The flow and voice findings for a script. */
export function flowProblems(script: EpisodeScript, context: FlowContext): string[] {
  const { language, hosts, material } = context;
  const problems: string[] = [];
  const flat: Turn[] = [];
  for (const segment of script.segments) {
    for (const turn of segment.turns) {
      flat.push({
        segment,
        turn,
        at: `Turn ${flat.length + 1} (${turn.speaker}, ${turn.kind})`,
        storyId: turn.storyId ?? segment.storyId,
      });
    }
  }
  const outletNames = [
    ...new Set([...(context.outlets ?? []), ...material.stories.flatMap((s) => s.sources.map((src) => src.name))]),
  ].filter((n) => n.trim().length > 0);
  const outletPattern = outletNames.length > 0 ? outletNames.map(escapeRegex).join('|') : '(?!)';
  const lead = language === 'en' ? LEAD_EN : LEAD_ZH;
  const stripLead = (text: string) => plainText(text).replace(lead, '').trim();

  // Item starts: the first non-transition turn of each story segment and of
  // each new story in the brief segment, with a transition right before it.
  const items: { first: number; transition?: number; storyId?: number }[] = [];
  flat.forEach((t, i) => {
    if (t.turn.kind === 'transition') return;
    const prev = flat[i - 1];
    const isStart =
      (t.segment.kind === 'story' &&
        (prev?.segment !== t.segment || prev.turn.kind === 'transition') &&
        !items.some((item) => item.storyId === t.storyId && t.storyId !== undefined)) ||
      (t.segment.kind === 'brief' &&
        t.turn.storyId !== undefined &&
        !flat.slice(0, i).some((p) => p.segment === t.segment && p.turn.storyId === t.turn.storyId));
    if (!isStart) return;
    items.push({
      first: i,
      ...(prev?.turn.kind === 'transition' ? { transition: i - 1 } : {}),
      ...(t.storyId !== undefined ? { storyId: t.storyId } : {}),
    });
  });

  // ---- Links the plan did not keep ----
  const discussed = [
    ...new Set(
      flat
        .filter((t) => t.segment.kind === 'story' || t.segment.kind === 'brief')
        .flatMap((t) => (t.storyId !== undefined ? [t.storyId] : [])),
    ),
  ];
  // Only a kept connection licenses linking talk: two stories that name the
  // same company are not thereby connected (the checked quotes decide).
  const groups: number[][] = (context.connections ?? []).map((c) => [...c.storyIds]);
  const linked = new Set(groups.flat());
  const firstAt = new Map<number, number>();
  flat.forEach((t, i) => {
    if (t.storyId !== undefined && !firstAt.has(t.storyId)) firstAt.set(t.storyId, i);
  });
  /** A story's link is licensed only toward a partner the listener has already heard. */
  const licensed = (storyId: number, at: number) =>
    groups.some(
      (g) => g.includes(storyId) && g.some((other) => other !== storyId && (firstAt.get(other) ?? Infinity) < at),
    );
  const coversAll = discussed.length > 0 && groups.some((g) => discussed.every((id) => g.includes(id)));
  const allStories = language === 'en' ? ALL_STORIES_EN : ALL_STORIES_ZH;
  const link = language === 'en' ? LINK_EN : LINK_ZH;
  const bridge = language === 'en' ? BRIDGE_EN : BRIDGE_ZH;
  const itemOf = new Map<number, number | undefined>();
  for (const item of items) {
    itemOf.set(item.first, item.storyId);
    if (item.transition !== undefined) itemOf.set(item.transition, item.storyId);
  }
  const unkept =
    'but the plan keeps no connection for it; let each story stand on its own, or link only stories the plan connects.';
  const linkFinding = (
    text: string,
    storyId: number | undefined,
    startsItem: boolean,
    at = Infinity,
  ): string | undefined => {
    const clean = plainText(text);
    const all = allStories.exec(clean);
    if (all && !coversAll) return `"${all[0]}" claims every story is connected, ${unkept}`;
    const hit = link.exec(clean) ?? (startsItem ? bridge.exec(stripLead(text)) : null);
    if (!hit) return undefined;
    const covered = storyId !== undefined ? licensed(storyId, at) : linked.size > 0;
    if (covered) return undefined;
    return storyId !== undefined && linked.has(storyId)
      ? `"${hit[0]}" links back before the connected story has come up; make the link once both stories have been heard.`
      : `"${hit[0]}" links stories, ${unkept}`;
  };
  flat.forEach((t, i) => {
    const startsItem = itemOf.has(i) || t.turn.kind === 'transition';
    const storyId = itemOf.has(i) ? itemOf.get(i) : t.storyId;
    const finding = linkFinding(t.turn.text, storyId, startsItem, i);
    if (finding) problems.push(`${t.at}: ${finding}`);
  });
  for (const [field, text] of [
    ['The title', script.title],
    ['The description', script.description],
  ] as const) {
    const finding = linkFinding(text, undefined, false);
    if (finding) problems.push(`${field}: ${finding}`);
  }

  // ---- Announcements before items ----
  const announcePattern =
    language === 'en'
      ? new RegExp(
          `${ANNOUNCE_EN.source}|^(?:from|over at|according to|via) (?:${outletPattern})\\b|^(?:${outletPattern}) (?:has|reports|says|is reporting|wrote|published|ran)\\b`,
          'i',
        )
      : new RegExp(`${ANNOUNCE_ZH.source}|^(?:据)?(?:${outletPattern})(?:这条|那条|报道|说|消息|发了|有一条|的消息)`);
  const announcing = items.filter((item) =>
    [item.transition, item.first].some(
      (i) => i !== undefined && announcePattern.test(stripLead(flat[i]?.turn.text ?? '')),
    ),
  );
  if (items.length >= 2) {
    const allowed = Math.min(MAX_ANNOUNCED_ITEMS, items.length - 1);
    announcing.slice(allowed).forEach((item, k) => {
      const i = [item.transition, item.first].find(
        (n) => n !== undefined && announcePattern.test(stripLead(flat[n]?.turn.text ?? '')),
      ) as number;
      problems.push(
        `${flat[i]?.at}: item ${allowed + k + 1} of ${items.length} to open with an announcement; start on the story's own first fact or question, and name the outlet later in the turn.`,
      );
    });
  }

  // ---- Transitions said the same way twice ----
  const hostPattern = hosts.length > 0 ? new RegExp(hosts.map(escapeRegex).join('|'), 'g') : undefined;
  const head = (text: string): string => {
    let clean = plainText(text);
    if (outletNames.length > 0) clean = clean.replace(new RegExp(outletPattern, 'gi'), ' outlet ');
    if (hostPattern) clean = clean.replace(hostPattern, ' host ');
    clean = clean.replace(/\d+/g, '#');
    if (language === 'zh') {
      const han = clean.replace(/[^\p{Script=Han}#]/gu, '');
      return han.length >= 2 ? han.slice(0, 6) : '';
    }
    const words = englishWords(clean);
    return words.length >= 2 ? words.slice(0, 4).join(' ') : '';
  };
  const seen = new Map<string, number>();
  const compared = new Set<number>([
    ...flat.flatMap((t, i) => (t.turn.kind === 'transition' ? [i] : [])),
    ...items.map((item) => item.first),
  ]);
  for (const i of [...compared].sort((a, b) => a - b)) {
    const key = head(flat[i]?.turn.text ?? '');
    if (!key) continue;
    const earlier = seen.get(key);
    if (earlier === undefined) seen.set(key, i);
    else problems.push(`${flat[i]?.at}: starts the same way as turn ${earlier + 1}; say this transition differently.`);
  }

  // ---- One language ----
  const corpus = [
    ...material.stories.flatMap((s) => [s.headlineZh, s.summaryZh, s.whyZh, ...s.sources.map((src) => src.name)]),
    ...material.words.map((w) => w.term),
    ...outletNames,
  ]
    .join('\n')
    .toLowerCase();
  const anyMaterial = material.stories.flatMap(storyTexts).join('\n').toLowerCase();
  const allowedRun = (run: string): boolean => {
    const lower = run.toLowerCase();
    if (corpus.includes(lower)) return true;
    const words = run.split(/\s+/);
    return words.every((w) => /^[A-Z0-9]/.test(w)) && anyMaterial.includes(lower);
  };
  if (language === 'en') {
    for (const t of flat) {
      if (/\p{Script=Han}/u.test(plainText(t.turn.text))) {
        problems.push(
          `${t.at}: Chinese characters in the English show; use the English name the English headline or summary gives.`,
        );
      }
    }
    for (const [field, text] of [
      ['The title', script.title],
      ['The description', script.description],
      ...script.segments.map((s) => [`The chapter title "${s.title}"`, s.title] as const),
    ] as const) {
      if (/\p{Script=Han}/u.test(text))
        problems.push(`${field}: Chinese characters in the English show; write it in English.`);
    }
  } else {
    for (const t of flat) {
      const clean = plainText(t.turn.text);
      const latinWords = clean.match(/[A-Za-z][A-Za-z'’]*/g) ?? [];
      if (!/\p{Script=Han}/u.test(clean) && latinWords.length >= 2) {
        problems.push(`${t.at}: 这句整句是英文；中文节目要用中文说，只有名字和术语保留英文。`);
        continue;
      }
      for (const match of clean.matchAll(/[A-Za-z][A-Za-z0-9'’.+-]*(?: +[A-Za-z0-9][A-Za-z0-9'’.+-]*)*/g)) {
        const run = match[0].replace(/[.]+$/, '');
        const words = run.split(/ +/);
        const grammar = words.some((w) => ENGLISH_GRAMMAR.has(w.toLowerCase().replace(/’/g, "'")));
        if (((words.length >= 3 && grammar) || words.length >= 6) && !allowedRun(run)) {
          problems.push(`${t.at}: "${run}" 是一句英文；用中文说出来，只有名字和术语保留英文。`);
        }
      }
      for (const back of t.turn.text.match(/\|([^|]*)\|/g) ?? []) {
        const inner = back.slice(1, -1).trim();
        if (/[A-Za-z]/.test(inner) && !/^ok$/i.test(inner)) {
          problems.push(`${t.at}: 应和是英文的；用嗯、对、哦这样的中文应和。`);
        }
      }
    }
    if (!/\p{Script=Han}/u.test(script.description)) problems.push('The description: 简介要用中文写。');
    for (const [field, text] of [
      ['The title', script.title],
      ...script.segments.map((s) => [`The chapter title "${s.title}"`, s.title] as const),
    ] as const) {
      const latin = text.match(/[A-Za-z][A-Za-z0-9'’]*/g) ?? [];
      if (!/\p{Script=Han}/u.test(text) && latin.length >= 2 && !corpus.includes(text.toLowerCase().trim())) {
        problems.push(`${field}: 标题要用中文写，只有名字和术语保留英文。`);
      }
    }
  }

  // ---- Only the two hosts, with no life outside the show ----
  const materialText = material.stories.flatMap(storyTexts).join('\n');
  for (const t of flat) {
    if (t.turn.kind !== 'greeting' && t.turn.kind !== 'signoff') continue;
    const clean = plainText(t.turn.text);
    const pattern = language === 'en' ? NAME_EN : NAME_ZH;
    for (const match of clean.matchAll(pattern)) {
      const name = match[1] ?? '';
      const known = language === 'en' ? NOT_NAMES_EN.has(name) || !/^[A-Z]/.test(name) : NOT_NAMES_ZH.has(name);
      if (hosts.includes(name) || known || materialText.includes(name)) continue;
      problems.push(
        `${t.at}: "${match[0]}" names someone who is not a host; the only people on the show are ${hosts.join(' and ')}.`,
      );
    }
  }

  // ---- Copied show-bible examples ----
  const shingles = new Set((context.bibleExamples ?? []).flatMap((line) => exampleShingles(line, language)));
  if (shingles.size > 0) {
    for (const t of flat) {
      const said =
        language === 'zh'
          ? plainText(t.turn.text).replace(/[^\p{Script=Han}]/gu, '')
          : ` ${englishWords(t.turn.text).join(' ')} `;
      const copied = [...shingles].find((s) => (language === 'zh' ? said.includes(s) : said.includes(` ${s} `)));
      if (copied) problems.push(`${t.at}: "${copied}" is copied from a show-bible example; say it in your own words.`);
    }
  }

  // ---- A sign-off that fits the calendar ----
  const weekly = material.fromDate !== undefined;
  const weekday = new Date(`${material.date}T12:00:00Z`).getUTCDay();
  for (const t of flat) {
    if (t.turn.kind !== 'signoff') continue;
    const clean = plainText(t.turn.text);
    if ((weekly || weekday === 5) && TOMORROW[language].test(clean)) {
      problems.push(
        weekly
          ? `${t.at}: the weekly show has no episode tomorrow; say goodbye for the week without promising a day.`
          : `${t.at}: it's Friday, so there is no show tomorrow; fit the goodbye to the day (a good weekend) without naming the next show.`,
      );
    } else if (!weekly && weekday >= 1 && weekday <= 4 && NEXT_WEEK[language].test(clean)) {
      problems.push(
        `${t.at}: it's a weekday, not the end of the week; say goodbye for today without naming the next show.`,
      );
    }
  }

  // A weekly goodbye says the show is back next week (owner, 2026-12-21: set
  // expectations for the next weekly edition, without promising a time).
  if (weekly) {
    const signoffs = flat.filter((t) => t.turn.kind === 'signoff');
    const last = signoffs.at(-1);
    if (last && !signoffs.some((t) => NEXT_WEEK[language].test(plainText(t.turn.text)))) {
      problems.push(`${last.at}: say you'll be back next week, without naming a day or a time.`);
    }
  }

  // ---- Laughs ----
  let laughs = 0;
  for (const t of flat) {
    const count = t.turn.text.match(/<(?:laugh|chuckle)>/g)?.length ?? 0;
    laughs += count;
    if (count > 0 && laughs > MAX_LAUGHS[language]) {
      problems.push(
        `${t.at}: laugh tag number ${laughs}; the show allows ${MAX_LAUGHS[language]}. Drop it, or keep laughs only after something actually funny.`,
      );
    }
  }

  // ---- Nothing to look at ----
  for (const t of flat) {
    const hit = VISUAL[language].exec(plainText(t.turn.text));
    if (hit) {
      problems.push(
        `${t.at}: "${hit[0]}" points at something to look at; the listener only hears the show, so say it in words.`,
      );
    }
  }
  return problems;
}
