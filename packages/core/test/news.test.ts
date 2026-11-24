import { describe, expect, test } from 'vitest';
import {
  canonicalizeUrl,
  groupArticles,
  jaccard,
  rankGroups,
  renderEditionMarkdown,
  titleTokens,
} from '../src/index.ts';

describe('canonicalizeUrl', () => {
  test('strips tracking params, fragments, www, trailing slash and forces https', () => {
    expect(canonicalizeUrl('http://www.Example.com/post/?utm_source=x&b=2&a=1#comments')).toBe(
      'https://example.com/post?a=1&b=2',
    );
  });
  test('the same article from two links gets one key', () => {
    expect(canonicalizeUrl('https://example.com/a?ref=hn')).toBe(canonicalizeUrl('https://www.example.com/a/'));
  });
  test('throws on non-URLs (fetchFeed skips those items)', () => {
    expect(() => canonicalizeUrl('not a url')).toThrow();
  });
});

describe('titleTokens and jaccard', () => {
  test('drops stopwords and punctuation, lowercases', () => {
    expect([...titleTokens('The OpenAI release of GPT-6: what it means')]).toEqual([
      'openai',
      'release',
      'gpt',
      'means',
    ]);
  });
  test('uses character bigrams for Chinese', () => {
    expect([...titleTokens('英伟达财报')]).toEqual(['英伟', '伟达', '达财', '财报']);
  });
  test('jaccard of identical sets is 1, of disjoint sets 0', () => {
    expect(jaccard(new Set(['a', 'b']), new Set(['a', 'b']))).toBe(1);
    expect(jaccard(new Set(['a']), new Set(['b']))).toBe(0);
  });
});

describe('groupArticles', () => {
  const a = (id: number, title: string, sourceId: string, seenAt: string) => ({ id, title, sourceId, seenAt });

  test('groups the same event from two sources and keeps unrelated stories apart', () => {
    const groups = groupArticles([
      a(1, 'Nvidia reports record quarterly revenue on AI chip demand', 'verge-ai', '2026-11-21T10:00:00Z'),
      a(2, 'Signal restricts screenshots in its mobile apps', 'techcrunch-ai', '2026-11-21T11:00:00Z'),
      a(3, 'Nvidia record quarterly revenue driven by AI chip demand', 'techcrunch-ai', '2026-11-21T12:00:00Z'),
    ]);
    expect(groups.map((g) => g.articles.map((x) => x.id))).toEqual([[1, 3], [2]]);
    expect(groups[0]?.headline).toBe('Nvidia reports record quarterly revenue on AI chip demand');
  });

  test('does not group similar titles more than the time window apart', () => {
    const groups = groupArticles(
      [
        a(1, 'Nvidia reports record quarterly revenue', 'verge-ai', '2026-11-01T10:00:00Z'),
        a(2, 'Nvidia reports record quarterly revenue', 'verge-ai', '2026-11-21T10:00:00Z'),
      ],
      { windowHours: 36 },
    );
    expect(groups).toHaveLength(2);
  });

  test('short titles that share half their words do merge: a known limit of title-only grouping', () => {
    const groups = groupArticles([
      a(1, 'Old single story', 'openai', '2026-11-20T10:00:00Z'),
      a(2, 'Newest single story', 'deepmind', '2026-11-21T12:00:00Z'),
    ]);
    expect(groups).toHaveLength(1);
  });

  test('rankGroups puts multi-source stories first, then the most recent', () => {
    const groups = groupArticles([
      a(1, 'Anthropic publishes interpretability research', 'openai', '2026-11-20T10:00:00Z'),
      a(2, 'Nvidia record revenue AI chips', 'verge-ai', '2026-11-21T09:00:00Z'),
      a(3, 'Nvidia record revenue AI chips again', 'techcrunch-ai', '2026-11-21T10:00:00Z'),
      a(4, 'DeepMind unveils weather forecasting system', 'deepmind', '2026-11-21T12:00:00Z'),
    ]);
    expect(rankGroups(groups, 2).map((g) => g.headline)).toEqual([
      'Nvidia record revenue AI chips',
      'DeepMind unveils weather forecasting system',
    ]);
  });
});

describe('renderEditionMarkdown', () => {
  test('renders both languages, links sources, and lists missing sources', () => {
    const md = renderEditionMarkdown({
      date: '2026-11-22',
      missingSources: ['qbitai'],
      stories: [
        {
          headlineEn: 'Headline',
          summaryEn: 'Summary.',
          headlineZh: '标题',
          summaryZh: '摘要。',
          vocabulary: [
            { term: 'revenue', definitionEn: 'Money earned by a company', glossZh: '营收' },
            { term: 'demand', definitionEn: 'Desire to buy', glossZh: '需求' },
            { term: 'quarterly', definitionEn: 'Every three months', glossZh: '每季度的' },
          ],
          sources: [{ name: 'The Verge AI', url: 'https://theverge.com/x' }],
        },
      ],
    });
    expect(md).toContain('## 1. Headline');
    expect(md).toContain('**Vocabulary · 词汇**');
    expect(md).toContain('- **revenue** — Money earned by a company · 营收');
    expect(md).toContain('**标题**');
    expect(md).toContain('[The Verge AI](https://theverge.com/x)');
    expect(md).toContain('Unavailable today: qbitai');
  });
});
