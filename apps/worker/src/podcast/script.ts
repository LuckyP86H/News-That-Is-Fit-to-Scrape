// The script side of an episode: plan, write, check. The model calls go through
// the configured chains; everything decided in code is decided here.
import { createHash } from 'node:crypto';
import {
  answerProblems,
  answerVerdictFor,
  applyScriptPatch,
  bibleExampleLines,
  ConnectionProposals,
  checkConnections,
  type EpisodePlan,
  type EpisodeScript,
  groupByConnections,
  type PodcastLanguage,
  ProducerPlan,
  type ProposedConnection,
  parseTargetedProblems,
  questionPairs,
  SCRIPT_MODEL_TIMEOUT_MS,
  ScriptDraft,
  ScriptPatch,
  type ScriptRepairTarget,
  ScriptVerdict,
  scriptFromDraft,
  scriptProblems,
  scrubUnkeptLinks,
  showShape,
  storyDepth,
  verdictProblems,
} from '@newsroom/core';
import type { Db } from '@newsroom/core/db';
import { Context } from '@temporalio/activity';
import { type ActivityDeps, chainFor } from '../activities/deps.ts';
import { generateStructured, type ModelChoice, thinkingOptions } from '../models.ts';
import { loadShowBible, type PodcastConfig } from './config.ts';
import { loadEpisodeMaterial } from './material.ts';
import {
  answersPrompt,
  checkerPrompt,
  linksPrompt,
  PODCAST_PROMPT_VERSION,
  producerPrompt,
  repairPrompt,
  type ShowContext,
  spokenOutlets,
  writerPrompt,
} from './prompts.ts';

/** A whole script takes a hosted model well over the usual per-attempt limit. */
const SCRIPT_TIMEOUT_MS = SCRIPT_MODEL_TIMEOUT_MS;

/**
 * Names a stored script by what it was written from: the prompts, the show
 * bible, the day's stories and words, and the settings that shape the writing
 * and its check. A change to any of them gets a new script instead of reusing
 * one that no longer matches. Which earlier episodes exist is left out, so that
 * publishing an older day does not rewrite a newer one.
 */
export function scriptVersionFor(config: PodcastConfig, context: ShowContext, bibleVersion: string): string {
  const inputs = {
    date: context.material.date,
    ...(context.material.fromDate ? { fromDate: context.material.fromDate } : {}),
    stories: context.material.stories,
    words: context.material.words,
    shape: context.shape,
    show: config.show,
    hosts: context.show.hosts.map((h) => h.name),
    scriptThinking: config.scriptThinking,
    checkerModel: config.checkerModel ?? null,
  };
  const digest = createHash('sha256').update(JSON.stringify(inputs)).digest('hex').slice(0, 12);
  return `${PODCAST_PROMPT_VERSION}-b${bibleVersion}-${digest}`;
}

export function showContext(
  db: Db,
  config: PodcastConfig,
  date: string,
  language: PodcastLanguage,
  fromDate?: string,
): ShowContext {
  const bible = loadShowBible(language);
  const material = loadEpisodeMaterial(db, date, language, fromDate);
  return {
    language,
    show: config.languages[language],
    bible: bible.text,
    material,
    shape: showShape(material.stories, config.show),
  };
}

/** The script chain with a longer limit and the configured thinking level. */
function scriptChain(deps: ActivityDeps, config: PodcastConfig): ModelChoice[] {
  return chainFor(deps, 'script').map((choice) => {
    const thinking = choice.provider ? thinkingOptions(choice.provider, config.scriptThinking) : undefined;
    return thinking
      ? { ...choice, timeoutMs: SCRIPT_TIMEOUT_MS, providerOptions: thinking }
      : { ...choice, ...(choice.timeoutMs ? { timeoutMs: SCRIPT_TIMEOUT_MS } : {}) };
  });
}

