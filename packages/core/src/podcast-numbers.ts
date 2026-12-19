// Finds the numbers a piece of text states, written as digits, English words or
// Chinese numerals, so the podcast guard can require every spoken number to be
// one the day's stories state (design Section 4.4). Pure.

export interface NumberMention {
  value: number;
  /** The words as they appear in the text. */
  text: string;
  /**
   * False for numbers that are normal talk rather than claims ("one thing",
   * "the two of us", 一下, 三件事). They still count as stated when a source
   * contains them.
   */
  claim: boolean;
}

// ---- Digits ----------------------------------------------------------------

const DIGIT_SCALE: Record<string, number> = {
  thousand: 1e3,
  million: 1e6,
  billion: 1e9,
  trillion: 1e12,
  k: 1e3,
  K: 1e3,
  M: 1e6,
  B: 1e9,
  bn: 1e9,
  T: 1e12,
  百: 1e2,
  千: 1e3,
  万: 1e4,
  亿: 1e8,
  万亿: 1e12,
  千万: 1e7,
  百万: 1e6,
  十亿: 1e9,
  百亿: 1e10,
  千亿: 1e11,
};

const DIGITS =
  /(\d+(?:,\d{3})*(?:\.\d+)?)(?:(?:\s*-?\s*(thousand|million|billion|trillion)(?![a-z]))|(?:(k|K|M|B|T|bn)(?![A-Za-z0-9]))|(?:\s*[多余]?\s*(万亿|千亿|百亿|十亿|千万|百万|亿|万|千|百)))?/g;

// ---- English words ---------------------------------------------------------

const UNITS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
];
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALES: Record<string, number> = { thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 };
const ORDINALS = new Set([
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
  'tenth',
  'eleventh',
  'twelfth',
  'thirteenth',
  'fourteenth',
  'fifteenth',
  'sixteenth',
  'seventeenth',
  'eighteenth',
  'nineteenth',
  'twentieth',
  'thirtieth',
]);
/** What turns a small number into a claim: a measure that follows it. */
const EN_STRONG_UNIT = /^\s*-?\s*(?:%|percent|per cent|dollars?|bucks|times\b|x\b|-?fold)/i;
const EN_MEASURE =
  /^\s*-?\s*(?:seconds?|minutes?|hours?|days?|weeks?|months?|years?|gigabytes?|terabytes?|megabytes?|tokens|parameters|users|engineers|employees|points)\b/i;

interface Token {
  word: string;
  start: number;
  end: number;
}

