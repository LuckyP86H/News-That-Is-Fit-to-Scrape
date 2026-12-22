// The two structured answers the script model gives: first the producer's plan,
// then the dialogue. Pure.
import { z } from 'zod';
import { type EpisodeScript, type PodcastLanguage, SEGMENT_KINDS, TURN_KINDS } from './episode.ts';

export const CLOSING_STRATEGIES = ['thread', 'question', 'takeaway'] as const;
export type ClosingStrategy = (typeof CLOSING_STRATEGIES)[number];

/**
 * How two or more stories relate: they share something, they pull in opposite
 * directions, or one continues another (a weekly story told on two days).
 */
export const CONNECTION_KINDS = ['shared', 'contrast', 'continues'] as const;
export type ConnectionKind = (typeof CONNECTION_KINDS)[number];

/** One sentence of a story's material, cited by the number code gave it (`materialSentences`). */
export const CitedSentence = z.object({
  storyId: z.number().int(),
  sentence: z.number().int().describe("The number in brackets before one sentence of that story's material"),
});
export type CitedSentence = z.infer<typeof CitedSentence>;

/**
 * A link between stories as the producer proposes it, in a step of its own after
 * the plan: the evidence is a sentence number per story, never free text, so code
 * checks it by lookup (`checkConnections`) and a link's own prose (its idea) is
 * dropped with it. Nothing about a link is written anywhere else.
 */
export const ConnectionProposal = z.object({
  kind: z.enum(CONNECTION_KINDS),
  storyIds: z.array(z.number().int()).describe('Two or more story IDs from the plan'),
  label: z.string().describe('What links them, in a few plain words, e.g. "price cuts"'),
  evidence: z
    .array(CitedSentence)
    .describe("For each listed story, the one sentence of that story's own material that shows the link"),
  idea: z.string().describe('What the link shows a listener and where the comparison stops, in one or two sentences'),
  close: z.boolean().describe('True for the one connection the show should close on; false for the rest'),
});
export type ConnectionProposal = z.infer<typeof ConnectionProposal>;

export const ConnectionProposals = z.object({
  connections: z.array(ConnectionProposal).describe('At most two; an empty list is a normal answer'),
});
export type ConnectionProposals = z.infer<typeof ConnectionProposals>;

/**
 * A link code has checked: every story's evidence is a sentence of its own
 * material, with the text filled in by code from the cited number. `sentence`
 * and `idea` are absent in plans stored before links were proposed separately.
 */
export const PlanConnection = z.object({
  kind: z.enum(CONNECTION_KINDS),
  storyIds: z.array(z.number().int()),
  label: z.string(),
  evidence: z.array(z.object({ storyId: z.number().int(), sentence: z.number().int().nullish(), quote: z.string() })),
  idea: z.string().nullish(),
});
export type PlanConnection = z.infer<typeof PlanConnection>;

export const EpisodePlan = z.object({
  coldOpen: z
    .string()
    .describe(
      'What the welcome tells the listener about the period in a sentence: the one concrete thing that makes it worth listening, not a list of every story',
    ),
  deep: z
    .array(
      z.object({
        storyId: z.number().int(),
        why: z.string().describe('Why this story earns depth today'),
        lead: z.string().describe('The host who brings this story'),
        topic: z
          .string()
          .nullish()
          .describe(
            "This story's subject in two to four plain words, as a listener would name it ('database defaults', 'chip exports')",
          ),
        tension: z.string().describe('What is surprising, unclear or arguable in it'),
        listenerQuestions: z
          .array(z.string())
          .describe(
            'Questions a senior engineer would ask that the material answers; at most one it cannot, starting with "open:"',
          ),
        explain: z.string().describe('The one term or concept worth explaining, or empty'),
        disagreement: z.string().describe('Where the other host pushes back or doubts, or empty'),
      }),
    )
    .describe('The stories discussed in depth, in running order'),
  brief: z
    .array(
      z.object({
        storyId: z.number().int(),
        point: z.string().describe('The one thing worth saying'),
        topic: z.string().nullish().describe("This story's subject in two to four plain words"),
        with: z
          .number()
          .int()
          .nullish()
          .describe(
            'The deep storyId this item is heard right after, when both are about the same subject; null for the quick round',
          ),
      }),
    )
    .describe('Stories mentioned in a line or two, in running order'),
  connections: z
    .array(PlanConnection)
    .nullish()
    .describe('Links between stories, as code checked them; empty when there are none'),
  /** Superseded by `connections`; kept so older stored plans still parse. Code empties it. */
  thread: z.string().nullish().describe('Leave empty; use connections'),
  callbacks: z.string().describe('A later moment that can refer back to something said earlier, or empty'),
  closing: z.object({
    strategy: z.enum(CLOSING_STRATEGIES),
    recap: z
      .string()
      .describe('The two or three stories worth recalling at the end, each in a few vivid words; never every story'),
    idea: z
      .string()
      .describe(
        'For thread: what a kept connection shows; for question: one tension inside a story or connection; for takeaway: one concrete thing to check',
      ),
  }),
});
export type EpisodePlan = z.infer<typeof EpisodePlan>;

