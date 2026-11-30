// The two pages of the site: one edition, and the archive front page. Pure and
// deterministic: the same inputs give the same bytes, with no wall clock.

import { BRAND } from '../brand.ts';
import type { RenderedStory } from '../render.ts';
import { SOURCES } from '../sources.ts';
import { STORY_CATEGORIES } from '../summary.ts';
import { SITE_ASSETS } from './assets.ts';
import { dateLabels } from './dates.ts';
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
import { rankOf, renderStory, storyAnchor, storyDek, storyHeadline, storyKicker } from './story.ts';

export interface PublishedEditionInput {
  date: string;
  /** Most important first: the first is the lead story, the next two are featured. */
  stories: RenderedStory[];
  missingSources: string[];
  /** The ready episodes of this date, by language. */
  episodes?: Episodes;
  /** The published editions before and after this one. */
  previousDate?: string;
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

/** The newest edition, shown at the top of the front page. */
export type LatestEdition = Pick<PublishedEditionInput, 'date' | 'stories' | 'missingSources' | 'episodes'>;

/** How many headlines the front page shows from the newest edition. */
const FRONT_HEADLINES = 5;
/** How many past editions are listed with a headline; older ones are listed by date. */
const PAST_WITH_HEADLINES = 30;

const sourceNames = (ids: string[]): string => ids.map((id) => SOURCES.find((s) => s.id === id)?.name ?? id).join(', ');

const editionPath = (date: string): string => `/editions/${escapeHtml(date)}/`;

const dateText = (date: string): string => {
  const d = dateLabels(date);
  return bi(d.longEn, d.longZh);
};

const storyCount = (n: number): string => bi(`${n} ${n === 1 ? 'story' : 'stories'}`, `${n} 条新闻`);

const missingNote = (ids: string[]): string =>
  ids.length === 0
    ? ''
    : `<p class="warn">${bi(`Unavailable today: ${sourceNames(ids)}`, `本期缺少来源：${sourceNames(ids)}`)}</p>`;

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
    `<a class="brand" href="/">${LOGO}<span><b lang="zh-Hans">${BRAND.zh}</b><small lang="en">${BRAND.en}</small></span></a>`,
    '<fieldset class="tabs"><legend class="sr">Language · 语言</legend>',
    radio('lang', 'l-en', 'English', true),
    radio('lang', 'l-zh', '中文', false, ' lang="zh-Hans"'),
    '</fieldset>',
    '<details class="menu"><summary aria-label="Theme · 主题"></summary><fieldset><legend class="sr">Theme · 主题</legend>',
    radio('theme', 'th-auto', bi('Auto', '自动'), true),
    radio('theme', 'th-light', bi('Light', '浅色'), false),
    radio('theme', 'th-paper', bi('Reading', '阅读'), false),
    radio('theme', 'th-dark', bi('Dark', '深色'), false),
    '</fieldset></details></div></header>',
  ].join('');
}

function footer(front: boolean): string {
  return [
    '<footer><div class="w">',
    `<p>${bi(
      'Headlines, summaries and the podcast are written by AI from the linked sources and can be wrong. The podcast hosts are AI voices reading an AI-written digest.',
      '标题、摘要和播客由 AI 根据所链接的来源撰写，可能有误。播客主播是 AI 语音，朗读 AI 撰写的新闻摘要。',
    )}</p>`,
    podcastAppHelp(),
    front ? '' : `<p class="from"><a href="/">${bi('All editions', '全部期刊')}</a></p>`,
    '</div></footer>',
  ].join('');
}

function htmlDocument(input: { title: string; date?: string; body: string[]; player: boolean }): string {
  // Only edition pages carry a date: it also keys what the reader has read there.
  const script = (key: string, defer = true) => `<script src="/${key}"${defer ? ' defer' : ''}></script>`;
  return `${[
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    '<meta name="color-scheme" content="light dark">',
    '<meta name="theme-color" content="#f4f6fb" media="(prefers-color-scheme: light)">',
    '<meta name="theme-color" content="#0d1224" media="(prefers-color-scheme: dark)">',
    `<meta name="apple-mobile-web-app-title" content="${BRAND.zh}">`,
    `<title>${escapeHtml(input.title)}</title>`,
    script(SITE_ASSETS.boot.key, false),
    `<link rel="stylesheet" href="/${SITE_ASSETS.css.key}">`,
    '<link rel="manifest" href="/pub/static/manifest.webmanifest">',
    '<link rel="apple-touch-icon" href="/pub/static/apple-touch-icon.png">',
    '<link rel="icon" type="image/png" href="/pub/static/icon-192.png">',
    script(SITE_ASSETS.app.key),
    ...(input.player ? [script(SITE_ASSETS.player.key)] : []),
    '</head>',
    input.date ? `<body data-date="${escapeHtml(input.date)}">` : '<body>',
    masthead(),
    ...input.body,
    footer(input.date === undefined),
    ...(input.player ? [playerMarkup()] : []),
    '</body>',
    '</html>',
  ].join('\n')}\n`;
}

