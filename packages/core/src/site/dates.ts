// Edition dates are calendar days (America/Toronto), already resolved when the
// edition was made. They are formatted straight from the YYYY-MM-DD string:
// the weekday is computed in UTC, so no time zone can shift the day. Pure.

const WEEKDAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEKDAYS_ZH = ['日', '一', '二', '三', '四', '五', '六'];
const MONTHS_EN = [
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

export interface DateLabels {
  /** "Friday, November 27" */
  longEn: string;
  /** "11月27日 星期五" */
  longZh: string;
  /** "Fri, Nov 27" */
  shortEn: string;
  /** "11月27日 周五" */
  shortZh: string;
  /** "Fri 27" */
  dayEn: string;
  /** "27日 周五" */
  dayZh: string;
  /** "Friday" */
  weekdayEn: string;
  /** "星期五" */
  weekdayZh: string;
  /** "November 27" */
  monthDayEn: string;
  /** "11月27日" */
  monthDayZh: string;
  /** "November 2026" */
  monthEn: string;
  /** "2026年11月" */
  monthZh: string;
  year: string;
}

export function dateLabels(date: string): DateLabels {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const [year, month, day] = match ? [Number(match[1]), Number(match[2]), Number(match[3])] : [0, 0, 0];
  const weekdayIndex = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const weekday = WEEKDAYS_EN[weekdayIndex];
  const monthName = MONTHS_EN[month - 1];
  // Anything that is not a date prints as written rather than as "undefined".
  if (!match || !weekday || !monthName) {
    return {
      longEn: date,
      longZh: date,
      shortEn: date,
      shortZh: date,
      dayEn: date,
      dayZh: date,
      weekdayEn: '',
      weekdayZh: '',
      monthDayEn: date,
      monthDayZh: date,
      monthEn: date,
      monthZh: date,
      year: '',
    };
  }
  const zhDay = `${month}月${day}日`;
  return {
    longEn: `${weekday}, ${monthName} ${day}`,
    longZh: `${zhDay} 星期${WEEKDAYS_ZH[weekdayIndex]}`,
    shortEn: `${weekday.slice(0, 3)}, ${monthName.slice(0, 3)} ${day}`,
    shortZh: `${zhDay} 周${WEEKDAYS_ZH[weekdayIndex]}`,
    dayEn: `${weekday.slice(0, 3)} ${day}`,
    dayZh: `${day}日 周${WEEKDAYS_ZH[weekdayIndex]}`,
    weekdayEn: weekday,
    weekdayZh: `星期${WEEKDAYS_ZH[weekdayIndex]}`,
    monthDayEn: `${monthName} ${day}`,
    monthDayZh: zhDay,
    monthEn: `${monthName} ${year}`,
    monthZh: `${year}年${month}月`,
    year: String(year),
  };
}

/** The weekdays strictly between two dates (older first, newer second), oldest first: the slots with no edition. */
export function weekdaysBetween(older: string, newer: string): string[] {
  const parse = (d: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
    return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : Number.NaN;
  };
  const from = parse(older);
  const to = parse(newer);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return [];
  const missed: string[] = [];
  // Bounded: a gap longer than a year is reported by its first year of weekdays.
  for (let t = from + 86_400_000; t < to && missed.length < 262; t += 86_400_000) {
    const weekday = new Date(t).getUTCDay();
    if (weekday !== 0 && weekday !== 6) missed.push(new Date(t).toISOString().slice(0, 10));
  }
  return missed;
}
