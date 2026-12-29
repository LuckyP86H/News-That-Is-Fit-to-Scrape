// The pages of the site: the daily feed and the archive. The front page and
// every edition page are the same feed, each opening on its own day: the day's
// stories, then a control that appends the day before (app.js fetches that
// day's page and takes its day section; without JavaScript it is a plain link).
// Pure and deterministic: the same inputs give the same bytes, with no wall clock.

import { BRAND } from '../brand.ts';
import type { RenderedStory } from '../render.ts';
import { SOURCES } from '../sources.ts';
import { STORY_CATEGORIES } from '../summary.ts';
import { SITE_ASSETS } from './assets.ts';
import { dateLabels, weekdaysBetween } from './dates.ts';
import { bi, escapeHtml } from './html.ts';
import { CATEGORY_LABELS } from './labels.ts';
import {
  chapterStarts,
  type Episodes,
  hasEpisode,
  listenSection,
  playableEpisode,
  playerMarkup,
  podcastAppHelp,
} from './listen.ts';
import { renderStory } from './story.ts';

export interface PublishedEditionInput {
  date: string;
  /** Most important first: the first is the lead story, the next two are featured. */
  stories: RenderedStory[];
  missingSources: string[];
  /** The ready episodes of this date, by language. */
  episodes?: Episodes;
  /** The published edition before this one: the day the feed loads next. */
  previousDate?: string;
  /** How many stories a reader sees in that edition, named on the control. */
  previousStoryCount?: number;
  /** The published edition after this one; absent on the newest. */
  nextDate?: string;
}

/** One published date in the archive index. */
export interface PublishedIndexEntry {
  date: string;
  storyCount: number;
  missingSources: string[];
  leadHeadlineEn?: string;
  leadHeadlineZh?: string;
}

/** The newest edition, which the front page opens on. */
export type LatestEdition = Pick<
  PublishedEditionInput,
  'date' | 'stories' | 'missingSources' | 'episodes' | 'previousDate' | 'previousStoryCount'
>;

/** How many editions the archive lists with their lead headline; older ones are listed by date. */
const ARCHIVE_WITH_HEADLINES = 40;

const ARCHIVE_PATH = '/archive.html';

const sourceNames = (ids: string[]): string => ids.map((id) => SOURCES.find((s) => s.id === id)?.name ?? id).join(', ');

const editionPath = (date: string): string => `/editions/${escapeHtml(date)}/`;

const storyCount = (n: number): string => bi(`${n} ${n === 1 ? 'story' : 'stories'}`, `${n} 条新闻`);

const missingNote = (ids: string[]): string =>
  ids.length === 0
    ? ''
    : `<p class="warn">${bi(`Unavailable this day: ${sourceNames(ids)}`, `本期缺少来源：${sourceNames(ids)}`)}</p>`;

/** A cicada: two wings in the accent colour, head and body in ink. */
const LOGO =
  '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M12 11C4 13 3 22 8 29c4-3 5-10 4-18zM20 11c8 2 9 11 4 18-4-3-5-10-4-18z"/><g><circle cx="16" cy="7" r="3.5"/><ellipse cx="16" cy="19" rx="3" ry="8"/></g></svg>';

function radio(group: string, id: string, label: string, checked: boolean, attributes = ''): string {
  return `<input type="radio" name="${group}" id="${id}"${checked ? ' checked' : ''}><label for="${id}"${attributes}>${label}</label>`;
}

function masthead(): string {
  return [
    `<a class="skip" href="#main">${bi('Skip to the news', '跳到新闻正文')}</a>`,
    '<header class="mast"><div class="w">',
    `<a class="brand" href="/">${LOGO}<span>${BRAND}</span></a>`,
    `<a class="ico arch" href="${ARCHIVE_PATH}" title="All editions / 全部期刊"><span class="sr">${bi('All editions', '全部期刊')}</span></a>`,
    '<fieldset class="tabs"><legend class="sr">Language / 语言</legend>',
    radio('lang', 'l-en', 'EN', true, ' title="English"'),
    radio('lang', 'l-zh', '中文', false, ' lang="zh-Hans"'),
    radio('lang', 'l-both', '对照', false, ' lang="zh-Hans" title="Both languages / 中英对照"'),
    '</fieldset>',
    '<details class="menu"><summary class="ico" aria-label="Theme / 主题"></summary><fieldset><legend class="sr">Theme / 主题</legend>',
    radio('theme', 'th-auto', bi('Auto', '自动'), true),
    radio('theme', 'th-light', bi('Light', '浅色'), false),
    radio('theme', 'th-paper', bi('Reading', '阅读'), false),
    radio('theme', 'th-dark', bi('Dark', '深色'), false),
    '</fieldset></details></div></header>',
  ].join('');
}