/** The checker chain, the preferred model first, each hosted attempt given time for a whole script. */
function checkChain(deps: ActivityDeps, config: PodcastConfig): ModelChoice[] {
  const rank = (choice: ModelChoice) => (choice.name === config.checkerModel ? 0 : 1);
  return [...chainFor(deps, deps.models?.scriptChecker ? 'scriptChecker' : 'checker')]
    .sort((a, b) => rank(a) - rank(b))
    .map((choice) => (choice.timeoutMs ? { ...choice, timeoutMs: SCRIPT_TIMEOUT_MS } : choice));
}

/**
 * Keeps the plan inside what today's material allows: only usable stories, deep
 * ones only with article text, no repeats, no more than the day's shape. Then
 * the links the producer proposed in its second step: a link stays only if every
 * story in it is planned and cites a sentence that exists in its own material
 * (`checkConnections`), and the stories of a kept link are put next to each
 * other. The explaining host brings every deep story, and the show closes on a link only
 * when the link that asked for it is kept. A plan sentence naming, by ID,
 * stories no kept link joins is removed.
 */
export function tidyPlanWithDrops(
  plan: ProducerPlan | EpisodePlan,
  context: ShowContext,
  proposals: readonly ProposedConnection[] = [],
): { plan: EpisodePlan; dropped: string[] } {
  const { deep: pickedDeep, brief: pickedBrief } = pickStories(plan, context);
  const planned = new Set([...pickedDeep, ...pickedBrief].map((item) => item.storyId));
  const { kept, dropped, closeOn } = checkConnections(proposals, context.material, planned);

  // The second host explains, so that host brings every deep story's facts. Leads
  // used to alternate, which had the hosts swap jobs halfway through a show.
  const explainer = context.show.hosts[1]?.name;
  const deep = groupByConnections(pickedDeep, kept).map((item) => ({ ...item, lead: explainer ?? item.lead }));
  // A brief item is heard right after a deep story only when it names a planned
  // deep story, or a kept connection joins the two; otherwise it joins the quick round.
  const deepIds = new Set(deep.map((d) => d.storyId));
  const brief = groupByConnections(pickedBrief, kept).map((item) => {
    const named = typeof item.with === 'number' && deepIds.has(item.with) ? item.with : undefined;
    const joined = kept
      .find((c) => c.storyIds.includes(item.storyId) && c.storyIds.some((id) => deepIds.has(id)))
      ?.storyIds.find((id) => deepIds.has(id));
    return { ...item, with: named ?? joined ?? null };
  });
  // The plan's own closing is a question or a takeaway; only a kept link brings its idea to the close.
  const ownClosing =
    plan.closing.strategy === 'thread' ? { ...plan.closing, strategy: 'takeaway' as const, idea: '' } : plan.closing;
  const closing = closeOn
    ? { strategy: 'thread' as const, recap: plan.closing.recap, idea: closeOn.idea ?? closeOn.label }
    : ownClosing;
  const { plan: scrubbedPlan, scrubbed } = scrubUnkeptLinks(
    { ...plan, deep, brief, connections: kept, thread: '', closing },
    kept,
  );
  return { plan: scrubbedPlan, dropped: [...dropped, ...scrubbed] };
}

/** The deep and brief stories the day's shape and material allow, in the plan's order. */
function pickStories(plan: Pick<EpisodePlan, 'deep' | 'brief'>, context: ShowContext) {
  const depth = new Map(context.material.stories.map((s) => [s.storyId, storyDepth(s)] as const));
  const used = new Set<number>();
  const take = <T extends { storyId: number }>(items: T[], max: number, ok: (id: number) => boolean): T[] =>
    items
      .filter((item) => {
        if (used.has(item.storyId) || !ok(item.storyId)) return false;
        used.add(item.storyId);
        return true;
      })
      .slice(0, max);
  const deep = take(plan.deep, context.shape.deepStories, (id) => depth.get(id) === 'full');
  const brief = take(plan.brief, context.shape.briefStories, (id) => (depth.get(id) ?? 'none') !== 'none');
  return { deep, brief };
}