/** The topic filter: only when the edition has at least two topics to choose between. */
function topicChips(stories: RenderedStory[]): string {
  const present = STORY_CATEGORIES.filter((c) => stories.some((s) => s.category === c));
  if (present.length < 2) return '';
  return [
    '<fieldset class="chips"><legend class="sr">Topic · 主题分类</legend>',
    radio('cat', 'c-all', bi('All', '全部'), true),
    ...present.map((c) =>
      radio('cat', `c-${c}`, bi(CATEGORY_LABELS[c].en, CATEGORY_LABELS[c].zh), false, ` data-c="${c}"`),
    ),
    '</fieldset>',
  ].join('');
}

const sectionBar = (en: string, zh: string): string => `<div class="bar"><h2>${bi(en, zh)}</h2></div>`;

export function renderEditionPage(input: PublishedEditionInput): string {
  const { date, stories } = input;
  const labels = dateLabels(date);
  const starts = {
    en: chapterStarts(playableEpisode(input.episodes, date, 'en')),
    zh: chapterStarts(playableEpisode(input.episodes, date, 'zh')),
  };
  const articles = stories.map((story, i) =>
    renderStory(story, i, {
      en: story.storyId === undefined ? undefined : starts.en.get(story.storyId),
      zh: story.storyId === undefined ? undefined : starts.zh.get(story.storyId),
    }),
  );
  const step = (target: string | undefined, arrow: string, rel: string, en: string, zh: string) =>
    target
      ? `<a class="step" rel="${rel}" href="${editionPath(target)}"><span aria-hidden="true">${arrow}</span><span class="sr">${bi(`${en}: ${dateLabels(target).shortEn}`, `${zh}：${dateLabels(target).shortZh}`)}</span></a>`
      : '';
  const dayLink = (target: string | undefined, rel: string, before: string, after: string) => {
    if (!target) return '';
    const d = dateLabels(target);
    return `<a rel="${rel}" href="${editionPath(target)}">${bi(`${before}${d.shortEn}${after}`, `${before}${d.shortZh}${after}`)}</a>`;
  };
  return htmlDocument({
    title: `${BRAND.full} — ${labels.shortEn}${labels.year ? `, ${labels.year}` : ''}`,
    date,
    player: hasEpisode(input.episodes, date),
    body: [
      '<main id="main" class="w grid">',
      `<div class="eh"><h1><time datetime="${escapeHtml(date)}">${dateText(date)}</time><small>${storyCount(stories.length)}<span data-read><span class="en"></span><span class="zh" lang="zh-Hans"></span></span></small></h1>`,
      step(input.previousDate, '‹', 'prev', 'Previous edition', '上一期'),
      step(input.nextDate, '›', 'next', 'Next edition', '下一期'),
      '</div>',
      '<aside aria-label="Listen · 收听">',
      listenSection(date, input.episodes),
      '</aside>',
      '<div class="col">',
      ...(stories.length === 0 ? [`<p class="empty">${bi('No stories today.', '今天没有新闻。')}</p>`] : []),
      ...(stories.length > 0
        ? [
            `<section class="top-stories"><h2 class="sr">${bi('Top stories', '头条')}</h2>`,
            ...articles.slice(0, 3),
            '</section>',
          ]
        : []),
      ...(stories.length > 3
        ? // The topic filter sits with the list it mostly narrows, below the top
          // stories, so a phone's first screen is headlines rather than controls.
          [sectionBar('More stories', '更多新闻'), topicChips(stories), '<section>', ...articles.slice(3), '</section>']
        : []),
      missingNote(input.missingSources),
      `<nav class="days" aria-label="Other days · 其他日期">${dayLink(input.previousDate, 'prev', '← ', '')}${dayLink(input.nextDate, 'next', '', ' →')}</nav>`,
      '</div>',
      '</main>',
    ],
  });
}