function footer(): string {
  return [
    '<footer><div class="w">',
    `<p>${bi(
      'Headlines, summaries and the podcast are written by AI from the linked sources and can be wrong. The podcast hosts are AI voices reading an AI-written digest.',
      '标题、摘要和播客由 AI 根据所链接的来源撰写，可能有误。播客主播是 AI 语音，朗读 AI 撰写的新闻摘要。',
    )}</p>`,
    podcastAppHelp(),
    `<p class="links"><a href="/">${bi('Latest', '最新')}</a><a href="${ARCHIVE_PATH}">${bi('All editions', '全部期刊')}</a></p>`,
    '</div></footer>',
  ].join('');
}

function htmlDocument(input: { title: string; body: string[]; player: boolean }): string {
  const script = (key: string, defer = true) => `<script src="/${key}"${defer ? ' defer' : ''}></script>`;
  return `${[
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    '<meta name="description" content="Daily bilingual AI news digest.">',
    '<meta name="color-scheme" content="light dark">',
    '<meta name="theme-color" content="#f8f5ef" media="(prefers-color-scheme: light)">',
    '<meta name="theme-color" content="#0b101d" media="(prefers-color-scheme: dark)">',
    `<meta name="apple-mobile-web-app-title" content="${BRAND}">`,
    `<title>${escapeHtml(input.title)}</title>`,
    script(SITE_ASSETS.boot.key, false),
    `<link rel="stylesheet" href="/${SITE_ASSETS.css.key}">`,
    '<link rel="manifest" href="/pub/static/manifest.webmanifest">',
    '<link rel="apple-touch-icon" href="/pub/static/apple-touch-icon.png">',
    '<link rel="icon" type="image/png" href="/pub/static/tab-light.png">',
    script(SITE_ASSETS.app.key),
    ...(input.player ? [script(SITE_ASSETS.player.key)] : []),
    '</head>',
    '<body>',
    masthead(),
    ...input.body,
    footer(),
    ...(input.player ? [playerMarkup()] : []),
    '</body>',
    '</html>',
  ].join('\n')}\n`;
}

/**
 * The topic filter, one row for the whole feed: choosing a topic narrows every
 * day on the page, including days appended later. Every topic is offered, so
 * the row does not change from day to day.
 */
function topicBar(): string {
  return [
    '<div class="topics"><fieldset class="chips"><legend class="sr">Topic / 主题分类</legend>',
    radio('cat', 'c-all', bi('All', '全部'), true),
    ...STORY_CATEGORIES.map((c) =>
      radio('cat', `c-${c}`, bi(CATEGORY_LABELS[c].en, CATEGORY_LABELS[c].zh), false, ` data-c="${c}"`),
    ),
    '</fieldset></div>',
  ].join('');
}

/**
 * Back up to the newer day. In the feed the script scrolls to it when it is
 * already on the page; otherwise, and without the script, it opens that day.
 */
function upLink(nextDate: string | undefined): string {
  if (nextDate === undefined) return '';
  const n = dateLabels(nextDate);
  return `<a class="up" href="${editionPath(nextDate)}" data-up="${escapeHtml(nextDate)}"><span class="sr">${bi('Back to the newer day:', '回到较新的一天：')} </span>${bi(n.shortEn, n.shortZh)}</a>`;
}

/** Weekdays between two editions with no edition of their own: a missed slot, said quietly. */
function gapNote(previousDate: string | undefined, date: string): string {
  if (!previousDate) return '';
  const missed = weekdaysBetween(previousDate, date);
  if (missed.length === 0) return '';
  const first = dateLabels(missed[0] as string);
  const last = dateLabels(missed.at(-1) as string);
  const text =
    missed.length === 1
      ? bi(`No edition on ${first.shortEn}`, `${first.shortZh}没有发布`)
      : bi(`No editions from ${first.shortEn} to ${last.shortEn}`, `${first.shortZh}至${last.shortZh}没有发布`);
  return `<p class="gap">${text}</p>`;
}