/**
 * What the producer writes first: the plan with no links between stories. Every
 * note is about its own story, and the closing can only be a question or a
 * takeaway; a closing on a link comes from a kept connection (`close`), so prose
 * about a link the check drops is never written into the plan (2026-12-21).
 */
export const ProducerPlan = EpisodePlan.omit({ connections: true, thread: true }).extend({
  closing: z.object({
    strategy: z.enum(['question', 'takeaway']),
    recap: z
      .string()
      .describe('The two or three stories worth recalling at the end, each in a few vivid words; never every story'),
    idea: z
      .string()
      .describe('For question: one real tension inside one story; for takeaway: one concrete thing to check'),
  }),
});
export type ProducerPlan = z.infer<typeof ProducerPlan>;

/** The dialogue as the model writes it. Optional fields arrive as null from some models. */
export const ScriptDraft = z.object({
  title: z.string().min(1).describe('Episode title in the show language, concrete, no date'),
  description: z.string().min(1).describe('One or two sentences for the podcast app, in the show language'),
  segments: z
    .array(
      z.object({
        kind: z.enum(SEGMENT_KINDS),
        title: z.string().min(1).describe('Short chapter title in the show language'),
        storyId: z.number().int().nullish(),
        turns: z
          .array(
            z.object({
              speaker: z.string().min(1),
              kind: z.enum(TURN_KINDS),
              text: z.string().min(1),
              storyId: z.number().int().nullish(),
              style: z.string().nullish().describe('A few English words on delivery, only when it matters'),
            }),
          )
          .min(1),
      }),
    )
    .min(1),
});
export type ScriptDraft = z.infer<typeof ScriptDraft>;

/** The stored script: nulls dropped, whitespace trimmed, the language and date set by code. */
export function scriptFromDraft(draft: ScriptDraft, language: PodcastLanguage, date: string): EpisodeScript {
  const present = (id: number | null | undefined): { storyId?: number } =>
    typeof id === 'number' && id > 0 ? { storyId: id } : {};
  return {
    language,
    date,
    title: draft.title.trim(),
    description: draft.description.trim(),
    segments: draft.segments.map((segment) => ({
      kind: segment.kind,
      title: segment.title.trim(),
      // Only a story segment is about one story; elsewhere the turns say which.
      ...(segment.kind === 'story' ? present(segment.storyId) : {}),
      turns: segment.turns.map((turn) => ({
        speaker: turn.speaker.trim(),
        kind: turn.kind,
        text: turn.text.replace(/\s+/g, ' ').trim(),
        ...present(turn.storyId),
        ...(turn.style?.trim() ? { style: turn.style.trim() } : {}),
      })),
    })),
  };
}

export const CLAIM_BASES = ['material', 'general-knowledge', 'opinion-or-question', 'unsupported'] as const;

/**
 * The strict model check's answer. Field order is deliberate: the checker lists
 * the claims it found and what supports each before it states the violations. A
 * script passes when no claim is unsupported and there is no violation.
 */
export const ScriptVerdict = z.object({
  claims: z
    .array(
      z.object({
        turn: z.number().int(),
        claim: z.string().describe('One statement of fact the turn makes or assumes, in a few words'),
        basis: z.enum(CLAIM_BASES),
      }),
    )
    .describe('Every statement of fact in the script, turn by turn, including ones inside reactions and questions'),
  violations: z.array(
    z.object({
      turn: z.number().int().describe('The turn number'),
      quote: z.string().describe('The offending words, copied from the turn'),
      problem: z.string().describe('What rule they break, in one sentence'),
    }),
  ),
});
export type ScriptVerdict = z.infer<typeof ScriptVerdict>;