function englishNumbers(text: string): NumberMention[] {
  const tokens: Token[] = [...text.matchAll(/[A-Za-z]+/g)].map((m) => ({
    word: m[0].toLowerCase(),
    start: m.index,
    end: m.index + m[0].length,
  }));
  const joined = (a: Token, b: Token) => /^[\s-]*$/.test(text.slice(a.end, b.start));
  const small = (w: string) => {
    const unit = UNITS.indexOf(w);
    if (unit >= 0) return { value: unit, kind: unit < 10 ? 'unit' : 'teen' };
    const ten = TENS.indexOf(w);
    return ten >= 0 ? { value: (ten + 2) * 10, kind: 'tens' } : undefined;
  };

  const found: { value: number; start: number; end: number }[] = [];
  let i = 0;
  while (i < tokens.length) {
    const first = tokens[i] as Token;
    const next = tokens[i + 1];
    const article =
      (first.word === 'a' || first.word === 'an') &&
      next !== undefined &&
      joined(first, next) &&
      (next.word === 'hundred' || next.word in SCALES);
    if (!article && !small(first.word)) {
      i++;
      continue;
    }
    let total = 0;
    let current = article ? 1 : 0;
    let last: string = article ? 'article' : 'start';
    let end = article ? first.end : first.start;
    let j = article ? i + 1 : i;
    let ordinal = false;
    for (; j < tokens.length; j++) {
      const token = tokens[j] as Token;
      const previous = tokens[j - 1];
      if (j > i && previous && !joined(previous, token)) break;
      const word = token.word;
      const n = small(word);
      if (ORDINALS.has(word) && last === 'tens') {
        // "twenty-seventh": a position or a date, not a count.
        ordinal = true;
        j++;
        break;
      }
      if (n) {
        const fits =
          n.kind === 'unit'
            ? ['start', 'tens', 'hundred', 'scale', 'and'].includes(last)
            : ['start', 'hundred', 'scale', 'and'].includes(last);
        if (!fits) break;
        current += n.value;
        last = n.kind;
      } else if (word === 'hundred' && ['unit', 'teen', 'tens', 'article'].includes(last)) {
        current = (current || 1) * 100;
        last = 'hundred';
      } else if (word in SCALES && last !== 'start' && last !== 'and') {
        total += (current || 1) * (SCALES[word] as number);
        current = 0;
        last = 'scale';
      } else if (word === 'and' && (last === 'hundred' || last === 'scale')) {
        const after = tokens[j + 1];
        if (!after || !small(after.word) || !joined(token, after)) break;
        last = 'and';
        continue;
      } else if (word === 'point' && ['unit', 'teen', 'tens', 'hundred'].includes(last)) {
        let decimals = '';
        let k = j + 1;
        for (; k < tokens.length; k++) {
          const digit = UNITS.indexOf((tokens[k] as Token).word);
          if (digit < 0 || digit > 9 || !joined(tokens[k - 1] as Token, tokens[k] as Token)) break;
          decimals += String(digit);
        }
        if (decimals === '') break;
        current += Number(`0.${decimals}`);
        end = (tokens[k - 1] as Token).end;
        last = 'decimal';
        j = k - 1;
        continue;
      } else {
        break;
      }
      end = token.end;
    }
    if (!ordinal) found.push({ value: total + current, start: first.start, end });
    i = Math.max(j, i + 1);
  }

  // "twenty twenty-six" is a year.
  for (let k = 0; k + 1 < found.length; k++) {
    const a = found[k] as (typeof found)[number];
    const b = found[k + 1] as (typeof found)[number];
    if (a.value === 20 && b.value >= 10 && b.value <= 99 && /^\s+$/.test(text.slice(a.end, b.start))) {
      found.splice(k, 2, { value: 2000 + b.value, start: a.start, end: b.end });
    }
  }

  return found.map(({ value, start, end }) => {
    const words = text.slice(start, end);
    const after = text.slice(end);
    const idiom = /^(?:a|one) hundred$/i.test(words) && /^\s*percent(?!\s+of)/i.test(after);
    const claim =
      !idiom &&
      (value > 10 ||
        !Number.isInteger(value) ||
        EN_STRONG_UNIT.test(after) ||
        (value > 2 && EN_MEASURE.test(after) && !/^\s*-?\s*(?:minutes?|seconds?)\s+(?:to|on|for)\b/i.test(after)));
    return { value, text: words, claim };
  });
}

// ---- Chinese numerals ------------------------------------------------------

const ZH_DIGIT: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};
const ZH_UNIT: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };

/** Words that contain numerals but state no number. */
const ZH_IDIOMS = [
  '通义千问',
  '千问',
  '百度',
  '百川',
  '千万别',
  '千万不要',
  '千万要',
  '万一',
  '万能',
  '万物',
  '万象',
  '万事',
  '十分',
  '十足',
  '百分百',
  '一五一十',
  '成千上万',
  '千方百计',
  '五花八门',
  '三番五次',
  '七嘴八舌',
  '乱七八糟',
  '五六',
  '七八',
  '百科',
  '一流',
  '二维',
  '三维',
  '四维',
  '三思',
  '九牛一毛',
  '十有八九',
  '半斤八两',
];

function parseChinese(run: string): number {
  const [integer = '', decimals] = run.split('点');
  let tail = 1;
  let fraction = decimals ?? '';
  if (fraction) {
    // "三点五亿": the scale after the decimals applies to the whole number.
    const scale = /[万亿]+$/.exec(fraction)?.[0] ?? '';
    fraction = fraction.slice(0, fraction.length - scale.length);
    for (const c of scale) tail *= c === '万' ? 1e4 : 1e8;
  }
  let total = 0;
  let section = 0;
  let digit = 0;
  let lastUnit = 0;
  const chars = [...integer];
  const onlyDigits = chars.every((c) => c in ZH_DIGIT);
  if (onlyDigits && chars.length > 1) {
    total = Number(chars.map((c) => ZH_DIGIT[c]).join(''));
  } else {
    chars.forEach((c, i) => {
      if (c in ZH_DIGIT) {
        digit = ZH_DIGIT[c] as number;
        // "三百五" is 350 and "一万二" is 12000.
        if (i === chars.length - 1 && lastUnit >= 100 && chars[i - 1] !== '零') {
          digit *= lastUnit / 10;
        }
      } else if (c in ZH_UNIT) {
        section += (digit || 1) * (ZH_UNIT[c] as number);
        lastUnit = ZH_UNIT[c] as number;
        digit = 0;
      } else if (c === '万') {
        total += (section + digit || 1) * 1e4;
        section = 0;
        digit = 0;
        lastUnit = 1e4;
      } else if (c === '亿') {
        total = (total + section + digit || 1) * 1e8;
        section = 0;
        digit = 0;
        lastUnit = 1e8;
      }
    });
    total += section + digit;
  }
  if (fraction) total += Number(`0.${[...fraction].map((c) => ZH_DIGIT[c] ?? 0).join('')}`);
  return total * tail;
}