const groupHeader = (en: string, zh: string, count?: number, note?: string): string =>
  `<header class="mh"><h3>${bi(en, zh)}</h3>${count === undefined ? '' : `<span class="ct">${count}</span>`}${note ?? ''}</header>`;

/**
 * One day of the feed: its header, its podcast, then its stories in three
 * groups. The section carries its date and the date before it, which the feed
 * script uses to append the next day and to key what the reader has read.
 */
function daySection(input: PublishedEditionInput): string {
  const { date, stories } = input;
  const d = dateLabels(date);
  const starts = {
    en: chapterStarts(playableEpisode(input.episodes, date, 'en')),
    zh: chapterStarts(playableEpisode(input.episodes, date, 'zh')),
  };
  // Full stories first; those known only by a headline form their own group.
  const full = stories.filter((s) => s.basis !== 'headline');
  const brief = stories.filter((s) => s.basis === 'headline');
  const top = Math.min(3, full.length);
  const articles = [...full, ...brief].map((story, i) =>
    renderStory(story, i, {
      en: story.storyId === undefined ? undefined : starts.en.get(story.storyId),
      zh: story.storyId === undefined ? undefined : starts.zh.get(story.storyId),
    }),
  );
  const date_ = escapeHtml(date);
  const latest = input.nextDate === undefined ? `<span class="new">${bi('Latest', '最新')}</span>` : '';
  const listening = hasEpisode(input.episodes, date);
  return [
    `<section class="day" id="d-${date_}" data-date="${date_}"${input.previousDate ? ` data-prev="${escapeHtml(input.previousDate)}"` : ''} aria-labelledby="h-${date_}">`,
    // The day's bar sticks under the masthead while the reader is in this day:
    // which day it is, and the way back up to the newer one.
    `<div class="dbar"><p class="folio">${latest}${bi(d.weekdayEn, d.weekdayZh)}<span class="dd" aria-hidden="true">${bi(d.monthDayEn, d.monthDayZh)}</span></p>${upLink(input.nextDate)}</div>`,
    `<div class="dhead${listening ? ' has-pod' : ''}"><header class="dh">`,
    // The weekday and year are on screen around the heading; a screen reader's
    // list of headings gets them in the heading itself.
    `<h2 id="h-${date_}" tabindex="-1"><time datetime="${date_}"><span class="en"><span class="sr">${escapeHtml(d.weekdayEn)}, </span>${escapeHtml(d.monthDayEn)}<span class="sr">, ${escapeHtml(d.year)}</span></span><span class="zh" lang="zh-Hans"><span class="sr">${escapeHtml(d.year)}年</span>${escapeHtml(d.monthDayZh)}<span class="sr"> ${escapeHtml(d.weekdayZh)}</span></span></time></h2>`,
    `<p class="meta"><span>${escapeHtml(d.year)}</span><span>${storyCount(stories.length)}</span><span data-read><span class="en"></span><span class="zh" lang="zh-Hans"></span></span></p>`,
    '</header>',
    listening ? listenSection(date, input.episodes) : '',
    '</div>',
    ...(top > 0
      ? [
          `<section class="mod top"><h3 class="sr">${bi('Top stories', '头条')}</h3>`,
          ...articles.slice(0, top),
          '</section>',
        ]
      : []),
    ...(full.length > 3
      ? [
          '<section class="mod more">',
          groupHeader('More stories', '更多新闻', full.length - top),
          '<div class="list">',
          ...articles.slice(top, full.length),
          '</div></section>',
        ]
      : []),
    ...(brief.length > 0
      ? [
          '<section class="mod brief">',
          groupHeader(
            'Headlines only',
            '仅有标题',
            brief.length,
            `<p>${bi('Only the headline reached us for these, so there is no summary.', '这些新闻只取得了标题，所以没有摘要。')}</p>`,
          ),
          '<div class="list">',
          ...articles.slice(full.length),
          '</div></section>',
        ]
      : []),
    ...(stories.length === 0 ? [`<p class="empty">${bi('No stories this day.', '这一天没有新闻。')}</p>`] : []),
    // Shown by the stylesheet when the chosen topic has nothing on this day.
    `<p class="none">${bi('Nothing on this topic this day.', '这一天没有这个主题的新闻。')}</p>`,
    missingNote(input.missingSources),
    gapNote(input.previousDate, date),
    '</section>',
  ].join('');
}

