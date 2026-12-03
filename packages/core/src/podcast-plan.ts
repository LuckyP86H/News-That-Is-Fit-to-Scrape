// The two structured answers the script model gives: first the producer's plan,
// then the dialogue. Pure.
import { z } from 'zod';
import { type EpisodeScript, type PodcastLanguage, SEGMENT_KINDS, TURN_KINDS } from './episode.ts';

export const CLOSING_STRATEGIES = ['thread', 'question', 'takeaway'] as const;
export type ClosingStrategy = (typeof CLOSING_STRATEGIES)[number];

export const EpisodePlan = z.object({
  coldOpen: z.string().describe('The one concrete detail the show opens on, and why it hooks a software engineer'),
  deep: z
    .array(
      z.object({
        storyId: z.number().int(),
        why: z.string().describe('Why this story earns depth today'),
        lead: z.string().describe('The host who brings this story'),
        tension: z.string().describe('What is surprising, unclear or arguable in it'),
        listenerQuestions: z
          .array(z.string())
          .describe('Questions a senior engineer would ask; say which ones the material cannot answer'),
        explain: z.string().describe('The one term or concept worth explaining, or empty'),
        disagreement: z.string().describe('Where the other host pushes back or doubts, or empty'),
      }),
    )
    .describe('The stories discussed in depth, in running order'),
  brief: z
    .array(z.object({ storyId: z.number().int(), point: z.string().describe('The one thing worth saying') }))
    .describe('Stories mentioned in a line or two, in running order'),
  thread: z.string().describe('A thread that really connects two or more of the stories, or empty if none does'),
  callbacks: z.string().describe('A later moment that can refer back to something said earlier, or empty'),
  closing: z.object({
    strategy: z.enum(CLOSING_STRATEGIES),
    recap: z.string().describe('The one-breath recap of what mattered today'),
    idea: z.string().describe('The synthesis, open question or takeaway to end on'),
  }),
});
export type EpisodePlan = z.infer<typeof EpisodePlan>;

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
  /** Whether episode title, description, or chapter titles were flagged (Turn 0). */
  allowMeta: boolean;
}

/**
 * Parses feedback lines into a turn-scoped repair target when every current
 * finding names a specific turn or metadata field. Returns null for whole-show
 * or structural problems (length, balance, missing segment, repeated openers),
 * which still need a full rewrite.
 */
export function parseTargetedProblems(problems: string, turnCount: number): ScriptRepairTarget | null {
  // Only the current check's findings are targets; earlier rejections appended
  // under "Rejected in an earlier draft too" are constraints, not current turns.
  const currentBlock = problems.split(/\n\s*Rejected in an earlier draft too[^\n]*\n?/i)[0] ?? '';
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
  let allowMeta = false;
  for (const line of lines) {
    const turnMatch = /^Turn\s+(\d+)\b/i.exec(line);
    if (turnMatch) {
      const n = Number(turnMatch[1]);
      if (n === 0) {
        allowMeta = true;
      } else if (n >= 1 && n <= turnCount) {
        turns.add(n);
      } else {
        return null;
      }
      continue;
    }
    if (/^(?:Title or description|The title|The description|The chapter title)\b/i.test(line)) {
      allowMeta = true;
      continue;
    }
    return null;
  }
  if (turns.size === 0 && !allowMeta) return null;
  return { turns: [...turns].sort((a, b) => a - b), allowMeta };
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
): { script: EpisodeScript; changed: boolean } {
  const editable = new Set(target.turns);
  const turnEdits = new Map<number, { text: string; kind?: (typeof TURN_KINDS)[number] | null }>();
  for (const edit of patch.turns) {
    if (editable.has(edit.turn)) turnEdits.set(edit.turn, edit);
  }
  const segTitleEdits = new Map<number, string>();
  if (target.allowMeta) {
    for (const st of patch.segmentTitles) {
      const clean = st.title.trim();
      if (clean) segTitleEdits.set(st.segmentIndex, clean);
    }
  }

  let changed = false;
  let title = script.title;
  if (target.allowMeta && patch.title?.trim() && patch.title.trim() !== script.title) {
    title = patch.title.trim();
    changed = true;
  }
  let description = script.description;
  if (target.allowMeta && patch.description?.trim() && patch.description.trim() !== script.description) {
    description = patch.description.trim();
    changed = true;
  }

  let turnNum = 0;
  const segments = script.segments.map((segment, segmentIndex) => {
    let segTitle = segment.title;
    const editedTitle = segTitleEdits.get(segmentIndex);
    if (editedTitle && editedTitle !== segment.title) {
      segTitle = editedTitle;
      changed = true;
    }
    const reflectCount = segment.kind === 'close' ? segment.turns.filter((t) => t.kind === 'reflect').length : 0;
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
          turn.kind === 'signoff' || (segment.kind === 'close' && turn.kind === 'reflect' && reflectCount <= 1);
        if (keepRequired) {
          proposed.push(turn);
        } else {
          segmentChanged = true;
        }
        continue;
      }
      const nextKind = edit.kind ?? turn.kind;
      if (nextText !== turn.text || nextKind !== turn.kind) segmentChanged = true;
      proposed.push({ ...turn, text: nextText, kind: nextKind });
    }
    const nextTurns = proposed.length > 0 ? proposed : segment.turns;
    if (proposed.length > 0 && segmentChanged) changed = true;
    return { ...segment, title: segTitle, turns: nextTurns };
  });

  return { script: { ...script, title, description, segments }, changed };
}