function chineseNumbers(text: string): NumberMention[] {
  let rest = text;
  for (const idiom of ZH_IDIOMS) rest = rest.replaceAll(idiom, ' '.repeat(idiom.length));
  const mentions: NumberMention[] = [];
  const runs = /[零〇一二两三四五六七八九十百千万亿]+(?:点[零〇一二两三四五六七八九]+[万亿]*)?/g;
  for (const match of rest.matchAll(runs)) {
    const run = match[0];
    const before = rest.slice(0, match.index);
    const after = rest.slice(match.index + run.length);
    if (/第$/.test(before) || /(?:星期|礼拜|周)$/.test(before)) continue;
    // A bare magnitude is vague ("几百万", "上亿", "数千").
    if (/^[百千万亿]+$/.test(run)) continue;
    if (/[几数]$/.test(before)) continue;
    // "两三个", "三五天": an approximate range.
    if (run.length >= 2 && !run.includes('点') && [...run].every((c) => c in ZH_DIGIT) && !/[零〇]/.test(run)) {
      const [a = 0, b = 0] = [...run].map((c) => ZH_DIGIT[c] as number);
      if (run.length === 2 && b - a === 1) continue;
    }
    const value = parseChinese(run);
    if (!Number.isFinite(value)) continue;
    const percent = /百分之$/.test(before);
    const strong = /^\s*[多个]?(?:倍|%|美元|美金|元|块钱|折)/.test(after);
    const measure = /^\s*[多个]?(?:天|小时|分钟|秒|周|星期|个月|年)/.test(after);
    const claim =
      percent || value > 10 || !Number.isInteger(value) || strong || (value > 2 && measure && !/^分钟/.test(after));
    mentions.push({ value, text: run, claim });
  }
  return mentions;
}

const SUPERSCRIPT_MAP: Record<string, string> = {
  '⁰': '0',
  '¹': '1',
  '²': '2',
  '³': '3',
  '⁴': '4',
  '⁵': '5',
  '⁶': '6',
  '⁷': '7',
  '⁸': '8',
  '⁹': '9',
  '⁺': '+',
  '⁻': '-',
};

/**
 * Normalizes full-width digits while preserving Unicode superscript exponents
 * (including signed exponents and full-width bases, e.g. `10²⁶` → `10^26`,
 * `１０²⁶` → `10^26`, `10⁻²` → `10^-2`) instead of letting NFKC collapse them
 * into plain integers (`1026`).
 */
export function normalizeNumberText(text: string): string {
  const asciiDigits = text.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  const withCarets = asciiDigits.replace(
    /(\d)([⁺⁻]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+)/g,
    (_, base: string, exp: string) => `${base}^${[...exp].map((c) => SUPERSCRIPT_MAP[c] ?? c).join('')}`,
  );
  return withCarets.normalize('NFKC');
}

const POWERS = /(\d+(?:\.\d+)?)\^([+-]?\d+(?:\.\d+)?)/g;