/**
 * The end of the feed: a control that loads the day before the last one shown.
 * Without JavaScript it is a link to that day's page, which ends the same way.
 * The loading and error words are in the markup, in both languages; the feed
 * script only switches data-state.
 */
function olderDays(previousDate: string | undefined, previousStoryCount: number | undefined): string {
  if (!previousDate) {
    return `<nav class="older end" aria-label="Earlier days / 更早的新闻"><p>${bi("That's the first edition.", '这是第一期。')}</p><a class="all" href="${ARCHIVE_PATH}">${bi('All editions', '全部期刊')}</a></nav>`;
  }
  const d = dateLabels(previousDate);
  const count =
    previousStoryCount === undefined
      ? ['', '']
      : [`, ${previousStoryCount} ${previousStoryCount === 1 ? 'story' : 'stories'}`, `，${previousStoryCount} 条`];
  return [
    '<nav class="older" aria-label="Earlier days / 更早的新闻">',
    `<a class="load" href="${editionPath(previousDate)}" data-next="${escapeHtml(previousDate)}">`,
    '<span class="ar" aria-hidden="true"></span>',
    '<span class="tx2">',
    `<span class="st idle">${bi('Load previous day', '加载前一天')}</span>`,
    `<span class="st busy">${bi('Loading…', '加载中…')}</span>`,
    `<span class="st fail">${bi("Couldn't load it. Try again", '没能加载，点此重试')}</span>`,
    `<small>${bi(`${d.longEn}${count[0]}`, `${d.longZh}${count[1]}`)}</small>`,
    '</span></a>',
    `<a class="all" href="${ARCHIVE_PATH}">${bi('All editions', '全部期刊')}</a>`,
    '</nav>',
  ].join('');
}

/** Above an older day's page: the way back toward today. */
function newerDays(nextDate: string | undefined): string {
  if (!nextDate) return '';
  const d = dateLabels(nextDate);
  return `<nav class="newer" aria-label="Newer days / 更新的新闻"><a href="${editionPath(nextDate)}" rel="next">${bi(`Newer: ${d.shortEn}`, `较新：${d.shortZh}`)}</a><a href="/">${bi('Latest', '最新')}</a></nav>`;
}

/** A feed page that opens on one day. */
function feedPage(input: PublishedEditionInput, title: string): string {
  return htmlDocument({
    title,
    // The player adopts the Listen cards of days appended later, so it is
    // loaded on every feed page.
    player: true,
    body: [
      '<main id="main" tabindex="-1" class="w feed">',
      `<h1 class="sr">${BRAND}: ${bi('AI news, newest first', 'AI 新闻，最新在前')}</h1>`,
      newerDays(input.nextDate),
      // Only when the opening day has two topics to choose between: on a day
      // without topics (older editions) every chip would empty the page.
      new Set(input.stories.map((s) => s.category).filter(Boolean)).size >= 2 ? topicBar() : '',
      daySection(input),
      olderDays(input.previousDate, input.previousStoryCount),
      // Outside the control, which is replaced after each day: what the feed
      // script announces stays in one live region.
      '<p class="sr" id="feed-status" role="status" aria-live="polite"></p>',
      '</main>',
    ],
  });
}

/** One edition's page: the feed, opening on that day. */
export function renderEditionPage(input: PublishedEditionInput): string {
  const labels = dateLabels(input.date);
  return feedPage(input, `${BRAND}: ${labels.shortEn}${labels.year ? `, ${labels.year}` : ''}`);
}