/** The verdict as feedback lines: stated violations, then unsupported claims no violation covers. */
export function verdictProblems(verdict: ScriptVerdict): string[] {
  const stated = verdict.violations.map((v) => `Turn ${v.turn}: "${v.quote}" — ${v.problem}`);
  const covered = new Set(verdict.violations.map((v) => v.turn));
  const unsupported = verdict.claims
    .filter((c) => c.basis === 'unsupported' && !covered.has(c.turn))
    .map((c) => `Turn ${c.turn}: "${c.claim}" — today's material does not support this.`);
  return [...stated, ...unsupported];
}

/**
 * Which parts of an existing script a surgical repair may touch. Anything outside
 * this target is preserved byte-for-byte so fixing one turn cannot introduce new
 * errors elsewhere in a 100-turn script (2026-12-02: episode-2026-12-01-zh).
 */
export interface ScriptRepairTarget {
  /** Sorted, unique 1-based flat turn numbers that may be edited or removed. */
  turns: number[];
  /** Whether the episode title was flagged. */
  metaTitle: boolean;
  /** Whether the episode description was flagged. */
  metaDescription: boolean;
  /** 0-based segment indices whose chapter title was flagged, or 'all' when a finding does not identify one. */
  metaSegments: number[] | 'all';
}

/** Header above earlier-draft rejections appended to current findings. Shared by producers and the parser. */
export const EARLIER_REJECTIONS_HEADER = 'Rejected in an earlier draft too; do not bring any of these back:';

/**
 * Parses feedback lines into a turn-scoped repair target for the findings
 * that name a specific turn or metadata field. Whole-show lines mixed into
 * the same feedback do not block the surgical patch: the patched script is
 * re-checked, and a remainder with no turn-scoped findings falls back to a
 * full rewrite on the next round. Returns null when no current finding is
 * turn-scoped, or when a finding names a turn outside the script.
 */
export function parseTargetedProblems(
  problems: string,
  turnCount: number,
  script?: EpisodeScript,
): ScriptRepairTarget | null {
  // Only the current check's findings are targets; earlier rejections appended
  // under "Rejected in an earlier draft too" are constraints, not current turns.
  const currentBlock =
    problems.split(new RegExp(`(?:^|\\n)\\s*${EARLIER_REJECTIONS_HEADER.split(';')[0]}[^\\n]*\\n?`, 'i'))[0] ?? '';
  const lines = currentBlock
    .split('\n')
    .map((line) =>
      line
        .trim()
        .replace(/^[-*•]\s+/, '')
        .trim(),
    )
    .filter((line) => line.length > 0);
  if (lines.length === 0) return null;

  const turns = new Set<number>();
  let metaTitle = false;
  let metaDescription = false;
  const metaSegmentSet = new Set<number>();
  let metaSegmentsAll = false;
  const allowAllMeta = () => {
    metaTitle = true;
    metaDescription = true;
    metaSegmentsAll = true;
  };
  // Scopes a quoted metadata text to the one field that holds it, when the
  // script is available and exactly one field matches; otherwise stays broad
  // only across the fields the finding could mean.
  const scopeQuotedMeta = (quoted: string | undefined, fallback: () => void) => {
    if (script && quoted) {
      const matches: Array<() => void> = [];
      if (script.title === quoted) matches.push(() => (metaTitle = true));
      if (script.description === quoted) matches.push(() => (metaDescription = true));
      script.segments.forEach((segment, i) => {
        if (segment.title === quoted) matches.push(() => metaSegmentSet.add(i));
      });
      if (matches.length === 1) {
        matches[0]?.();
        return;
      }
    }
    fallback();
  };

  for (const line of lines) {
    const turnMatch = /^Turn\s+(\d+)\b/i.exec(line);
    if (turnMatch) {
      const n = Number(turnMatch[1]);
      if (n === 0) {
        // Turn 0 findings quote the offending metadata text; scope to that
        // field when it can be identified, else allow all metadata.
        scopeQuotedMeta(/"([^"]+)"/.exec(line)?.[1], allowAllMeta);
      } else if (n >= 1 && n <= turnCount) {
        turns.add(n);
      } else {
        return null;
      }
      continue;
    }
    if (/^The title\b/i.test(line)) {
      metaTitle = true;
      continue;
    }
    if (/^The description\b/i.test(line)) {
      metaDescription = true;
      continue;
    }
    if (/^The chapter title\b/i.test(line)) {
      scopeQuotedMeta(/"([^"]+)"/.exec(line)?.[1], () => (metaSegmentsAll = true));
      continue;
    }
    if (/^Title or description\b/i.test(line)) {
      scopeQuotedMeta(/"([^"]+)"/.exec(line)?.[1], () => {
        metaTitle = true;
        metaDescription = true;
      });
    }
  }
  const hasMeta = metaTitle || metaDescription || metaSegmentsAll || metaSegmentSet.size > 0;
  if (turns.size === 0 && !hasMeta) return null;
  return {
    turns: [...turns].sort((a, b) => a - b),
    metaTitle,
    metaDescription,
    metaSegments: metaSegmentsAll ? 'all' : [...metaSegmentSet].sort((a, b) => a - b),
  };
}

