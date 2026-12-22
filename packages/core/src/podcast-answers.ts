// Whether each question in a script gets its own answer. The checker prompt had
// said "a dodge is a violation" since 2026-12-21, one rule among a dozen it was
// free to stay silent on, and the first English weekly script to pass had about
// five replies in fifteen that left the question open (2026-12-22). So the
// questions are found by code, the model must return one entry for each with the
// words that answer it, and code looks those words up in the reply.
import { z } from 'zod';
import type { EpisodeScript, PodcastLanguage } from './episode.ts';
import { isQuestion } from './podcast-guards.ts';
import { speechUnits } from './podcast-text.ts';

export interface QuestionPair {
  /** 1-based flat turn number of the question; the reply is the next turn. */
  turn: number;
  segment: string;
  asker: string;
  question: string;
  replier: string;
  reply: string;
}

/** Every question put to the other host, with the turn that has to answer it. */
export function questionPairs(script: EpisodeScript): QuestionPair[] {
  const pairs: QuestionPair[] = [];
  let n = 0;
  for (const segment of script.segments) {
    segment.turns.forEach((turn, i) => {
      n++;
      const next = segment.turns[i + 1];
      // The close may end on a thought for the listener; a missing reply is the deterministic guard's finding.
      if (segment.kind === 'close' || !next || next.speaker === turn.speaker || !isQuestion(turn.text)) return;
      pairs.push({
        turn: n,
        segment: segment.title,
        asker: turn.speaker,
        question: turn.text,
        replier: next.speaker,
        reply: next.text,
      });
    });
  }
  return pairs;
}

/** The verdict for these questions: an answer that leaves one of them out is not valid, so no question goes unjudged. */
export function answerVerdictFor(pairs: readonly QuestionPair[]) {
  return z
    .object({
      answers: z.array(
        z.object({
          turn: z.number().int().describe("The question's turn number"),
          asks: z.string().describe('What exactly the question asks for, in a few words'),
          answer: z
            .string()
            .describe('The words copied from the reply that give exactly that, or "" when the reply does not give it'),
        }),
      ),
    })
    .refine((v) => pairs.every((p) => v.answers.some((a) => a.turn === p.turn)), {
      message: 'Every listed question needs an entry in "answers"',
    });
}
export type AnswerVerdict = z.infer<ReturnType<typeof answerVerdictFor>>;

/** The most a reply may say before its answer begins: a short lead-in, not a sentence of context. */
export const MAX_ANSWER_LEAD: Record<PodcastLanguage, number> = { en: 10, zh: 16 };

/** Letters and digits only, lower-cased, each with its place in the original text. */
function plain(text: string): { chars: string; at: number[] } {
  const spoken = text.replace(/<[^<>]*>|\|[^|]*\|/g, (tag) => ' '.repeat(tag.length));
  let chars = '';
  const at: number[] = [];
  for (const m of spoken.matchAll(/[\p{L}\p{N}]/gu)) {
    const lower = m[0].toLowerCase();
    for (let i = 0; i < lower.length; i++) at.push(m.index);
    chars += lower;
  }
  return { chars, at };
}

/** One finding per reply that does not answer its question, or that answers only after a preamble. */
export function answerProblems(
  pairs: readonly QuestionPair[],
  verdict: AnswerVerdict,
  language: PodcastLanguage,
): string[] {
  const problems: string[] = [];
  for (const pair of pairs) {
    const entry = verdict.answers.find((a) => a.turn === pair.turn);
    if (!entry) continue;
    const asks = entry.asks.replace(/["“”]/g, '').trim();
    const reply = plain(pair.reply);
    const answer = plain(entry.answer).chars;
    const found = answer === '' ? -1 : reply.chars.indexOf(answer);
    if (found < 0) {
      problems.push(
        `Turn ${pair.turn + 1}: does not answer turn ${pair.turn}, which asks: ${asks}. Say that first, in the opening words, then add the context; if the material does not give it, open with this host's own guess about exactly that ('My guess is'), never with a claim that nobody has said.`,
      );
      continue;
    }
    const lead = speechUnits(pair.reply.slice(0, reply.at[found]), language);
    if (lead > MAX_ANSWER_LEAD[language]) {
      problems.push(
        `Turn ${pair.turn + 1}: answers turn ${pair.turn} only after ${lead} ${language === 'en' ? 'words' : '字'} of context. It asks: ${asks}. Move the answer to the opening words and let the context follow.`,
      );
    }
  }
  return problems;
}