export function tidyPlan(
  plan: ProducerPlan | EpisodePlan,
  context: ShowContext,
  proposals: readonly ProposedConnection[] = [],
): EpisodePlan {
  return tidyPlanWithDrops(plan, context, proposals).plan;
}

/**
 * The producer's two steps. First the plan, with no links between stories in
 * it; then, for the stories the plan kept, the links, each citing a numbered
 * sentence per story. Code checks the links by lookup before anything is built
 * on them, and a dropped link takes its own words with it: no plan text was
 * written around it (2026-12-21: the name and quote heuristics this replaces
 * missed a Chinese-named company, a common word inside a name and a name
 * passed off as a clause, one review round after another).
 */
export async function planEpisode(deps: ActivityDeps, config: PodcastConfig, context: ShowContext) {
  const { object, modelName } = await generateStructured({
    db: deps.db,
    chain: scriptChain(deps, config),
    schema: ProducerPlan,
    prompt: producerPrompt(context),
    purpose: 'episode-plan',
  });
  const picked = pickStories(object, context);
  let proposals: ProposedConnection[] = [];
  if (picked.deep.length + picked.brief.length >= 2) {
    const links = await generateStructured({
      db: deps.db,
      chain: scriptChain(deps, config),
      schema: ConnectionProposals,
      prompt: linksPrompt(context, picked),
      purpose: 'episode-links',
    });
    proposals = links.object.connections;
  }
  const { plan, dropped } = tidyPlanWithDrops(object, context, proposals);
  if (dropped.length > 0) {
    try {
      Context.current().log.warn('Dropped plan links the material does not support', { dropped });
    } catch {
      // Outside an activity (a script or a test) there is no activity logger.
    }
  }
  return { plan, modelName, droppedConnections: dropped };
}

export async function writeScript(
  deps: ActivityDeps,
  config: PodcastConfig,
  context: ShowContext,
  plan: EpisodePlan,
  revision?: { script: EpisodeScript; problems: string },
) {
  const { object, modelName } = await generateStructured({
    db: deps.db,
    chain: scriptChain(deps, config),
    schema: ScriptDraft,
    prompt: writerPrompt(context, plan, revision),
    purpose: revision ? 'episode-rewrite' : 'episode-script',
  });
  const script = scriptFromDraft(object, context.language, context.material.date);
  return { script: nameStorySegments(script, plan), modelName };
}

export async function repairScript(
  deps: ActivityDeps,
  config: PodcastConfig,
  context: ShowContext,
  script: EpisodeScript,
  problems: string,
  target: ScriptRepairTarget,
  plan?: Pick<EpisodePlan, 'connections'>,
) {
  const { object, modelName } = await generateStructured({
    db: deps.db,
    chain: scriptChain(deps, config),
    schema: ScriptPatch,
    prompt: repairPrompt(context, script, problems, target, plan),
    // Distinct from a full rewrite's purpose so llm_calls shows whether the
    // surgical path engaged, and a repair+rewrite pair marks a fallback.
    purpose: 'episode-repair',
  });
  return { ...applyScriptPatch(script, object, target), modelName };
}

/**
 * Story segments the writer left without an ID take the planned one: they are
 * written in the plan's order, so when their number matches, code knows which
 * is which. Left alone, a surgical repair cannot fix it (it changes words only)
 * and the script fails every round (2026-12-22, first weekly scripts).
 */
export function nameStorySegments(script: EpisodeScript, plan: Pick<EpisodePlan, 'deep'>): EpisodeScript {
  const planned = plan.deep.map((d) => d.storyId);
  const stories = script.segments.filter((s) => s.kind === 'story');
  const inPlace = stories.every(
    (s, i) =>
      (s.storyId === undefined || s.storyId === planned[i]) &&
      s.turns.every((t) => t.storyId === undefined || t.storyId === planned[i]),
  );
  if (stories.length !== planned.length || !inPlace) return script;
  let next = 0;
  return {
    ...script,
    segments: script.segments.map((s) => (s.kind === 'story' ? { ...s, storyId: planned[next++] } : s)),
  };
}

