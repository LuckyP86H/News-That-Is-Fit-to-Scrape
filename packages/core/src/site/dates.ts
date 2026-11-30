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
    return { longEn: date, longZh: date, shortEn: date, shortZh: date, dayEn: date, dayZh: date, year: '' };
  }
  const zhDay = `${month}月${day}日`;
  return {
    longEn: `${weekday}, ${monthName} ${day}`,
    longZh: `${zhDay} 星期${WEEKDAYS_ZH[weekdayIndex]}`,
    shortEn: `${weekday.slice(0, 3)}, ${monthName.slice(0, 3)} ${day}`,
    shortZh: `${zhDay} 周${WEEKDAYS_ZH[weekdayIndex]}`,
    dayEn: `${weekday.slice(0, 3)} ${day}`,
    dayZh: `${day}日 周${WEEKDAYS_ZH[weekdayIndex]}`,
    year: String(year),
  };
}