/** Every number the text states, in no particular order. */
export function numberMentions(text: string): NumberMention[] {
  const mentions: NumberMention[] = [];
  // Voice markup is never spoken; full-width digits are normalized while superscript exponents stay `base^exp`.
  let rest = normalizeNumberText(text).replace(/<[^<>]{1,40}>/g, ' ');
  // Doubled numerals are words, not quantities: 两两互素 "pairwise coprime", 一一 "one by one".
  rest = rest.replace(/两两|一一/g, (idiom) => ' '.repeat(idiom.length));
  rest = rest.replace(POWERS, (whole: string, base: string, exp: string) => {
    const value = Number(base) ** Number(exp);
    // Unrepresentable exponents (e.g. 10^400 → Infinity) stay untouched so the
    // plain-digit pass still inspects their digits instead of dropping them.
    if (!Number.isFinite(value)) return whole;
    mentions.push({ value, text: whole, claim: true });
    return ' '.repeat(whole.length);
  });
  // A Chinese compound figure is one number: 1亿4577万 is 145,770,000, not 1亿 and 4577万.
  rest = rest.replace(/(\d+)\s*亿\s*(?:零\s*)?(\d{1,4})\s*万/g, (whole: string, yi: string, wan: string) => {
    mentions.push({ value: Number(yi) * 1e8 + Number(wan) * 1e4, text: whole.trim(), claim: true });
    return ' '.repeat(whole.length);
  });
  rest = rest.replace(DIGITS, (whole: string, digits: string, word?: string, letter?: string, zh?: string) => {
    const scale = DIGIT_SCALE[word ?? letter ?? zh ?? ''] ?? 1;
    const value = Number(digits.replaceAll(',', '')) * scale;
    mentions.push({ value, text: whole.trim(), claim: true });
    // Consumed, so the word passes do not read the scale a second time.
    return ' '.repeat(whole.length);
  });
  return [...mentions, ...englishNumbers(rest), ...chineseNumbers(rest)];
}

/** Equal up to floating-point noise from scaling ("4.5 billion" and "45亿"). */
export function sameNumber(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b), 1);
}

/**
 * The claimed numbers in `text` that no allowed value matches, as written.
 */
export function unsupportedNumbers(text: string, allowed: readonly number[]): string[] {
  return numberMentions(text)
    .filter((m) => m.claim && !allowed.some((v) => sameNumber(v, m.value)))
    .map((m) => m.text);
}

/**
 * Finds the next unclaimed standalone occurrence of `mention` in NFKC-normalized
 * `text`, ignoring substrings inside larger numbers or words ("5" in "15",
 * 五 in 十五, "one" in "someone").
 */
export function findMentionIndex(normalizedText: string, mention: string, taken: Set<number>): number {
  const standsAlone = (at: number): boolean => {
    const before = at > 0 ? (normalizedText[at - 1] as string) : '';
    const after = normalizedText[at + mention.length] ?? '';
    const first = mention[0] as string;
    if (/\d/.test(first)) {
      const afterTwo = normalizedText.slice(at + mention.length, at + mention.length + 2);
      return !/[\d.^]/.test(before) && !/^(?:\d|\.\d|\^)/.test(afterTwo);
    }
    if (/[A-Za-z]/.test(first)) return !/[A-Za-z]/.test(before) && !/[A-Za-z]/.test(after);
    return (
      !/[零〇一二两三四五六七八九十百千万亿点]/.test(before) && !/[零〇一二两三四五六七八九十百千万亿点]/.test(after)
    );
  };
  let at = normalizedText.indexOf(mention);
  while (at >= 0 && (taken.has(at) || !standsAlone(at))) at = normalizedText.indexOf(mention, at + 1);
  if (at >= 0) taken.add(at);
  return at;
}