/**
 * Revises an existing script against checker or guard findings. When every
 * current finding names specific turns or metadata, patches only those turns
 * so the rest of the script stays byte-for-byte unchanged; falls back to a
 * full rewrite for whole-show problems or if the patch made no change.
 */
export async function reviseScript(
  deps: ActivityDeps,
  config: PodcastConfig,
  context: ShowContext,
  plan: EpisodePlan,
  revision: { script: EpisodeScript; problems: string },
) {
  const turnCount = revision.script.segments.reduce((sum, s) => sum + s.turns.length, 0);
  const target = parseTargetedProblems(revision.problems, turnCount, revision.script);
  if (target) {
    try {
      const repaired = await repairScript(deps, config, context, revision.script, revision.problems, target, plan);
      // A patch that leaves a flagged turn or metadata field untouched would
      // only re-fail the check and burn a rewrite; fall back instead.
      if (repaired.changed && repaired.addressedAll) return { script: repaired.script, modelName: repaired.modelName };
    } catch {
      // The patch schema is a new failure surface (schema-invalid patches,
      // chain timeouts); a failed repair falls back to the full rewrite
      // rather than failing the activity. If the activity itself is being
      // cancelled, writeScript's model call fails the same way.
    }
  }
  return writeScript(deps, config, context, plan, revision);
}

/**
 * The deterministic guards alone: free, so they run after every draft. The
 * plan says which stories have their own segment and which links it kept; a
 * missing plan (an old stored script) means no planned segments and no links.
 */
export function guardProblems(
  context: ShowContext,
  script: EpisodeScript,
  plan: Pick<EpisodePlan, 'deep' | 'connections'> | undefined,
): string[] {
  return scriptProblems(script, {
    language: context.language,
    date: context.material.date,
    hosts: context.show.hosts.map((h) => h.name),
    material: context.material,
    shape: context.shape,
    plannedDeep: plan?.deep.map((d) => d.storyId) ?? [],
    connections: plan?.connections ?? [],
    bibleExamples: bibleExampleLines(context.bible),
    outlets: spokenOutlets(context.material, context.language),
  });
}

/** Rewrites a draft against the free guards before the paid check sees it. */
export const MAX_GUARD_REPAIRS = 2;

/**
 * The check: the deterministic guards and the strict model check against the
 * sources. Both always run, so the one rewrite gets every finding at once.
 */
export async function checkScript(
  deps: ActivityDeps,
  config: PodcastConfig,
  context: ShowContext,
  script: EpisodeScript,
  plan: Pick<EpisodePlan, 'deep' | 'connections'> | undefined,
): Promise<string[]> {
  const problems = guardProblems(context, script, plan);
  const chain = checkChain(deps, config);
  const { object } = await generateStructured({
    db: deps.db,
    chain,
    schema: ScriptVerdict,
    prompt: checkerPrompt(context, script, plan),
    purpose: 'episode-check',
    temperature: 0,
  });
  return [
    ...problems,
    ...verdictProblems(object),
    ...(await unansweredQuestions(deps, chain, context.language, script)),
  ];
}

/** Every question the script asks, judged one by one against the reply it got (`podcast-answers.ts`). */
export async function unansweredQuestions(
  deps: ActivityDeps,
  chain: readonly ModelChoice[],
  language: PodcastLanguage,
  script: EpisodeScript,
): Promise<string[]> {
  const pairs = questionPairs(script);
  if (pairs.length === 0) return [];
  const { object } = await generateStructured({
    db: deps.db,
    chain,
    schema: answerVerdictFor(pairs),
    prompt: answersPrompt(pairs, language),
    purpose: 'episode-answers',
    temperature: 0,
  });
  return answerProblems(pairs, object, language);
}
