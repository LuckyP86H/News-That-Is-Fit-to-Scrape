// The four prompts of an episode: the producer's plan, the dialogue, the
// surgical repair, and the strict check. Each opens with a fixed role marker
// that test mocks dispatch on.
import {
  type EpisodeMaterial,
  type EpisodePlan,
  type EpisodeScript,
  type EpisodeStory,
  type EpisodeWord,
  materialSentences,
  numberContextLines,
  type PodcastLanguage,
  type ProducerPlan,
  type QuestionPair,
  runningOrder,
  type ScriptRepairTarget,
  type ShowShape,
  storyDepth,
  UNITS_PER_MINUTE,
} from '@newsroom/core';
import type { LanguageConfig } from './config.ts';

/** Bump when a prompt here changes: scripts are keyed on it and the show bible's version. */
export const PODCAST_PROMPT_VERSION = 'p9';

export const PRODUCER_MARKER = 'podcast producer';
export const LINKS_MARKER = 'podcast link finder';
export const WRITER_MARKER = 'podcast scriptwriter';
export const REPAIR_MARKER = 'podcast script editor';
export const CHECKER_MARKER = 'podcast script checker';
export const ANSWERS_MARKER = 'podcast question checker';

export interface ShowContext {
  language: PodcastLanguage;
  show: LanguageConfig;
  bible: string;
  material: EpisodeMaterial;
  shape: ShowShape;
}