/** Minimal structured patch returned by surgical script repair. */
export const ScriptPatch = z.object({
  title: z.string().min(1).nullish().describe('Replacement episode title, only when Turn 0 / title was flagged'),
  description: z
    .string()
    .min(1)
    .nullish()
    .describe('Replacement episode description, only when Turn 0 / description was flagged'),
  segmentTitles: z
    .array(
      z.object({
        segmentIndex: z.number().int().min(0),
        title: z.string().min(1),
      }),
    )
    .default([])
    .describe('Replacement chapter titles (0-based segmentIndex), only when Turn 0 / chapter title was flagged'),
  turns: z
    .array(
      z.object({
        turn: z.number().int().min(1).describe('1-based turn number to replace'),
        text: z
          .string()
          .describe('Replacement spoken text, or empty string to remove this turn when it is an unnecessary aside'),
        kind: z.enum(TURN_KINDS).nullish().describe('Optional updated kind'),
      }),
    )
    .default([])
    .describe('Replacements for flagged turns only; leave unflagged turns out'),
});
export type ScriptPatch = z.infer<typeof ScriptPatch>;

/**
 * Applies `patch` strictly within `target`. Unflagged turns and metadata are
 * guaranteed byte-for-byte identical; deleting a turn is ignored if it would
 * empty a segment or remove the show's signoff or sole closing reflection.
 */
export function applyScriptPatch(
  script: EpisodeScript,
  patch: ScriptPatch,
  target: ScriptRepairTarget,
): { script: EpisodeScript; changed: boolean; addressedAll: boolean } {
  const editable = new Set(target.turns);
  const turnEdits = new Map<number, { text: string; kind?: (typeof TURN_KINDS)[number] | null }>();
  for (const edit of patch.turns) {
    if (editable.has(edit.turn)) turnEdits.set(edit.turn, edit);
  }
  const segTitleEdits = new Map<number, string>();
  for (const st of patch.segmentTitles) {
    const clean = st.title.trim();
    if (clean && (target.metaSegments === 'all' || target.metaSegments.includes(st.segmentIndex))) {
      segTitleEdits.set(st.segmentIndex, clean);
    }
  }

  let changed = false;
  let metaChanged = false;
  let title = script.title;
  if (target.metaTitle && patch.title?.trim() && patch.title.trim() !== script.title) {
    title = patch.title.trim();
    changed = true;
    metaChanged = true;
  }
  let description = script.description;
  if (target.metaDescription && patch.description?.trim() && patch.description.trim() !== script.description) {
    description = patch.description.trim();
    changed = true;
    metaChanged = true;
  }

  const changedTurns = new Set<number>();
  let turnNum = 0;
  const segments = script.segments.map((segment, segmentIndex) => {
    let segTitle = segment.title;
    const editedTitle = segTitleEdits.get(segmentIndex);
    if (editedTitle && editedTitle !== segment.title) {
      segTitle = editedTitle;
      changed = true;
      metaChanged = true;
    }
    // Deletions and kind changes draw down the same budget: the close must
    // keep at least one reflect turn however many are edited in one patch.
    let remainingReflects = segment.kind === 'close' ? segment.turns.filter((t) => t.kind === 'reflect').length : 0;
    const proposed: typeof segment.turns = [];
    let segmentChanged = false;
    for (const turn of segment.turns) {
      turnNum++;
      const edit = turnEdits.get(turnNum);
      if (!edit) {
        proposed.push(turn);
        continue;
      }
      const nextText = edit.text.replace(/\s+/g, ' ').trim();
      if (nextText === '') {
        const keepRequired =
          turn.kind === 'signoff' || (segment.kind === 'close' && turn.kind === 'reflect' && remainingReflects <= 1);
        if (keepRequired) {
          proposed.push(turn);
        } else {
          if (turn.kind === 'reflect') remainingReflects--;
          segmentChanged = true;
          changedTurns.add(turnNum);
        }
        continue;
      }
      let nextKind = edit.kind ?? turn.kind;
      // A kind change must not strip the structure the deletion guard
      // protects: the signoff stays the signoff, and the close keeps a reflect.
      if (turn.kind === 'signoff' && nextKind !== 'signoff') nextKind = 'signoff';
      if (segment.kind === 'close' && turn.kind === 'reflect' && nextKind !== 'reflect') {
        if (remainingReflects <= 1) nextKind = 'reflect';
        else remainingReflects--;
      }
      if (nextText !== turn.text || nextKind !== turn.kind) {
        segmentChanged = true;
        changedTurns.add(turnNum);
      }
      proposed.push({ ...turn, text: nextText, kind: nextKind });
    }
    const nextTurns = proposed.length > 0 ? proposed : segment.turns;
    if (proposed.length > 0 && segmentChanged) changed = true;
    return { ...segment, title: segTitle, turns: nextTurns };
  });

  const hasMetaTarget =
    target.metaTitle || target.metaDescription || target.metaSegments === 'all' || target.metaSegments.length > 0;
  const addressedAll = target.turns.every((t) => changedTurns.has(t)) && (!hasMetaTarget || metaChanged);
  return { script: { ...script, title, description, segments }, changed, addressedAll };
}

