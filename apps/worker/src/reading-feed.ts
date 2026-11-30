// The reading RSS feed (plan Step 13 item 9): one cumulative feed, one item per
// published edition, served only on the token path. Deterministic: every date in
// it comes from the stored editions, never from the clock. The site Worker
// replaces FEED_ORIGIN_PLACEHOLDER with the request's origin as it serves it.
import {
  BRAND,
  dateLabels,
  escapeHtml,
  FEED_ORIGIN_PLACEHOLDER,
  type RenderedStory,
  withoutFeedPlaceholders,
} from '@newsroom/core';
import { generateRssFeed } from 'feedsmith';

export const READING_FEED_KEY = 'feeds/reading.xml';

/** How many stories of an edition an item summarizes before pointing at the page. */
const STORIES_PER_ITEM = 5;

export interface ReadingFeedEdition {
  date: string;
  publishedAt: string | null;
  stories: RenderedStory[];
}

/**
 * Story text as the feed may carry it. XML 1.0 forbids most control characters
 * even inside CDATA; placeholders are removed after them, because stripping a
 * character can join one together.
 */
export const feedText = (text: string): string =>
  withoutFeedPlaceholders(text.replace(/[^\t\n\r\x20-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu, ''));

/** The publish time, or (for a row without one) noon UTC of the edition's own date. */
function publishedDate(edition: ReadingFeedEdition): Date {
  const stored = new Date(edition.publishedAt ?? '');
  return Number.isNaN(stored.getTime()) ? new Date(`${edition.date}T12:00:00Z`) : stored;
}

function itemBody(edition: ReadingFeedEdition, link: string): string {
  const text = (value: string) => escapeHtml(feedText(value));
  const stories = edition.stories
    .slice(0, STORIES_PER_ITEM)
    .map(
      (s) =>
        `<li><p><strong>${text(s.headlineEn)}</strong><br>${text(s.summaryEn)}</p><p lang="zh-Hans"><strong>${text(s.headlineZh)}</strong><br>${text(s.summaryZh)}</p></li>`,
    );
  const list = stories.length > 0 ? `<ol>${stories.join('')}</ol>` : '<p>No stories today. 今天没有新闻。</p>';
  return `${list}<p><a href="${link}">Read the whole edition (${edition.stories.length}) · 阅读全部</a></p>`;
}

export function renderReadingFeed(editions: ReadingFeedEdition[]): string {
  const newestFirst = [...editions].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const newest = newestFirst[0];
  const xml = generateRssFeed({
    title: BRAND.full,
    link: `${FEED_ORIGIN_PLACEHOLDER}/`,
    description: 'A private daily AI news digest in English and Chinese, written by AI.',
    ...(newest ? { lastBuildDate: publishedDate(newest) } : {}),
    items: newestFirst.map((edition) => {
      const link = `${FEED_ORIGIN_PLACEHOLDER}/editions/${edition.date}/`;
      const lead = edition.stories[0];
      return {
        title: feedText(`${dateLabels(edition.date).shortEn}${lead ? `: ${lead.headlineEn}` : ''}`),
        link,
        guid: { value: `ai-news-edition-${edition.date}`, isPermaLink: false },
        pubDate: publishedDate(edition),
        description: itemBody(edition, link),
      };
    }),
  });
  return `${xml.trimEnd()}\n`;
}
