export type SourceLanguage = 'en' | 'zh';
export interface SourceDef {
  id: string;
  name: string;
  feedUrl: string;
  language: SourceLanguage;
}

/**
 * Version 1 sources (feeds checked 2026-11-22). Left out: Anthropic (no feed at /rss.xml or /news/rss.xml),
 * 机器之心 (/rss returns HTML), Hacker News (needs an "is this AI?" check first; plan Step 10).
 */
export const SOURCES: readonly SourceDef[] = [
  { id: 'openai', name: 'OpenAI News', feedUrl: 'https://openai.com/news/rss.xml', language: 'en' },
  { id: 'deepmind', name: 'Google DeepMind', feedUrl: 'https://deepmind.google/blog/rss.xml', language: 'en' },
  { id: 'google-ai', name: 'Google AI Blog', feedUrl: 'https://blog.google/technology/ai/rss/', language: 'en' },
  {
    id: 'verge-ai',
    name: 'The Verge AI',
    feedUrl: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml',
    language: 'en',
  },
  {
    id: 'techcrunch-ai',
    name: 'TechCrunch AI',
    feedUrl: 'https://techcrunch.com/category/artificial-intelligence/feed/',
    language: 'en',
  },
  { id: 'huggingface', name: 'Hugging Face Blog', feedUrl: 'https://huggingface.co/blog/feed.xml', language: 'en' },
  { id: 'qbitai', name: '量子位', feedUrl: 'https://www.qbitai.com/feed', language: 'zh' },
];
