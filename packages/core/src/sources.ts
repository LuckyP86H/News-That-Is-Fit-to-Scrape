export type SourceLanguage = 'en' | 'zh';
/** How a source is fetched: an RSS/Atom feed, or the Hacker News API (Step 10). */
export type SourceKind = 'rss' | 'hackernews';
export interface SourceDef {
  id: string;
  name: string;
  feedUrl: string;
  language: SourceLanguage;
  kind: SourceKind;
}

/**
 * Version 1 sources (feeds checked 2026-11-22). Left out: Anthropic (no feed at /rss.xml or /news/rss.xml)
 * and 机器之心 (/rss returns HTML). Hacker News joined in Step 10, once its "is this AI?" relevance
 * check existed: it is not a feed but the public Firebase API (no key) — `feedUrl` is its top-stories
 * endpoint, and items are fetched one by one from the item endpoint (see `hackerNewsItemUrl`).
 */
export const SOURCES: readonly SourceDef[] = [
  { id: 'openai', name: 'OpenAI News', feedUrl: 'https://openai.com/news/rss.xml', language: 'en', kind: 'rss' },
  {
    id: 'deepmind',
    name: 'Google DeepMind',
    feedUrl: 'https://deepmind.google/blog/rss.xml',
    language: 'en',
    kind: 'rss',
  },
  {
    id: 'google-ai',
    name: 'Google AI Blog',
    feedUrl: 'https://blog.google/technology/ai/rss/',
    language: 'en',
    kind: 'rss',
  },
  {
    id: 'verge-ai',
    name: 'The Verge AI',
    feedUrl: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml',
    language: 'en',
    kind: 'rss',
  },
  {
    id: 'techcrunch-ai',
    name: 'TechCrunch AI',
    feedUrl: 'https://techcrunch.com/category/artificial-intelligence/feed/',
    language: 'en',
    kind: 'rss',
  },
  {
    id: 'huggingface',
    name: 'Hugging Face Blog',
    feedUrl: 'https://huggingface.co/blog/feed.xml',
    language: 'en',
    kind: 'rss',
  },
  { id: 'qbitai', name: '量子位', feedUrl: 'https://www.qbitai.com/feed', language: 'zh', kind: 'rss' },
  {
    id: 'hackernews',
    name: 'Hacker News',
    feedUrl: 'https://hacker-news.firebaseio.com/v0/topstories.json',
    language: 'en',
    kind: 'hackernews',
  },
];

/** One Hacker News item in the public Firebase API (Step 10). */
export function hackerNewsItemUrl(itemId: number): string {
  return `https://hacker-news.firebaseio.com/v0/item/${itemId}.json`;
}