const WEEKDAYS: Record<PodcastLanguage, string[]> = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  zh: ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'],
};
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function spokenDate(date: string, language: PodcastLanguage): string {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  const weekday = WEEKDAYS[language][new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
  return language === 'en' ? `${weekday}, ${MONTHS[month - 1]} ${day}` : `${month} 月 ${day} 号，${weekday}`;
}

/** Outlet names as the English show says them. */
const SPOKEN_OUTLETS: Record<string, string> = { 量子位: 'QbitAI' };

/** Every outlet of the material as the show says it; the guards know an outlet when they hear one. */
export function spokenOutlets(material: EpisodeMaterial, language: PodcastLanguage): string[] {
  const names = material.stories.flatMap((s) => s.sources.map((src) => src.name));
  return [...new Set(language === 'en' ? names.map((n) => SPOKEN_OUTLETS[n] ?? n) : names)];
}

/**
 * One story as the models see it: everything that may be said about it. The
 * checked vocabulary cards of the story come with it as concepts a listener may
 * not know, the only explanations a host may give beyond textbook knowledge.
 * With `cite`, every sentence of the summaries, why-it-matters lines and article
 * text carries its number (`materialSentences`), which a link cites as evidence.
 */
export function storyBlock(
  story: EpisodeStory,
  language: PodcastLanguage,
  withText = true,
  concepts: readonly EpisodeWord[] = [],
  cite = false,
): string {
  const depth = storyDepth(story);
  const spoken = (name: string) => (language === 'en' ? (SPOKEN_OUTLETS[name] ?? name) : name);
  const numbered = cite ? materialSentences(story) : [];
  const text = (part: string, plain: string) =>
    cite
      ? numbered
          .filter((s) => s.part === part)
          .map((s) => `[${s.n}] ${s.text}`)
          .join(' ')
      : plain;
  const lines = [
    `### story ${story.storyId} [${depth === 'full' ? 'enough material to discuss' : 'thin: a short mention at most'}${story.category ? `; ${story.category}` : ''}${story.importance ? `; importance ${story.importance}/5` : ''}]`,
    ...(story.editionDate ? [`edition: ${story.editionDate} (${spokenDate(story.editionDate, language)})`] : []),
    `outlet: ${[...new Set(story.sources.map((s) => spoken(s.name)))].join(', ')}`,
    `headline (en): ${story.headlineEn}`,
    `summary (en): ${text('summaryEn', story.summaryEn)}`,
    `headline (zh): ${story.headlineZh}`,
    `summary (zh): ${text('summaryZh', story.summaryZh)}`,
  ];
  if (story.whyEn) lines.push(`why it matters (en): ${text('whyEn', story.whyEn)}`);
  if (story.whyZh) lines.push(`why it matters (zh): ${text('whyZh', story.whyZh)}`);
  for (const c of concepts) lines.push(`concept a listener may not know: ${c.term}: ${c.definitionEn} / ${c.glossZh}`);
  if (withText) {
    story.sources.forEach((source, i) => {
      lines.push(`original title (${spoken(source.name)}): ${source.title}`);
      if (source.excerpt.trim()) {
        lines.push(`article text (${spoken(source.name)}): ${text(`source${i}`, source.excerpt.trim())}`);
      }
    });
  }
  return lines.join('\n');
}

/** How the prompts name the episode's span: one day, or a week of editions. */
export function span(material: EpisodeMaterial) {
  return material.fromDate
    ? { show: 'weekly', period: 'this week', periods: 'this week’s' }
    : { show: 'daily', period: 'today', periods: 'today’s' };
}

const usable = (material: EpisodeMaterial) => material.stories.filter((s) => storyDepth(s) !== 'none');

const conceptsFor = (material: EpisodeMaterial, storyId: number) => material.words.filter((w) => w.storyId === storyId);

/**
 * The links the writer may draw, as code checked them: each kept connection
 * with the sentence of each story's material it cites, or a plain statement
 * that there are none. Written by code, so a link that was not checked never
 * reaches the script, and every link arrives with the words that carry it.
 */
export function connectionLines(plan: Pick<EpisodePlan, 'connections'>, language: PodcastLanguage): string {
  const kept = plan.connections ?? [];
  if (kept.length === 0) {
    return language === 'en'
      ? "Connections: none in this episode. The stories are separate: don't link them, or give the episode a theme, in the title, description, open, transitions or close."
      : '主线：这一期没有。几条消息各说各的：标题、简介、开场、过渡和结尾都不要把它们串起来，也不要给这一期定主题。';
  }
  const lines = kept.map((c) => {
    const evidence = c.evidence.map((e) => `story ${e.storyId}: "${e.quote}"`).join('; ');
    const idea = c.idea ? ` ${c.idea}` : '';
    return language === 'en'
      ? `- ${c.kind} "${c.label}", stories ${c.storyIds.join(' and ')} (the material says: ${evidence}).${idea} Stay inside that limit; if a listener could take the link too far, one plain remark is enough, once in the show, never a formula like "the comparison stops there".`
      : `- ${c.kind}「${c.label}」，第 ${c.storyIds.join('、')} 条（材料原话：${evidence}）。${idea}说话不要超出这个范围；听众可能误会时，用一句平常话提醒，全期最多一次，不要说"这个对比到此为止"这类套话。`;
  });
  return language === 'en'
    ? [
        "Connections (each cites a sentence of every story's own material, quoted below; claim no more than those sentences show). Link only these stories, only in these ways; let one story lead into the other with a short line of conversation, not an announcement:",
        ...lines,
      ].join('\n')
    : [
        '主线（每条都引了各条消息材料里的一句原话，见下；说的不能超出这几句话）。只能按下面的方式把这些消息连起来，用一句对话自然带过去，不要报幕：',
        ...lines,
      ].join('\n');
}

/**
 * The hosts' two jobs (show bibles, "The hosts"): the first host hosts, the
 * second explains. Published episodes before this split had both hosts read
 * facts and trade opinions, which listeners heard as two separate readings
 * (2026-12-21: about half of every episode's turns were opinions, and either
 * host delivered the news).
 */
export function hostRoles(show: LanguageConfig, language: PodcastLanguage): string {
  const [a, b] = show.hosts;
  return language === 'en'
    ? `Roles: ${a.name} hosts. ${a.name} welcomes the listener, asks the listener's questions, checks an answer by putting it in plainer words, moves from story to story with a line that says why it comes next, and runs the close. ${b.name} explains: ${b.name} brings most of the facts, one at a time, answers the questions, and explains the one idea a story turns on. In the quick round either can bring an item.`
    : `分工：${a.name}主持。开场欢迎听众、替听众提问、用大白话复述核对、在消息之间用一句话说明为什么接着聊它，并主持结尾。${b.name}讲解：大部分事实由${b.name}一次一个地讲，回答问题，解释一条消息绕不开的那个概念。快讯里谁都可以带一条。`;
}

/**
 * The running order as the writer must follow it, with what each segment's
 * transition may say. Code decides how segments follow each other
 * (`runningOrder`), so a bridge between two stories is licensed by the plan.
 */
export function runningOrderLines(
  plan: Pick<EpisodePlan, 'deep' | 'brief' | 'connections'>,
  language: PodcastLanguage,
): string {
  const how =
    language === 'en'
      ? {
          first: 'the welcome leads into it',
          connected: 'follows through a connection listed under Connections',
          'same-subject':
            'same subject as the segment before: a short bridge may name that subject; it claims no shared pattern, cause or theme',
          'new-subject':
            "a new subject: one short line says where we're going or who it matters to; no link to the story before",
        }
      : {
          first: '由开场引出',
          connected: '通过下面"主线"里列出的联系接上',
          'same-subject': '和上一段同一个话题：一句话带过去，可以点出这个话题，但不说两条有同样的规律、因果或主题',
          'new-subject': '换了话题：一句话说清要聊什么、跟谁有关，不和上一条扯上关系',
        };
  const lines = runningOrder(plan).map((item, i) => {
    const n = i + 2;
    const topic = item.topic ? (language === 'en' ? ` (${item.topic})` : `（${item.topic}）`) : '';
    if (item.kind === 'story') {
      return language === 'en'
        ? `${n}. "story" segment, story ${item.storyIds[0]}${topic}, ${item.lead} brings the facts: ${how[item.link]}.`
        : `${n}. "story" 段，第 ${item.storyIds[0]} 条${topic}，事实由${item.lead}讲：${how[item.link]}。`;
    }
    if (item.role === 'companion') {
      return language === 'en'
        ? `${n}. "brief" segment, story ${item.storyIds[0]}${topic}, two to four turns right after the story before: ${how[item.link]}.`
        : `${n}. "brief" 段，第 ${item.storyIds[0]} 条${topic}，紧接上一条讲两到四个回合：${how[item.link]}。`;
    }
    return language === 'en'
      ? `${n}. "brief" segment, the quick round: stories ${item.storyIds.join(', ')}, two to four turns each: ${how[item.link]}.`
      : `${n}. "brief" 段，快讯：第 ${item.storyIds.join('、')} 条，每条两到四个回合：${how[item.link]}。`;
  });
  const count = lines.length + 2;
  return language === 'en'
    ? [
        'Running order (segments in exactly this order):',
        '1. "open" segment: the welcome.',
        ...lines,
        `${count}. "close" segment.`,
      ].join('\n')
    : ['节目顺序（段落严格按这个顺序）：', '1. "open" 段：开场欢迎。', ...lines, `${count}. "close" 段。`].join('\n');
}

/**
 * How the goodbye fits the calendar. The daily episodes run on weekdays and the
 * weekly one on Saturday, so a Friday or a weekly "see you tomorrow" is false.
 */
export function signoffLine(material: EpisodeMaterial, language: PodcastLanguage): string {
  const weekday = new Date(`${material.date}T12:00:00Z`).getUTCDay();
  if (material.fromDate) {
    return language === 'en'
      ? 'Sign-off: the goodbye is for the week: thank the listener and say you\'ll be back next week; never say "tomorrow", and name no day or time.'
      : '道别：这是一周的道别：谢谢收听，说下周再见；不说"明天见"，不说哪天、几点。';
  }
  if (weekday === 5) {
    return language === 'en'
      ? 'Sign-off: it\'s Friday, the last edition of the week. The goodbye can wish a good weekend; never say "tomorrow" or promise when the next show is.'
      : '道别：今天周五，是这周最后一期。可以说周末愉快；不说"明天见"，也不承诺下一期哪天出。';
  }
  return language === 'en'
    ? 'Sign-off: say goodbye for today, without promising when the next show is and without weekend wishes.'
    : '道别：只说今天的再见，不承诺下一期哪天出，也不说周末的话。';
}

function dayFacts(context: ShowContext): string {
  const { material, language } = context;
  const editions = [...new Set(material.stories.flatMap((s) => (s.editionDate ? [s.editionDate] : [])))].sort();
  return [
    ...(material.fromDate
      ? [
          `week: ${material.fromDate} to ${material.date} (naming it is optional; if the welcome does, say "the week to ${spokenDate(material.date, language)}" in your own sentence); a story's own day is its "edition" line, said as a weekday ("on Tuesday"), never "today" or "yesterday"`,
          `stories: the week's top ${material.stories.length} from ${editions.length} editions; usable for the show: ${usable(material).length}`,
        ]
      : [
          `date: ${material.date} (if you say it: "${spokenDate(material.date, language)}")`,
          `stories in today's edition: ${material.stories.length}; usable for the show: ${usable(material).length}`,
          'This is a one-day episode, not the weekly show: where the show bible says "week" or "weekly", it means this day, and its goodbye ("back next week") does not apply. Follow the prompt\'s sign-off rule instead.',
        ]),
    ...(material.recentEpisodes.length > 0
      ? [
          `earlier episodes (a callback is allowed only to these, and only by their title): ${material.recentEpisodes.map((e) => `${e.date} "${e.title}"`).join('; ')}`,
        ]
      : ['earlier episodes: none, so no callbacks to past shows']),
    ...material.recentEpisodes.flatMap((e) =>
      e.opening ? [`the ${e.date} episode opened: "${e.opening}" (open differently: other words, another way in)`] : [],
    ),
  ].join('\n');
}

export function producerPrompt(context: ShowContext): string {
  const { show, bible, shape, material, language } = context;
  const [a, b] = show.hosts;
  const when = span(material);
  return [
    `Role: ${PRODUCER_MARKER} for a ${when.show} two-host AI-news podcast in ${language === 'en' ? 'English' : 'Mandarin Chinese'}. Hosts: ${a.name} and ${b.name}.`,
    `Plan ${when.periods} show before anyone writes a line. Think like a producer who has to keep one tired, sharp engineer listening for the whole commute.`,
    hostRoles(show, language),
    ...(material.fromDate
      ? ['This is the weekly show: the week’s stories that still matter on Saturday, not a day-by-day recap.']
      : []),
    '',
    'The show bible:',
    bible,
    '',
    'Your decisions:',
    `1. Exactly ${shape.deepStories} deep stories, in running order, chosen only from stories marked "enough material to discuss". Pick for what two engineers could actually talk about: a real tension, a surprising mechanism, a decision someone now has to make. A press release with nothing in it is a poor choice even if its importance score is high. Order them so the ${when.show === 'weekly' ? 'week' : 'day'} reads as one story a listener can follow: lead with the one that matters most to someone building software, and put stories on the same subject next to each other so each adds context to the one before. Give each its "topic".`,
    `2. Up to ${shape.briefStories} brief mentions from the other usable stories, each with its "topic". Leave out anything with nothing worth saying, and anything duplicated. When a brief item is about the same subject as one deep story, set "with" to that deep story's ID so it is heard right after it; otherwise "with" is null and it goes in the quick round.`,
    `3. For each deep story: the surprising way in; the questions a listener would ask that the material answers (what does it mean, what changed, who does it affect), with at most one it cannot answer, starting with "open:"; and where ${a.name} doubts or pushes back. If the story turns on an idea a listener may not know (often one of its "concept a listener may not know" lines), name that one concept in "explain": ${a.name} will ask about it once and ${b.name} answers in plain words built from the material, about what is new, why it matters and what it changes in practice. At most one per story, never a glossary; leave it empty when nothing needs explaining.`,
    '4. Write every note about its own story. Links between stories are a separate step after this plan, where each link is checked against the material: do not relate stories to each other anywhere in the prose of this plan (not in a "why", a tension, the cold open, the callbacks or the closing). The running order, the topics and "with" are the only relations you give.',
    `5. The closing strategy that ${when.periods} material actually supports, with its recap and idea: "question" only from a real tension inside one story; otherwise "takeaway". (A close on a link between stories is chosen in the links step.) No motivational lines, no predictions stated as fact. The recap names the two or three stories worth recalling, not every story.`,
    `6. coldOpen: what the welcome tells the listener about ${when.period}, in one sentence. Not a list of every story, and not the same opening as an earlier episode.`,
    '',
    'Use only what the material states. Do not add facts from your own knowledge about these events, companies or products.',
    language === 'zh' ? '用中文填写计划里的文字内容。' : '',
    '',
    `The show is about ${shape.targetMinutes} minutes.`,
    dayFacts(context),
    '',
    `${when.periods.charAt(0).toUpperCase()}${when.periods.slice(1)} material:`,
    ...usable(material).map((s) => storyBlock(s, language, true, conceptsFor(material, s.storyId))),
  ].join('\n');
}

/**
 * The second producer step: links between the stories the plan kept, each
 * citing one numbered sentence of every story's material. It comes after the
 * plan so that nothing in the plan is written around a link the check then
 * drops; a link's own words (its label and idea) travel inside it.
 */
export function linksPrompt(context: ShowContext, plan: Pick<ProducerPlan, 'deep' | 'brief'>): string {
  const { show, material, language } = context;
  const [a, b] = show.hosts;
  const when = span(material);
  const order = [...plan.deep, ...plan.brief].map((item) => item.storyId);
  const stories = order.flatMap((id) => material.stories.filter((s) => s.storyId === id));
  return [
    `Role: ${LINKS_MARKER} for a ${when.show} two-host AI-news podcast in ${language === 'en' ? 'English' : 'Mandarin Chinese'}. Hosts: ${a.name} and ${b.name}.`,
    `The producer has planned ${when.periods} show: ${order.map((id) => `story ${id}`).join(', ')}, in that order. Read these stories side by side and list what the reporting itself shows links them:`,
    '- shared: the same kind of thing happening in both;',
    '- contrast: two moves pulling in opposite directions;',
    `- continues: one story continuing another${material.fromDate ? ' (in this weekly show, the same story on another day of the week)' : ''}.`,
    "For every story in a link, give the number in brackets of the one sentence of that story's own material that shows it. The sentences must show the link themselves: two stories that mention the same company, product or topic are not thereby linked.",
    `label: a few plain words ("price cuts"). idea: ${language === 'zh' ? 'in Chinese, ' : ''}what the link shows a listener and where the comparison stops, in one or two sentences. close: true for at most one link the show should end on.`,
    'At most two links; none is a normal answer, and a forced link is worse than none. Use only what the material states.',
    '',
    `${when.periods.charAt(0).toUpperCase()}${when.periods.slice(1)} planned stories, every sentence numbered:`,
    ...stories.map((s) => storyBlock(s, language, true, [], true)),
  ].join('\n');
}

/**
 * No glossary segment: the reading site gives each story's facts, and the show
 * explains a term only inside its story, when a host asks (the concept lines
 * under each story in the material).
 */
function wordBlock(): string {
  return 'No "word" segment and no "word" turn: a term a listener may not know is explained inside its own story, only when a host asks about it, from the concept lines under that story.';
}

export function writerPrompt(
  context: ShowContext,
  plan: EpisodePlan,
  revision?: { script: EpisodeScript; problems: string },
): string {
  const { show, bible, shape, material, language } = context;
  const [a, b] = show.hosts;
  const perMinute = UNITS_PER_MINUTE[language];
  const unit = language === 'en' ? 'words' : '个汉字';
  const total = Math.round(shape.targetMinutes * perMinute);
  const briefCount = plan.brief.length;
  const deepBudget = Math.round(
    (total - 0.9 * perMinute - briefCount * 0.3 * perMinute) / Math.max(plan.deep.length, 1),
  );
  const chosen = new Set([...plan.deep.map((d) => d.storyId), ...plan.brief.map((d) => d.storyId)]);
  const deep = new Set(plan.deep.map((d) => d.storyId));
  const lines = [
    `Role: ${WRITER_MARKER}. Write ${span(material).periods} complete episode as a conversation between ${a.name} (opens the show) and ${b.name}, in ${language === 'en' ? 'spoken English' : 'spoken Mandarin Chinese (中文口语，直接用中文写，不要从英文翻译)'}.`,
    hostRoles(show, language),
    '',
    'The show bible (follow it closely):',
    bible,
    '',
    "The producer's plan:",
    JSON.stringify(plan, null, 1),
    '',
    runningOrderLines(plan, language),
    '',
    connectionLines(plan, language),
    signoffLine(material, language),
    '',
    'Length:',
    `- About ${total} ${unit} spoken in all (${shape.targetMinutes} minutes). Aim within 15% of that; do not pad to reach it and do not stop short.`,
    `- Opening about ${Math.round(0.4 * perMinute)}, each deep story about ${deepBudget}, each brief item about ${Math.round(0.3 * perMinute)}, the close about ${Math.round(0.5 * perMinute)}.`,
    '- Length comes from real conversation (questions, doubts, unpacking one fact at a time), never from repeating a fact or from facts that are not in the material.',
    '',
    'Output rules:',
    '- segments exactly in the running order above: one "open", a "story" segment (with its storyId) or a "brief" segment for each item, one "close". No "word" segment.',
    `- speaker is exactly "${a.name}" or "${b.name}".`,
    '- Every turn has a kind. Every "news" turn has a storyId; so does any turn in the "brief" or "close" segment that is about one story.',
    '- The "close" segment has at least one "reflect" turn (recap plus the closing strategy), may have the other host answer it, and ends with a "signoff" turn.',
    `- The open is a welcome to the ${span(material).show} briefing in ${a.name}'s own words with useful context (what kind of ${material.fromDate ? 'week' : 'day'} it was, or the two or three things coming up and why they matter); ${b.name} joins and leads into the first story. Three to five short turns. Never a cold read of a statistic, never the same sentence as an earlier welcome.`,
    '- Every turn answers or builds on the one before. Every question is answered in the very next turn by the other host: from the material, or as an opinion that sounds like one. Never defer ("we\'ll get to that") or dodge ("that\'s one I\'d want answered").',
    '- A reply opens with the exact thing the question asked for, then the context: yes or no to a yes-or-no question, a name to "who", the figure to "how fast", the reason to "why". "Who runs it now?" is answered "Contoso does, since May", not "The project started in 2019 as a side tool". Before writing a question, know the words that will answer it; if neither the material nor an honest guess can, do not ask it.',
    "- Each line is written to the line before it: it picks up that line's actual point (agrees with a reason, corrects it, takes it one step further), so no reply would make sense after a different question. Match its energy too: a surprised question gets a lively answer, a grave one a quiet one.",
    `- It is a conversation, not an interview: at most half of ${a.name}'s turns in a story are questions. In between, ${a.name} reacts, finishes the thought, puts it in plainer words or doubts it, and ${b.name} goes on to the next fact without being asked.`,
    '- A story ends at its landing line: when the point is made, move on. Leave out facts that change nothing for the listener (counts of files, a second benchmark, another price tier), even if the show comes out shorter.',
    '- Say each thing once: never tell a fact again later as if it were new, and an answer that only repeats the words of the question is no answer. Word every transition differently, and land each story differently ("the part to watch" once in a show at most).',
    `- Let the listener be heard: the other host's |backchannel| inside a longer turn, about one every ${language === 'zh' ? 'four or five' : 'three or four'} turns, and a voice tag where someone would really pause or laugh, a few in the show.`,
    '- Never more than three "observe" turns in a row: somebody answers, asks or adds the next fact. Most facts come from the explaining host, one fact a turn.',
    '- At most three numbers in a turn and no list of more than four things; keep secondary figures, version numbers and long lists of names for the reading site.',
    `- The close is deliberate: ${a.name} signals the wrap, then the closing strategy with a short recap of the two or three stories that mattered most, in a few vivid words and no numbers; ${b.name} answers or adds once; then the goodbye. At least three turns, both hosts speak.`,
    '- Segment titles are short chapter names a listener would recognize. The episode title names the lead stories concretely.',
    '- Say only what the material states. When a host wonders about something the material does not cover, it must sound like their own question, not a fact, and not a claim that nobody has answered it.',
    '- Do not read summaries aloud. Reshape every fact into something a person would say.',
    '- When a deep story has an "explain" in the plan, the other host asks about it once, as a real question, and the answer comes in plain words from the material and its "concept a listener may not know" lines: what is new, why it matters, what it changes in practice. Explain nothing the material does not explain.',
    '- Keep reported facts and interpretation apart: a fact is said as reported; a reading of it sounds like one ("my read is", "that\'s a guess, but").',
    language === 'en'
      ? '- Write contractions everywhere a speaker would use them (it’s, that’s, I’m, we’re, don’t), with a plain apostrophe.'
      : '- 全部用说话的方式写：短、直接、带语气词（啊、呢、吧、嘛、诶），但不要每句都带。',
    '',
    wordBlock(),
    '',
    dayFacts(context),
    '',
    'Material for the stories in the plan:',
    ...usable(material)
      .filter((s) => chosen.has(s.storyId))
      .map((s) => storyBlock(s, language, deep.has(s.storyId), conceptsFor(material, s.storyId))),
    '',
    'Then check every plain declarative sentence about the world, in every kind of turn including the opening, reactions and jokes: does the material above state it, or is it a textbook definition? If neither, turn it into an honest question or an audible "if" or "my guess", or cut it. Sentences like "that is where everyone builds", "that will hit a lot of teams", "this usually means trouble", "that is exactly what regulators want" or an added "overnight" are all inventions.',
    '',
    'Before you answer, read the draft aloud in your head and fix it: any line a person would not say; two hosts taking neat equal turns; turns that start the same way; a host announcing what the other already knows; a reaction that is empty praise; an ending that moralizes.',
  ];
  if (revision) {
    lines.push(
      '',
      'This is a rewrite, and the last chance: a script that fails again is not broadcast. Your previous script is below with the problems a checker found. Fix every problem — delete the offending sentence, or turn it into a plain question; never replace it with a different assertion — and check the rest of the script for the same kind of mistake. Change nothing else that already works. Return the complete script.',
      '',
      'Problems:',
      revision.problems,
      '',
      'Previous script:',
      JSON.stringify(revision.script),
    );
  }
  return lines.join('\n');
}

/**
 * Surgical turn-level repair prompt: shows only the flagged turns (with brief
 * surrounding context) and asks for a `ScriptPatch` covering only those turns
 * (and metadata when Turn 0 was flagged). Unflagged turns are untouched by code.
 */
export function repairPrompt(
  context: ShowContext,
  script: EpisodeScript,
  problems: string,
  target: ScriptRepairTarget,
  plan?: Pick<EpisodePlan, 'connections'>,
): string {
  const { show, material, language } = context;
  const [a, b] = show.hosts;
  const flagged = new Set(target.turns);
  const flat: {
    n: number;
    segmentIndex: number;
    segmentKind: string;
    segmentTitle: string;
    storyId?: number;
    speaker: string;
    kind: string;
    text: string;
  }[] = [];
  let n = 0;
  script.segments.forEach((segment, segmentIndex) => {
    for (const turn of segment.turns) {
      n++;
      flat.push({
        n,
        segmentIndex,
        segmentKind: segment.kind,
        segmentTitle: segment.title,
        storyId: turn.storyId ?? segment.storyId,
        speaker: turn.speaker,
        kind: turn.kind,
        text: turn.text,
      });
    }
  });

  // Show ±2 turns of read-only context around each flagged turn, merged in order.
  const shown = new Set<number>();
  for (const t of target.turns) {
    for (let k = Math.max(1, t - 2); k <= Math.min(flat.length, t + 2); k++) shown.add(k);
  }
  const excerpts: string[] = [];
  let lastShown = 0;
  let lastSeg = -1;
  for (const item of flat) {
    if (!shown.has(item.n)) continue;
    if (lastShown > 0 && item.n > lastShown + 1) excerpts.push('...');
    if (item.segmentIndex !== lastSeg) {
      excerpts.push(
        `-- segment ${item.segmentIndex}: ${item.segmentKind}${item.storyId ? ` (story ${item.storyId})` : ''}, chapter title: ${item.segmentTitle}`,
      );
      lastSeg = item.segmentIndex;
    }
    const tag = flagged.has(item.n) ? '[FIX]' : '[context]';
    excerpts.push(
      `${tag} ${item.n}. [${item.kind}${item.storyId ? ` story ${item.storyId}` : ''}] ${item.speaker}: ${item.text}`,
    );
    lastShown = item.n;
  }

  const mentioned = new Set(script.segments.flatMap((s) => [s.storyId, ...s.turns.map((t) => t.storyId)]));
  const lines = [
    `Role: ${REPAIR_MARKER}. Fix only the flagged lines of this ${language === 'en' ? 'English' : 'Mandarin Chinese'} podcast script between ${a.name} and ${b.name}.`,
    'Every other turn stays byte-for-byte unchanged, so your replacements must fit naturally with the surrounding [context] lines.',
    '',
    'Rules:',
    '- Return replacements ONLY for the turns marked [FIX] (and title, description or segmentTitles only for the metadata fields listed below as flagged). Speaker and turn kind stay as they are; fix the words, not the structure.',
    '- Fix each flagged line by stating only facts explicitly in the material below, turning an unsupported assertion into an honest host question or hedged opinion, or setting text to "" to delete an unnecessary offending aside/reaction.',
    '- Never replace a flagged claim with a new unstated fact, comparison, cause or number, and never bring back anything rejected earlier.',
    language === 'en'
      ? '- Keep the natural spoken style of the show, in English.'
      : '- 保持节目自然的口语风格。新写的句子用中文口语；只有名字和术语保留英文。',
    '',
    'Problems to fix:',
    problems,
    '',
    // A repair must not delete a checked link or invent an unkept one.
    connectionLines({ connections: plan?.connections ?? [] }, language),
  ];
  const flaggedMeta: string[] = [];
  if (target.metaTitle) flaggedMeta.push(`Episode title: ${script.title}`);
  if (target.metaDescription) flaggedMeta.push(`Episode description: ${script.description}`);
  script.segments.forEach((s, i) => {
    if (target.metaSegments === 'all' || target.metaSegments.includes(i)) {
      flaggedMeta.push(`Segment ${i} (${s.kind}) title: ${s.title}`);
    }
  });
  if (flaggedMeta.length > 0) {
    lines.push('', 'Flagged metadata (Turn 0) — only these fields may change:', ...flaggedMeta);
  }
  if (excerpts.length > 0) {
    lines.push('', 'Flagged turns with surrounding context:', ...excerpts);
  }
  lines.push(
    '',
    `Date: ${material.date} (${spokenDate(material.date, language)}).`,
    ...material.words.map((w) => `Checked vocabulary card: ${w.term}: ${w.definitionEn} / ${w.glossZh}`),
    '',
    'Material:',
    ...material.stories.filter((s) => mentioned.has(s.storyId)).map((s) => storyBlock(s, language)),
  );
  return lines.join('\n');
}

export function checkerPrompt(
  context: ShowContext,
  script: EpisodeScript,
  plan?: Pick<EpisodePlan, 'connections'>,
): string {
  const { material, language } = context;
  let n = 0;
  const turns = script.segments.flatMap((segment) => [
    `-- segment: ${segment.kind}${segment.storyId ? ` (story ${segment.storyId})` : ''}, chapter title: ${segment.title}`,
    ...segment.turns.map((t) => {
      n++;
      const id = t.storyId ?? segment.storyId;
      return `${n}. [${t.kind}${id ? ` story ${id}` : ''}] ${t.speaker}: ${t.text}`;
    }),
  ]);
  const mentioned = new Set(script.segments.flatMap((s) => [s.storyId, ...s.turns.map((t) => t.storyId)]));
  const mentionedStories = material.stories.filter((s) => mentioned.has(s.storyId));
  const scriptClaims: { label: string; text: string }[] = [
    { label: 'Turn 0 (title)', text: script.title },
    { label: 'Turn 0 (description)', text: script.description },
  ];
  let turnIndex = 0;
  for (const segment of script.segments) {
    scriptClaims.push({ label: 'Turn 0 (chapter)', text: segment.title });
    for (const t of segment.turns) {
      turnIndex++;
      scriptClaims.push({ label: `Turn ${turnIndex}`, text: t.text });
    }
  }
  const sourceTexts = mentionedStories.flatMap((s) => [
    s.headlineEn,
    s.summaryEn,
    s.whyEn,
    s.headlineZh,
    s.summaryZh,
    s.whyZh,
    ...s.sources.flatMap((src) => [src.title, src.excerpt]),
  ]);
  const numberContexts = numberContextLines(scriptClaims, sourceTexts);
  return [
    `Role: ${CHECKER_MARKER}. You verify a ${language === 'en' ? 'English' : 'Mandarin'} two-host news podcast script against the only material it was allowed to use. Be strict about facts and fair about conversation.`,
    '',
    'Work turn by turn. In "claims", list every statement of fact each turn makes or takes for granted — also those tucked into a reaction, a joke, a rhetorical question or an aside — and give its basis:',
    '- "material": the material below states it;',
    '- "general-knowledge": only the plain textbook definition or mechanism of a general term, true regardless of today’s news — never how often, how hard, how long or how people feel about it;',
    '- "opinion-or-question": it is audibly a question, a conditional ("if..., then I’d..."), a hedged guess ("could be", "my guess") or a judgement of taste ("that’s a neat idea");',
    '- "unsupported": everything else.',
    'The test for "opinion-or-question": could a listener come away believing something new about the world? A plain declarative sentence about how things are is a claim even when it sounds like chat or commentary. Facts about what a country, company, market or product is, who uses or buys what, where things are located, what something causes, what usually happens, what someone wants or intends, and when or how suddenly something happened are all "unsupported" unless the material says so.',
    'Examples (invented topic): "That region is where everyone hosts" — unsupported. "That pulls the rug out from a lot of teams" — unsupported consequence. "They pushed it out overnight" when no timing is given — unsupported. "That’s exactly the loophole regulators want closed" — unsupported motive. "When experts say that, it usually means trouble" — unsupported generalization. "If I had servers there, I’d be nervous" — opinion. "Could just be a paperwork hold, no idea" — opinion.',
    '',
    'Report a violation when a turn:',
    '- states or implies anything about an event, company, product or person that the material does not state (a new number, name, date, cause, motive, outcome, quote, comparison or capability), in any kind of turn, including reactions and questions that assume it;',
    '- gets a stated fact wrong, swaps who did what, or makes it stronger than the material ("may" becoming "will", one benchmark becoming "all benchmarks");',
    '- does arithmetic on the numbers or rounds them, or changes a number’s qualifier, bound or direction (dropping "nearly" / "over" / "up to", adding a bound the material lacks, or reversing direction);',
    '- links two stated facts with a cause or purpose the material does not state (because, in order to, so that, 因为, 为了, 配合): "happens as" or "时间上赶上" is not "because";',
    '- offers a comparison point the material does not have ("normally you would get only...", "平时能提升…就不错了");',
    '- in an "explain" turn, adds anything about this particular event, gives a general definition that is wrong, or guesses what a named thing is from its name;',
    '- claims that someone, or the report, did not say, did not include, did not answer or declined something;',
    '- adds precision the material lacks ("on a single query", "today", "overnight", "directly") or widens it ("one benchmark" becoming "every workload");',
    '- invents a personal experience for a host, or gives a host another name, a job, employer, team or past, in any turn including greetings;',
    '- claims two stories share something, contrast or continue each other, or that the day or week has a theme, unless it is one of the checked connections listed below, stated only in that way and claiming no more than the sentences it quotes show (in any turn, including transitions, the open and the close);',
    '- in the closing "reflect" turn, adds a fact, tells the listener to buy or adopt something, or states a prediction as fact;',
    '- talks about "the source", "the summary" or missing text;',
    '- defers or dodges the question in the turn before it instead of answering it ("we\'ll get to that", "that\'s one I\'d want answered", "一会儿说"); an answer framed as an opinion is fine;',
    "- answers a question only by repeating the question's own words, or tells a fact again that an earlier turn already told, as if it were new (a short recap in the close is fine).",
    'The episode title, description and chapter titles are checked by the same standard: report them as turn 0.',
    '',
    'These are allowed and must not be reported:',
    '- questions, doubts, hypotheticals and opinions that are clearly the host’s own ("I wonder whether...", "if that holds up...", "what I would measure is...");',
    `- the hosts' names: they are ${context.show.hosts.map((h) => h.name).join(' and ')}, and may introduce or address themselves and each other by name;`,
    '- correct general knowledge used to explain a term, with nothing added about the event;',
    '- plain paraphrase, translation, or a casual restatement that keeps the meaning;',
    '- naming the outlet, the date, the day of the week and the number of stories, and greetings, reactions and transitions that state no fact and link no stories;',
    '- a short transition that names the plain subject both neighbouring stories are about ("staying with databases"), when each story\'s material is about it and no shared pattern, cause or theme is claimed.',
    '',
    'Return every violation with its turn number, the offending words and one sentence saying why. Return an empty list when there is none. An opinion or question is not a violation; a general-knowledge assertion dressed up as one is.',
    '',
    `Date: ${material.date} (${spokenDate(material.date, language)}). Stories in the edition: ${material.stories.length}.`,
    connectionLines({ connections: plan?.connections ?? [] }, language),
    ...material.words.map((w) => `Checked vocabulary card: ${w.term}: ${w.definitionEn} / ${w.glossZh}`),
    '',
    'Material:',
    ...mentionedStories.map((s) => storyBlock(s, language)),
    '',
    'Script:',
    `Episode title: ${script.title}`,
    `Episode description: ${script.description}`,
    ...turns,
    ...(numberContexts.length > 0
      ? [
          '',
          'Numbers to verify side by side (check whether each spoken number keeps the same qualifier, bound and direction as the material; report a violation on its turn only if it adds, drops or reverses one):',
          ...numberContexts,
        ]
      : []),
  ].join('\n');
}

/**
 * The question check, on its own so it cannot be skipped: every question put to
 * the other host, and the words in the reply that answer it (`answerProblems`).
 */
export function answersPrompt(pairs: readonly QuestionPair[], language: PodcastLanguage): string {
  return [
    `Role: ${ANSWERS_MARKER}. Below are the questions one host asks the other in ${language === 'en' ? 'an English' : 'a Mandarin'} podcast, each with the reply that follows it.`,
    '',
    'For every question, in order:',
    '- "asks": what exactly it asks for, in a few words: yes or no, who, what, which, how much, how, why. When a turn asks two things, the last question counts.',
    '- "answer": the words of the reply that give exactly that, copied character for character, starting where the answer starts. Use "" when the reply does not give it.',
    '',
    'These do not answer: background on the topic; a definition of a word in the question when the question asked something else; repeating the words of the question; another question; a true statement about something nearby; a circular reply that names the thing only by the question\'s own description ("who pays?" "whoever gets the bill").',
    'These do answer: a plain yes or no, or an equivalent ("right", "not quite", "对", "不能"); a guess or opinion that fills in exactly the thing asked. Saying they do not know does not answer: the host owes a guess instead.',
    'A yes-or-no question answered only by a fact that settles it counts, with that fact as the answer.',
    '',
    ...pairs.flatMap((p) => [`Turn ${p.turn}, ${p.asker}: ${p.question}`, `Reply, ${p.replier}: ${p.reply}`, '']),
    `Return exactly ${pairs.length} entries, one for each of turns ${pairs.map((p) => p.turn).join(', ')}.`,
  ].join('\n');
}
