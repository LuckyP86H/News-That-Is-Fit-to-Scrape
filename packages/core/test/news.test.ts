import { describe, expect, test } from 'vitest';
import {
  assessGroupSufficiency,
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

  test('rankGroups diversity options preserve bilingual floor and prevent single-feed UTC floods', () => {
    const zhTopics = [
      '国产人形机器人灵巧手刷新精密装配纪录',
      '开源多模态大模型推理显存占用降低一半',
      '自动驾驶端到端视觉规划系统通过冬季路测',
      '科学计算超算中心部署异构算力调度平台',
      '语音合成引擎支持方言实时情感韵律转换',
    ];
    const usTopicsA = [
      'Quantum compiler startup closes seed financing in Boston',
      'Cloud database vendor launches vector indexing hardware appliance',
      'Healthcare imaging lab validates chest radiograph triage tool',
      'Browser automation platform adds sandboxed credential vault',
      'Chiplet interconnect consortium ratifies optical backplane spec',
      'Robotics warehouse fleet hits millionth autonomous pallet pick',
      'Legal contract review assistant passes bar ethics audit',
      'Weather forecasting transformer predicts tropical cyclone track',
      'Synthetic biology foundry trains protein folding diffusion net',
      'Audio mastering studio releases neural stem separation plugin',
      'Grid operator deploys battery dispatch reinforcement controller',
      'Satellite constellation tests onboard hyperspectral fire detector',
    ];
    const usTopicsB = [
      ' Semiconductor lithography maker upgrades extreme ultraviolet mirror',
      'Mobile operating system embeds local speech translation engine',
      'Cybersecurity responder uncovers polymorphic phishing toolkit',
      'Game physics middleware introduces neural cloth solver',
      'Spreadsheet analytics suite ships natural language pivot builder',
      'Agricultural drone maker maps orchard canopy nitrogen levels',
      'Telecom carrier trials edge inference base station blades',
      'Materials institute discovers solid electrolyte crystal family',
    ];
    const zhItems = zhTopics.map((title, i) => ({
      id: 100 + i,
      title,
      sourceId: 'qbitai',
      language: 'zh' as const,
      // Beijing daytime (06:00-10:00 UTC previous day), older than US afternoon items.
      seenAt: `2026-11-20T0${6 + i}:00:00Z`,
    }));
    const usFlood = usTopicsA.map((title, i) => ({
      id: 200 + i,
      title,
      sourceId: 'techcrunch-ai',
      language: 'en' as const,
      seenAt: `2026-11-20T${String(12 + i).padStart(2, '0')}:00:00Z`,
    }));
    const otherUs = usTopicsB.map((title, i) => ({
      id: 300 + i,
      title: title.trim(),
      sourceId: i % 2 === 0 ? 'verge-ai' : 'openai',
      language: 'en' as const,
      seenAt: `2026-11-20T${String(14 + i).padStart(2, '0')}:30:00Z`,
    }));

    const groups = groupArticles([...zhItems, ...usFlood, ...otherUs]);
    // Without options: 0 zh stories survive because 20 US items have newer timestamps.
    expect(rankGroups(groups, 15).filter((g) => g.articles[0]?.language === 'zh')).toHaveLength(0);

    // With diversity options: zh floor (4) holds and techcrunch-ai is capped at 5.
    const diverse = rankGroups(groups, 15, { minZh: 4, maxPerSource: 5, sourceDecayHours: 6 });
    expect(diverse).toHaveLength(15);
    expect(diverse.filter((g) => g.articles[0]?.language === 'zh').length).toBeGreaterThanOrEqual(4);
    expect(diverse.filter((g) => g.articles[0]?.sourceId === 'techcrunch-ai').length).toBeLessThanOrEqual(5);
  });
});

describe('assessGroupSufficiency', () => {
  test('rejects empty/tiny excerpts and off-topic historical teaser stubs while passing grounded excerpts', () => {
    expect(assessGroupSufficiency([{ title: 'New reasoning model ships', excerpt: '' }])).toEqual({
      ok: false,
      reason: 'empty-or-too-short',
    });
    // Ellipsis-truncated magazine teaser sharing only one generic word ("freight") with an AI headline.
    expect(
      assessGroupSufficiency([
        {
          title: 'AI freight brokers face messy pricing wars across logistics',
          excerpt:
            'Business ambition was thriving in November 1918 at a riverfront warehouse in Toledo, Ohio. There, at the opening of a self-service dry-goods hall, merchants introduced a novel freight ledger […]',
        },
      ]),
    ).toEqual({
      ok: false,
      reason: 'off-topic-teaser',
    });
    // Truncated interview intro whose single shared word is the capitalized proper-noun subject stays valid.
    expect(
      assessGroupSufficiency([
        {
          title: 'Can Northwind afford to put safety first?',
          excerpt:
            'Today I am talking with our senior AI reporter about the Northwind IPO and how the research lab behind its flagship enterprise assistant went public on Nasdaq last Thursday […]',
        },
      ]),
    ).toEqual({ ok: true });
    // Complete (non-truncated) short first-party summary sharing one token stays valid.
    expect(
      assessGroupSufficiency([
        {
          title: 'Scaling a coordinated response to critical vulnerabilities',
          excerpt:
            'Learn how security engineers use automated agents to coordinate vulnerability response, assess risks across software products, and test defenses before patches ship.',
        },
      ]),
    ).toEqual({ ok: true });
    expect(
      assessGroupSufficiency([
        {
          title: 'Autonomous AI coding assistants reshape software teams',
          excerpt:
            'In October 1924, a small railway depot in rural Ohio installed rotary signal levers that let stationmasters switch tracks from a single wooden booth before winter storms arrived.',
        },
      ]),
    ).toEqual({
      ok: false,
      reason: 'off-topic-teaser',
    });
    expect(
      assessGroupSufficiency([
        {
          title: 'Autonomous AI coding assistants reshape software teams',
          excerpt:
            'Engineering teams adopting autonomous AI coding assistants reported faster test triage across monorepos, while reviewers noted stricter verification gates remain essential for production deployments.',
        },
      ]),
    ).toEqual({ ok: true });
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