/** Archive dates, newest first; a date listed twice collapses to its first entry. */
export function indexEntriesDescending(entries: PublishedIndexEntry[]): PublishedIndexEntry[] {
  const byDate = new Map<string, PublishedIndexEntry>();
  for (const entry of entries) {
    if (!byDate.has(entry.date)) byDate.set(entry.date, entry);
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

function archiveRow(entry: PublishedIndexEntry): string {
  const d = dateLabels(entry.date);
  const headline =
    entry.leadHeadlineEn || entry.leadHeadlineZh
      ? `<b><span class="en" lang="en">${escapeHtml(entry.leadHeadlineEn ?? '')}</span><span class="zh" lang="zh-Hans">${escapeHtml(entry.leadHeadlineZh ?? '')}</span></b>`
      : `<b>${bi('No stories', '没有新闻')}</b>`;
  const missing =
    entry.missingSources.length === 0
      ? ''
      : `<span class="miss">${bi(`Unavailable: ${sourceNames(entry.missingSources)}`, `缺少：${sourceNames(entry.missingSources)}`)}</span>`;
  const day = /-(\d{2})$/.exec(entry.date)?.[1] ?? '';
  return `<li><a href="${editionPath(entry.date)}"><time datetime="${escapeHtml(entry.date)}"><b>${escapeHtml(String(Number(day) || day))}</b><small>${bi(d.weekdayEn.slice(0, 3), d.weekdayZh.replace('星期', '周'))}</small></time><span>${headline}<small>${storyCount(entry.storyCount)}${missing}</small></span></a></li>`;
}

/** Every published edition by month, newest first: recent ones with their lead headline, older ones by date. */
function archiveBody(editions: PublishedIndexEntry[]): string[] {
  const months = new Map<string, PublishedIndexEntry[]>();
  for (const entry of editions) {
    const month = entry.date.slice(0, 7);
    months.set(month, [...(months.get(month) ?? []), entry]);
  }
  let listed = 0;
  const body: string[] = [];
  for (const [month, entries] of months) {
    const d = dateLabels(`${month}-01`);
    const rich = entries.filter(() => listed++ < ARCHIVE_WITH_HEADLINES);
    const dated = entries.slice(rich.length);
    body.push(
      `<section class="month"><h2>${bi(d.monthEn, d.monthZh)}<span class="ct">${entries.length}</span></h2>`,
      rich.length > 0 ? `<ul class="eds">${rich.map(archiveRow).join('')}</ul>` : '',
      dated.length > 0
        ? `<p class="dates">${dated
            // Under its month's heading the day number is enough, in either language.
            .map(
              (e) =>
                `<a href="${editionPath(e.date)}"><time datetime="${e.date}">${Number(e.date.slice(8))}</time></a>`,
            )
            .join('')}</p>`
        : '',
      '</section>',
    );
  }
  return body;
}

/** The archive: every published edition, for jumping straight to a date. */
export function renderArchivePage(entries: PublishedIndexEntry[]): string {
  const editions = indexEntriesDescending(entries);
  return htmlDocument({
    title: `${BRAND}: All editions`,
    player: false,
    body: [
      '<main id="main" tabindex="-1" class="w archive">',
      `<header class="ah"><h1>${bi('All editions', '全部期刊')}</h1><p>${bi(
        `${editions.length} ${editions.length === 1 ? 'edition' : 'editions'}, newest first`,
        `共 ${editions.length} 期，最新在前`,
      )}</p></header>`,
      ...(editions.length === 0
        ? [`<p class="empty">${bi('No editions published yet.', '还没有发布任何一期。')}</p>`]
        : archiveBody(editions)),
      '</main>',
    ],
  });
}

/** The front page: the feed, opening on the newest edition. */
export function renderIndexPage(entries: PublishedIndexEntry[], latest?: LatestEdition): string {
  const editions = indexEntriesDescending(entries);
  const newest = editions[0];
  if (latest && newest && latest.date === newest.date) return feedPage(latest, BRAND);
  // Without the newest edition's stories, the front page lists the editions.
  return htmlDocument({
    title: BRAND,
    player: false,
    body: [
      '<main id="main" tabindex="-1" class="w archive">',
      `<header class="ah"><h1>${BRAND}</h1></header>`,
      ...(editions.length === 0
        ? [`<p class="empty">${bi('No editions published yet.', '还没有发布任何一期。')}</p>`]
        : archiveBody(editions)),
      '</main>',
    ],
  });
}