/** Archive dates, newest first; a date listed twice collapses to its first entry. */
export function indexEntriesDescending(entries: PublishedIndexEntry[]): PublishedIndexEntry[] {
  const byDate = new Map<string, PublishedIndexEntry>();
  for (const entry of entries) {
    if (!byDate.has(entry.date)) byDate.set(entry.date, entry);
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

function frontStory(story: RenderedStory, index: number, date: string): string {
  const rank = rankOf(index);
  const number = rank === 'row' ? `<span class="n">${index + 1}</span>` : '';
  const dek = rank === 'lead' ? storyDek(story) : '';
  return `<article class="s ${rank}"${story.category ? ` data-c="${escapeHtml(story.category)}"` : ''}><a class="hit" href="${editionPath(date)}#${storyAnchor(story, index)}">${number}${storyKicker(story)}${storyHeadline(story)}${dek}</a></article>`;
}

function pastEdition(entry: PublishedIndexEntry): string {
  const d = dateLabels(entry.date);
  const headline =
    entry.leadHeadlineEn || entry.leadHeadlineZh
      ? `<b><span class="en" lang="en">${escapeHtml(entry.leadHeadlineEn ?? '')}</span><span class="zh" lang="zh-Hans">${escapeHtml(entry.leadHeadlineZh ?? '')}</span></b>`
      : `<b>${bi('No stories', '没有新闻')}</b>`;
  const missing =
    entry.missingSources.length === 0
      ? ''
      : bi(` · Unavailable: ${sourceNames(entry.missingSources)}`, ` · 缺少：${sourceNames(entry.missingSources)}`);
  return `<li><a href="${editionPath(entry.date)}"><time datetime="${escapeHtml(entry.date)}">${bi(d.shortEn, d.shortZh)}</time>${headline}<small>${storyCount(entry.storyCount)}${missing}</small></a></li>`;
}

/** The front page: the newest edition first, then every earlier one. */
export function renderIndexPage(entries: PublishedIndexEntry[], latest?: LatestEdition): string {
  const editions = indexEntriesDescending(entries);
  const newest = editions[0];
  // Without the newest edition's stories, it is listed like any other date.
  const hero = latest && newest && latest.date === newest.date ? latest : undefined;
  const past = hero ? editions.slice(1) : editions;
  const older = past.slice(PAST_WITH_HEADLINES);
  const body: string[] = ['<main id="main" class="w grid front">'];
  if (hero) {
    body.push(
      `<div class="eh"><h1><time datetime="${escapeHtml(hero.date)}">${dateText(hero.date)}</time><small>${bi('Latest edition', '最新一期')} · ${storyCount(hero.stories.length)}</small></h1></div>`,
      '<aside aria-label="Listen · 收听">',
      listenSection(hero.date, hero.episodes),
      '</aside>',
      '<div class="col">',
    );
    if (hero.stories.length === 0) {
      body.push(`<p class="empty">${bi('No stories today.', '今天没有新闻。')}</p>`);
    } else {
      const shown = hero.stories.slice(0, FRONT_HEADLINES).map((s, i) => frontStory(s, i, hero.date));
      body.push(
        `<section class="top-stories"><h2 class="sr">${bi('Top stories', '头条')}</h2>`,
        ...shown.slice(0, 3),
        '</section>',
        '<section>',
        ...shown.slice(3),
        '</section>',
        `<a class="cta" href="${editionPath(hero.date)}">${bi(
          hero.stories.length === 1 ? 'Read the story' : `Read all ${hero.stories.length} stories`,
          `阅读全部 ${hero.stories.length} 条`,
        )} →</a>`,
      );
    }
    body.push(missingNote(hero.missingSources));
  } else {
    body.push(`<div class="eh"><h1>${bi(BRAND.en, BRAND.zh)}</h1></div>`, '<div class="col">');
    if (editions.length === 0) {
      body.push(`<p class="empty">${bi('No editions published yet.', '还没有发布任何一期。')}</p>`);
    }
  }
  if (past.length > 0) {
    body.push(
      sectionBar('Past editions', '往期'),
      '<ul class="past">',
      ...past.slice(0, PAST_WITH_HEADLINES).map(pastEdition),
      '</ul>',
    );
    if (older.length > 0) {
      body.push(
        '<div class="older">',
        ...older.map((e) => `<a href="${editionPath(e.date)}">${escapeHtml(e.date)}</a>`),
        '</div>',
      );
    }
  }
  body.push('</div>', '</main>');
  return htmlDocument({
    title: BRAND.full,
    player: hero !== undefined && hasEpisode(hero.episodes, hero.date),
    body,
  });
}
