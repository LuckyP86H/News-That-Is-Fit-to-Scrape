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
    .refine(
      (v) =>
        v.answers.length === pairs.length &&
        pairs.every((p) => v.answers.filter((a) => a.turn === p.turn).length === 1) &&
        v.answers.every((a) => a.asks.trim() !== ''),
      { message: 'Exactly one entry per listed question, each saying what it asks' },
    );
}
export type AnswerVerdict = z.infer<ReturnType<typeof answerVerdictFor>>;

/** The most a reply may say before its answer begins: a short lead-in, not a sentence of context. */
export const MAX_ANSWER_LEAD: Record<PodcastLanguage, number> = { en: 10, zh: 16 };

/** Letters and digits only, lower-cased, each with its place in the original text and whether a word starts/ends there. */
function plain(text: string): { chars: string; at: number[]; startsWord: boolean[]; endsWord: boolean[] } {
  const spoken = text.replace(/<[^<>]*>|\|[^|]*\|/g, (tag) => ' '.repeat(tag.length));
  let chars = '';
  const at: number[] = [];
  const startsWord: boolean[] = [];
  const endsWord: boolean[] = [];
  for (const m of spoken.matchAll(/[\p{L}\p{N}]/gu)) {
    const lower = m[0].toLowerCase();
    const before = spoken[m.index - 1];
    const after = spoken[m.index + m[0].length];
    for (let i = 0; i < lower.length; i++) {
      at.push(m.index);
      startsWord.push(i === 0 && (before === undefined || !/[\p{L}\p{N}]/u.test(before)));
      endsWord.push(i === lower.length - 1 && (after === undefined || !/[\p{L}\p{N}]/u.test(after)));
    }
    chars += lower;
  }
  return { chars, at, startsWord, endsWord };
}

const sentenceEnds = (text: string): number => text.match(/[.!?](?=\s)|[。！？]/g)?.length ?? 0;

/**
 * Where the quoted answer starts in the reply, or -1. English matches on word
 * boundaries, so "no" is not found inside "Northwind" and "yes" not inside
 * "Yesterday"; a match may not hide a sentence end the reply has and the quote
 * leaves out ("North. Wind" is not "Northwind"). An answer copied with its own
 * stops ("$5.50", "U.S. states", "Yes. All four.") is found. Mandarin has no word
 * spaces to align to, so its quote is a plain substring.
 */
function answerAt(replyText: string, answerText: string, language: PodcastLanguage): number {
  const reply = plain(replyText);
  const answer = plain(answerText).chars;
  if (answer === '') return -1;
  for (let from = 0; ; ) {
    const found = reply.chars.indexOf(answer, from);
    if (found < 0) return -1;
    const end = found + answer.length - 1;
    const span = replyText.slice(reply.at[found], (reply.at[end] as number) + 1);
    const crosses = sentenceEnds(span) > sentenceEnds(answerText);
    const bounded = language !== 'en' || (reply.startsWord[found] && reply.endsWord[end]);
    if (!crosses && bounded) return reply.at[found] as number;
    from = found + 1;
  }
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
    const found = answerAt(pair.reply, entry.answer, language);
    if (found < 0) {
      const guess = language === 'zh' ? '我猜' : 'My guess is';
      problems.push(
        `Turn ${pair.turn + 1}: does not answer turn ${pair.turn}, which asks: ${asks}. Say that first, in the opening words, then add the context; if the material does not give it, open with this host's own guess about exactly that ('${guess}'), never with a claim that nobody has said.`,
      );
      continue;
    }
    // The other host's backchannel is overlapped, not the replier's lead-in.
    const lead = speechUnits(pair.reply.slice(0, found).replace(/\|[^|]*\|/g, ' '), language);
    if (lead > MAX_ANSWER_LEAD[language]) {
      problems.push(
        `Turn ${pair.turn + 1}: answers turn ${pair.turn} only after ${lead} ${language === 'en' ? 'words' : '字'} of context. It asks: ${asks}. Move the answer to the opening words and let the context follow.`,
      );
    }
  }
  return problems;
}