/** How a segment follows the one before it, which decides what its transition may say. */
export type SegmentLink = 'first' | 'connected' | 'same-subject' | 'new-subject';

export interface RunningOrderItem {
  kind: 'story' | 'brief';
  storyIds: number[];
  /** For a story: the host who brings it. */
  lead?: string;
  topic?: string;
  /** Companion brief items follow their deep story; the rest form the quick round. */
  role: 'deep' | 'companion' | 'quick-round';
  link: SegmentLink;
}

const sameTopic = (a?: string | null, b?: string | null) =>
  Boolean(a?.trim() && b?.trim() && a.trim().toLowerCase() === b.trim().toLowerCase());

/**
 * The episode's running order as segments: each deep story, the brief items
 * that go with it right after it (`with`), then the quick round. Each segment
 * says how it follows the one before: through a kept connection, on the same
 * subject (the same topic, or a companion of its deep story), or as a new
 * subject. Code decides this, so a transition is only ever licensed by the
 * plan, never by the writer's sense that two stories feel alike.
 */
export function runningOrder(plan: Pick<EpisodePlan, 'deep' | 'brief' | 'connections'>): RunningOrderItem[] {
  const groups = (plan.connections ?? []).map((c) => c.storyIds);
  const connected = (a: number[], b: number[]) =>
    groups.some((g) => a.some((x) => g.includes(x)) && b.some((y) => g.includes(y)));
  const deepIds = new Set(plan.deep.map((d) => d.storyId));
  const companions = new Map<number, typeof plan.brief>();
  const quick: typeof plan.brief = [];
  for (const item of plan.brief) {
    const anchor = typeof item.with === 'number' && deepIds.has(item.with) ? item.with : undefined;
    if (anchor === undefined) quick.push(item);
    else companions.set(anchor, [...(companions.get(anchor) ?? []), item]);
  }
  const order: RunningOrderItem[] = [];
  const link = (ids: number[], topic: string | undefined, companion: boolean): SegmentLink => {
    const prev = order.at(-1);
    if (!prev) return 'first';
    if (connected(prev.storyIds, ids)) return 'connected';
    if (companion || sameTopic(prev.topic, topic)) return 'same-subject';
    return 'new-subject';
  };
  for (const d of plan.deep) {
    const topic = d.topic?.trim() || undefined;
    order.push({
      kind: 'story',
      storyIds: [d.storyId],
      lead: d.lead,
      ...(topic ? { topic } : {}),
      role: 'deep',
      link: link([d.storyId], topic, false),
    });
    for (const b of companions.get(d.storyId) ?? []) {
      const bTopic = b.topic?.trim() || topic;
      order.push({
        kind: 'brief',
        storyIds: [b.storyId],
        ...(bTopic ? { topic: bTopic } : {}),
        role: 'companion',
        link: link([b.storyId], bTopic, true),
      });
    }
  }
  if (quick.length > 0) {
    // The segment's link is heard on its first item, so an item connected to the
    // story before opens the round, and only that item's connection counts.
    const before = order.at(-1)?.storyIds ?? [];
    const opener = quick.findIndex((q) => connected(before, [q.storyId]));
    if (opener > 0) quick.unshift(...quick.splice(opener, 1));
    order.push({
      kind: 'brief',
      storyIds: quick.map((q) => q.storyId),
      role: 'quick-round',
      link: link(
        quick.slice(0, 1).map((q) => q.storyId),
        undefined,
        false,
      ),
    });
  }
  return order;
}
