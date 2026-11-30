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
