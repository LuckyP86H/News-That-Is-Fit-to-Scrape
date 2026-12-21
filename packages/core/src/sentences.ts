// Sentence ends in a summary, read from the shape of the text alone: which mark
// ends it, what follows, and the shape of the word before a full stop. No list of
// abbreviations or names: a word list only grows with each miss (docs/recurring-errors.md
// row 17). Where the shape is ambiguous ("in the U.S. Navy", "said Li. The"), the
// rule keeps the two pieces together, so its usual mistake makes a sentence longer
// rather than leaving a fragment such as "Mr." (Intl.Segmenter splits at every one of
// those full stops). A longer abbreviation before a capital ("Prof. Kim") still splits.
// Pure.

const isUpper = (ch: string): boolean => ch !== ch.toLowerCase() && ch === ch.toUpperCase();
const isLetter = (ch: string): boolean => ch.toLowerCase() !== ch.toUpperCase();
const isHan = (ch: string): boolean => /\p{Script=Han}/u.test(ch);
const isSpace = (ch: string): boolean => /\s/u.test(ch);
/** Marks that end a sentence wherever they stand (a full stop is decided by `endsAt`). */
const isTerminal = (ch: string): boolean => '。！？!?'.includes(ch);
/** Closing quotes and brackets that belong to the sentence they follow. */
const isCloser = (ch: string): boolean => `"'”’）)」』》〉】〕]`.includes(ch);
const isOpener = (ch: string): boolean => `"'“‘（(「『《〈【〔[`.includes(ch);

/**
 * True when the full stop at `dot` ends a sentence. The next word must start like a
 * sentence (a capital, a Han character, or an opening quote before one; not a digit,
 * as in "Sept. 9" or "No. 1"), and the word before must not be shaped like an
 * abbreviation: dotted ("U.S.", "e.g.") or a capitalised word of at most three
 * letters ("Mr.", "Inc.", "Jan.", "B."). A run of capitals ("AI.", "IBM.") is an
 * acronym, and acronyms take no full stop. A dotted word ending in a digit is a
 * number or version ("3.5.", "$5.00.", "GPT-4.5."), and the sentence ends there.
 */
function endsAt(text: string, dot: number): boolean {
  let after = dot + 1;
  while (after < text.length && isCloser(text[after] as string)) after++;
  if (after >= text.length) return true;
  if (!isSpace(text[after] as string)) return false;
  while (after < text.length && isSpace(text[after] as string)) after++;
  if (after >= text.length) return true;
  let next = text[after] as string;
  if (isOpener(next) && after + 1 < text.length) next = text[after + 1] as string;
  if (!isUpper(next) && !isHan(next)) return false;

  let start = dot;
  while (start > 0 && !isSpace(text[start - 1] as string)) start--;
  const word = text.slice(start, dot).replace(/^\p{P}+/u, '');
  if (word.includes('.')) return /\d$/.test(word);
  const letters = [...word].filter(isLetter);
  if (letters.length !== [...word].length || letters.length === 0) return true; // "4.", "GPT-4.", "3%."
  const capitalised = isUpper(letters[0] as string) && letters.slice(1).every((ch) => !isUpper(ch));
  return !(capitalised && letters.length <= 3);
}

/** Where each sentence of `text` ends: the offset just past its mark and any closing quote. */
function sentenceEnds(text: string): number[] {
  const ends: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    // A line break ends a sentence too: an excerpt's title or list item has no mark.
    if (ch === '\n' || ch === '\u2029') {
      ends.push(i + 1);
      continue;
    }
    if (!(isTerminal(ch) || (ch === '.' && endsAt(text, i)))) continue;
    let end = i + 1;
    while (end < text.length && (isTerminal(text[end] as string) || isCloser(text[end] as string))) end++;
    ends.push(end);
    i = end - 1;
  }
  return ends;
}

/** The sentences of `text`, in order, each trimmed; text with no sentence end is one sentence. */
export function sentences(text: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (const end of [...sentenceEnds(text), text.length]) {
    const sentence = text.slice(from, end).trim();
    if (sentence !== '') out.push(sentence);
    from = end;
  }
  return out;
}

/**
 * `text` cut after its first sentence: `first` trimmed, `rest` exactly as written
 * (with its leading space in English, none in Chinese), so `first + rest` reads as
 * the trimmed original. `rest` is empty for a one-sentence text.
 */
export function splitFirstSentence(text: string): { first: string; rest: string } {
  const trimmed = text.trim();
  const end = sentenceEnds(trimmed).find((e) => trimmed.slice(0, e).trim() !== '') ?? trimmed.length;
  return { first: trimmed.slice(0, end), rest: trimmed.slice(end).trimEnd() };
}

/** The first sentence of `text` (the whole text when it has one sentence or none). */
export const firstSentence = (text: string): string => splitFirstSentence(text).first;