const SNIPPET_RADIUS = 48;
const CLOSING_PUNCT = /["'”’)\]}》」』】]/;

/**
 * If `text[idx]` ends a sentence, returns the index immediately after the break
 * (including any attached closing quotes or brackets like `."` or `.)`);
 * otherwise returns `-1`. A period only breaks when followed by optional
 * closing punctuation and then whitespace or end-of-text — never inside
 * decimals (`3.6`, `1/36.8`), model versions (`GPT-6.2`, `A2.5B`), or dotted
 * names (`llama.cpp`).
 */
function sentenceBreakEnd(text: string, idx: number): number {
  const ch = text[idx];
  if (ch === '\n') return idx + 1;
  if (ch === '!' || ch === '?' || ch === '。' || ch === '！' || ch === '？' || ch === '.') {
    let end = idx + 1;
    while (end < text.length && CLOSING_PUNCT.test(text[end] as string)) end++;
    if (ch !== '.') return end;
    const after = text[end] ?? '';
    return after === '' || /\s/.test(after) ? end : -1;
  }
  return -1;
}

/** A short verbatim clause around `[at, at + length]` without splitting words, decimals, or crossing sentences. */
function localSnippet(text: string, at: number, length: number): string {
  const minLeft = Math.max(0, at - SNIPPET_RADIUS);
  let leftStart = minLeft;
  let hitLeftBreak = false;
  for (let i = at - 1; i >= minLeft; i--) {
    const breakEnd = sentenceBreakEnd(text, i);
    if (breakEnd >= 0) {
      leftStart = Math.min(breakEnd, at);
      hitLeftBreak = true;
      break;
    }
  }
  let left = text.slice(leftStart, at);
  // When truncated mid-window (not at a sentence boundary), drop any partial leading Latin/version token.
  if (!hitLeftBreak && leftStart > 0 && /^[A-Za-z0-9.]/.test(left)) {
    left = left.replace(/^[A-Za-z0-9'.-]+\s*/, '');
  }
  const end = at + length;
  const maxRight = Math.min(text.length, end + SNIPPET_RADIUS);
  let rightEnd = maxRight;
  let hitRightBreak = false;
  for (let i = end; i < maxRight; i++) {
    const breakEnd = sentenceBreakEnd(text, i);
    if (breakEnd >= 0) {
      rightEnd = breakEnd;
      hitRightBreak = true;
      break;
    }
  }
  let right = text.slice(end, rightEnd);
  if (!hitRightBreak && rightEnd < text.length && /[A-Za-z0-9.]$/.test(right)) {
    right = right.replace(/\s*[A-Za-z0-9'.-]+$/, '');
  }
  return `${left}${text.slice(at, end)}${right}`.replace(/\s+/g, ' ').trim();
}

const MONTH_WORD =
  /(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?/i;
const YEAR_MONTH_BEFORE = new RegExp(`\\b${MONTH_WORD.source}(?:\\s+\\d{1,2}(?:st|nd|rd|th)?,?)?\\s+$`, 'i');
const YEAR_CUE_BEFORE =
  /(?:\b(?:in|by|since|until|before|after|during|through|late|early|end|mid|fiscal|fy|q[1-4]|h[12]|spring|summer|fall|autumn|winter)(?:\s+(?:most|the\s+end|the\s+start|the\s+beginning|the\s+middle|the\s+rest|all|part|(?:the\s+)?(?:first|second|1st|2nd)\s+half)\s+of|\s+(?:spring|summer|fall|autumn|winter))?[\s-]+|(?:于|到|至|截至|在)\s*|\(\s*)$/i;
const YEAR_EVENT_AFTER =
  /(?:\b(?:[a-z]*forum|conference|summit|[a-z]*expo|symposium|report|edition|award|awards|olympiad|benchmark)\b|大会|论坛|峰会|榜单|报告|博览会)/i;
const YEAR_COUNT_UNIT_AFTER =
  /^\s*(?:%|x\b|dollars?|euros?|usd|cars?|vehicles?|employees?|workers?|users?|units?|items?|models?|teams?|people|engineers?|tokens?|tons?|params?|parameters?|hours?|days?|weeks?|months?|years?|ms|gb|mb|tb|元|美元|美金|人|家|台|辆|个|位|名|次|倍|吨)/i;

/**
 * True when `mention` at `at` is a calendar month or day-of-month (`December 3`,
 * `15th October`, `12月3日`, `January 4, 2027`) rather than a bounded quantity.
 */
function isCalendarDatePart(text: string, at: number, mention: string, value: number): boolean {
  if (!Number.isInteger(value) || value < 1 || value > 31 || !/^\d{1,2}$/.test(mention)) return false;
  const before = text.slice(Math.max(0, at - 20), at);
  const after = text.slice(at + mention.length, at + mention.length + 20);
  if (value <= 12 && /^\s*月/.test(after)) return true;
  if (/^\s*[日号]/.test(after)) return true;
  if (new RegExp(`\\b${MONTH_WORD.source}\\s+$`, 'i').test(before)) return true;
  if (new RegExp(`^(?:st|nd|rd|th)?\\s+${MONTH_WORD.source}\\b`, 'i').test(after)) return true;
  return false;
}

/**
 * True when `mention` at `at` is a calendar year (e.g. `in 2027`, `summer 2026`,
 * `October 2026`, `2026年`, `2026 Forum`) rather than a count (`2000 cars`,
 * `1900 employees`).
 */
export function isStandaloneYear(text: string, at: number, mention: string, value: number): boolean {
  if (!Number.isInteger(value) || value < 1900 || value > 2100 || !/^\d{4}$/.test(mention)) return false;
  const before = text.slice(Math.max(0, at - 36), at);
  const after = text.slice(at + mention.length, at + mention.length + 32);
  if (/^\s*年/.test(after)) return true;
  if (YEAR_COUNT_UNIT_AFTER.test(after)) return false;
  if (YEAR_MONTH_BEFORE.test(before) || YEAR_CUE_BEFORE.test(before)) return true;
  if (YEAR_EVENT_AFTER.test(after)) return true;
  if (/^['’]s\b/.test(after)) return true;
  // Year ranges such as 2025-2027 or 1999/2001.
  if (/(?:19|20)\d{2}\s*[-/–—]\s*$/.test(before) || /^\s*[-/–—]\s*(?:19|20)\d{2}\b/.test(after)) return true;
  return false;
}

const CURRENCY_PREFIX = /(?:^|[^A-Za-z])(?:USD|RMB|CNY|EUR|GBP|JPY|HKD|CAD|AUD)$/i;
const BOUND_SEGMENTS = new Set([
  'sub',
  'pre',
  'post',
  'mid',
  'non',
  'over',
  'under',
  'above',
  'below',
  'up',
  'to',
  'less',
  'more',
  'than',
  'at',
  'least',
  'most',
  'near',
  'nearly',
  'about',
  'around',
  'roughly',
  'almost',
  'approximately',
  'top',
  'low',
  'high',
  'plus',
]);
const PURE_NUMERIC_SEGMENT = /^\d+(?:\.\d+)?(?:[kKmMbBtT%]|bn)?$/;

/**
 * True when `mention` at `at` is embedded inside a model or product identifier
 * (`MiniCPM5-15B-A2.5B`, `Llama-3.1-8B`, `Qwen2.5-72B`, `Claude-4.5-200K`,
 * `Northwind-6.2`, `GPT-6.2`, `V4.1`, `GB200`) rather than a standalone or
 * hyphenated quantity (`30B`, `sub-1T`, `less-than-30`, `up-to-30`, `250-ton`,
 * `20-30%`).
 */
export function isModelIdToken(text: string, at: number, mention: string): boolean {
  // Dimension/generation labels (`2D`, `3D`, `4D`, `5G`, `6G`) are not quantities.
  if (/^\d$/.test(mention) && /^[DG](?![A-Za-z0-9])/.test(text.slice(at + mention.length))) return true;
  // Directly attached to a preceding letter (`GB200`, `V4.1`, `A2.5B`, `Qwen4`),
  // except currency codes like `USD30M`.
  const beforeChar = at > 0 ? (text[at - 1] as string) : '';
  if (/[A-Za-z]/.test(beforeChar)) {
    const beforeSlice = text.slice(Math.max(0, at - 6), at);
    if (!CURRENCY_PREFIX.test(beforeSlice)) return true;
  }

  // Extract the full contiguous hyphenated token around `[at, at + mention.length]`.
  let tokStart = at;
  while (tokStart > 0) {
    const ch = text[tokStart - 1] as string;
    if (/[A-Za-z0-9-]/.test(ch) || (ch === '.' && tokStart >= 2 && /[A-Za-z0-9]/.test(text[tokStart - 2] as string))) {
      tokStart--;
    } else {
      break;
    }
  }
  let tokEnd = at + mention.length;
  while (tokEnd < text.length) {
    const ch = text[tokEnd] as string;
    if (
      /[A-Za-z0-9-]/.test(ch) ||
      (ch === '.' && tokEnd + 1 < text.length && /[A-Za-z0-9]/.test(text[tokEnd + 1] as string))
    ) {
      tokEnd++;
    } else {
      break;
    }
  }
  const token = text.slice(tokStart, tokEnd);
  if (!token.includes('-')) return false;

  const prefixText = text.slice(tokStart, at);
  const suffixText = text.slice(at + mention.length, tokEnd);
  const prefixSegments = prefixText.endsWith('-') ? prefixText.slice(0, -1).split('-').filter(Boolean) : [];
  const suffixSegments = suffixText.startsWith('-') ? suffixText.slice(1).split('-').filter(Boolean) : [];

  // Every segment before the mention must be a bound word (or a pure numeric
  // range start like `20` in `20-30`, provided there are no non-bound words
  // earlier in the chain — e.g. `Llama-3.1-8B` has `Llama` before `3.1`).
  for (const seg of prefixSegments) {
    if (BOUND_SEGMENTS.has(seg.toLowerCase())) continue;
    if (PURE_NUMERIC_SEGMENT.test(seg) && prefixSegments.length === 1) continue;
    return true;
  }
  // Every segment after the mention must be a plain lowercase unit/adjective
  // word (`250-ton`, `18-layer`) or a pure numeric range end (`20-30`), never
  // an uppercase/alphanumeric model tag (`8B`, `72B`, `A2.5B`, `Instruct`).
  for (const seg of suffixSegments) {
    if (/^[a-z]+$/.test(seg)) continue;
    if (PURE_NUMERIC_SEGMENT.test(seg) && suffixSegments.length === 1 && prefixSegments.length === 0) continue;
    return true;
  }
  return false;
}

/**
 * Deterministic side-by-side context pairs for every claimed quantity appearing
 * in `claims` that matches a numeric value in `sources`. Excludes calendar
 * years and model/product IDs on both sides so the checker focuses on real
 * quantities.
 */
export function numberContextLines(
  claims: readonly { label: string; text: string }[],
  sources: readonly string[],
  matchValue: (claim: { value: number; text: string }, source: { value: number; text: string }) => boolean = (a, b) =>
    sameNumber(a.value, b.value),
): string[] {
  const sourceSnippets: { value: number; text: string; snippet: string }[] = [];
  for (const raw of sources) {
    if (!raw) continue;
    const text = normalizeNumberText(raw).replace(/\s+/g, ' ');
    const taken = new Set<number>();
    for (const m of numberMentions(text)) {
      const at = findMentionIndex(text, m.text, taken);
      if (at < 0) continue;
      if (
        isStandaloneYear(text, at, m.text, m.value) ||
        isCalendarDatePart(text, at, m.text, m.value) ||
        isModelIdToken(text, at, m.text)
      ) {
        continue;
      }
      const snippet = localSnippet(text, at, m.text.length);
      if (!sourceSnippets.some((s) => sameNumber(s.value, m.value) && s.snippet === snippet)) {
        sourceSnippets.push({ value: m.value, text: m.text, snippet });
      }
    }
  }

  const groups: { value: number; display: string; entries: { label: string; snippet: string }[] }[] = [];
  for (const { label, text: raw } of claims) {
    if (!raw) continue;
    const text = normalizeNumberText(raw)
      .replace(/<[^<>]{1,40}>/g, ' ')
      .replaceAll('|', ' ')
      .replace(/\s+/g, ' ');
    const taken = new Set<number>();
    for (const m of numberMentions(text)) {
      const at = findMentionIndex(text, m.text, taken);
      if (!m.claim || at < 0) continue;
      if (
        isStandaloneYear(text, at, m.text, m.value) ||
        isCalendarDatePart(text, at, m.text, m.value) ||
        isModelIdToken(text, at, m.text)
      ) {
        continue;
      }
      const snippet = localSnippet(text, at, m.text.length);
      let group = groups.find((g) => sameNumber(g.value, m.value));
      if (!group) {
        group = { value: m.value, display: m.text, entries: [] };
        groups.push(group);
      }
      if (!group.entries.some((e) => e.label === label && e.snippet === snippet)) {
        group.entries.push({ label, snippet });
      }
    }
  }

  const lines: string[] = [];
  for (const group of groups) {
    const matchedSources = sourceSnippets
      .filter((s) => matchValue({ value: group.value, text: group.display }, { value: s.value, text: s.text }))
      .map((s) => s.snippet)
      .slice(0, 3);
    // Only surface paired numbers that exist in sources; invented figures (>10)
    // are already caught deterministically by unsupportedNumbers / summaryNumberProblems.
    if (matchedSources.length === 0) continue;
    lines.push(`- ${group.display}:`);
    for (const entry of group.entries.slice(0, 4)) {
      lines.push(`  ${entry.label}: "${entry.snippet}"`);
    }
    lines.push(`  Sources: ${matchedSources.map((s) => `"${s}"`).join(' | ')}`);
  }
  return lines;
}
