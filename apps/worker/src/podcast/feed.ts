// One private podcast feed per language (plan Step 15, design Section 5.5).
// The stored feed carries placeholders for the origin and the listener's token;
// the site Worker substitutes both as it serves it. Pure and deterministic.
import {
  type EpisodeMeta,
  escapeHtml,
  FEED_ORIGIN_PLACEHOLDER,
  FEED_TOKEN_PLACEHOLDER,
  isSafeLinkUrl,
  type PodcastLanguage,
} from '@newsroom/core';
import { generateRssFeed } from 'feedsmith';
import { feedText } from '../reading-feed.ts';
import type { LanguageConfig } from './config.ts';

export const COVER_KEY = 'pub/static/cover.png';

export interface FeedEpisode {
  meta: EpisodeMeta;
  /** The stories the episode talks about, in order, for the show notes. */
  stories: { headline: string; sources: { name: string; url: string }[] }[];
}

export const enclosureUrl = (audioKey: string): string =>
  `${FEED_ORIGIN_PLACEHOLDER}/pub/${FEED_TOKEN_PLACEHOLDER}/${audioKey}`;

const editionUrl = (date: string): string => `${FEED_ORIGIN_PLACEHOLDER}/editions/${date}/`;

/** `HH:MM:SS.mmm`, as Podlove Simple Chapters writes a start time. */
export function chapterTime(seconds: number): string {
  const ms = Math.round(seconds * 1000);
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  return `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}.${pad(ms % 1000, 3)}`;
}

const NOTES: Record<PodcastLanguage, { stories: string; page: string; disclosure: string }> = {
  en: {
    stories: 'In this episode',
    page: 'Read the edition',
    disclosure: 'The hosts are AI voices; the script is AI-written from the reporting.',
  },
  zh: { stories: '本期内容', page: '阅读本期新闻', disclosure: '主播是 AI 合成的声音，稿子由 AI 根据报道写成。' },
};

function showNotes(language: PodcastLanguage, { meta, stories }: FeedEpisode): { text: string; html: string } {
  const words = NOTES[language];
  const link = editionUrl(meta.date);
  const text = [
    feedText(meta.description),
    '',
    `${words.stories}:`,
    ...stories.map((s, i) => `${i + 1}. ${feedText(s.headline)}`),
    '',
    `${words.page}: ${link}`,
    words.disclosure,
  ].join('\n');
  const items = stories.map((s) => {
    const sources = s.sources
      .map((source) => {
        const name = escapeHtml(feedText(source.name));
        const url = feedText(source.url);
        return isSafeLinkUrl(url) ? `<a href="${escapeHtml(url)}">${name}</a>` : name;
      })
      .join(', ');
    return `<li>${escapeHtml(feedText(s.headline))}${sources ? ` (${sources})` : ''}</li>`;
  });
  const html = [
    `<p>${escapeHtml(feedText(meta.description))}</p>`,
    `<p>${words.stories}:</p>`,
    `<ol>${items.join('')}</ol>`,
    `<p><a href="${link}">${words.page}</a></p>`,
    `<p>${words.disclosure}</p>`,
  ].join('');
  return { text, html };
}

export function buildPodcastFeed(language: PodcastLanguage, show: LanguageConfig, episodes: FeedEpisode[]): string {
  const author = show.hosts.map((h) => h.name).join(language === 'zh' ? '、' : ' & ');
  const image = `${FEED_ORIGIN_PLACEHOLDER}/${COVER_KEY}`;
  const newestFirst = [...episodes].sort((a, b) => b.meta.date.localeCompare(a.meta.date));
  return generateRssFeed({
    title: show.feedTitle,
    link: `${FEED_ORIGIN_PLACEHOLDER}/`,
    description: show.feedDescription,
    language: language === 'zh' ? 'zh-CN' : 'en',
    image: { url: image, title: show.feedTitle, link: `${FEED_ORIGIN_PLACEHOLDER}/` },
    itunes: {
      author,
      image,
      explicit: false,
      type: 'episodic',
      categories: [{ text: 'Technology' }],
      // A private feed: keep it out of directories.
      block: true,
    },
    items: newestFirst.map((episode) => {
      const { meta } = episode;
      const notes = showNotes(language, episode);
      return {
        title: `${feedText(meta.title)} (${meta.date})`,
        link: editionUrl(meta.date),
        description: notes.text,
        content: { encoded: notes.html },
        guid: { value: `${meta.date}-${meta.language}`, isPermaLink: false },
        pubDate: new Date(meta.publishedAt),
        enclosures: [{ url: enclosureUrl(meta.audioKey), length: meta.bytes, type: 'audio/mpeg' }],
        itunes: {
          duration: Math.round(meta.durationSeconds),
          explicit: false,
          episodeType: 'full',
          image,
          block: true,
        },
        psc: { chapters: meta.chapters.map((c) => ({ start: chapterTime(c.startSeconds), title: feedText(c.title) })) },
      };
    }),
  });
}
