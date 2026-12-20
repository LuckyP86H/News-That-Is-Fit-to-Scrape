import { describe, expect, test } from 'vitest';
import {
  type ArticleGroup,
  assessGroupSufficiency,
  canonicalizeUrl,
  effectiveExcerptChars,
  type GroupableArticle,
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

  test('the same wire teaser in two feeds is one piece of text, not two (syndication cannot pass the body gate)', () => {
    const teaser = 'Northwind released its new reasoning model for research teams on Tuesday morning.';
    expect(teaser.length).toBeLessThan(150);
    expect(
      assessGroupSufficiency([
        { title: 'Northwind releases a reasoning model', excerpt: teaser },
        { title: 'Northwind releases a reasoning model', excerpt: `  ${teaser.toUpperCase()} ` },
      ]),
    ).toEqual({ ok: false, reason: 'empty-or-too-short' });
    // Two different short excerpts still combine.
    expect(
      assessGroupSufficiency([
        { title: 'Northwind releases a reasoning model', excerpt: teaser },
        {
          title: 'Northwind releases a reasoning model',
          excerpt: 'The model answers multi-step questions and cites the papers it used for each claim it makes.',
        },
      ]),
    ).toEqual({ ok: true });
  });
});

describe('assessGroupSufficiency on Chinese sources (qbitai)', () => {
  // Synthetic qbitai-shaped items (public-repo rule): the live feed's <description>
  // is a 0-46 character tagline that rarely repeats the headline, and headlines
  // glue Latin names to Han text ("开源Agent").
  const title = '刚刚，Halcyon V1作者创业项目曝光：开源Agent';

  test('(2026-12-10 qbitai) a short enriched page excerpt that names the subject inside Han text is not an off-topic teaser', () => {
    const excerpt =
      '量子位获悉，前Halcyon团队核心成员已离职并成立新公司，主打可在笔记本电脑上运行的智能体框架，首个版本将以宽松许可证公开代码。据知情人士透露，团队目前约有十人，已完成种子轮融资，投资方包括多家国内机构。';
    expect(effectiveExcerptChars(excerpt)).toBeGreaterThanOrEqual(150);
    expect(excerpt.length).toBeLessThan(500);
    expect(assessGroupSufficiency([{ title, excerpt }])).toEqual({ ok: true });
  });

  test('a tagline-only qbitai item is thin (insufficient), never an off-topic teaser', () => {
    expect(assessGroupSufficiency([{ title, excerpt: '专为本地部署而生' }])).toEqual({
      ok: false,
      reason: 'empty-or-too-short',
    });
    // 60 Han characters weigh 150 effective characters: the gate's minimum.
    expect(effectiveExcerptChars('字'.repeat(60))).toBe(150);
  });

  test('a Chinese hook about an unrelated anecdote is still an off-topic teaser', () => {
    const hook =
      '一九一三年春天，俄亥俄州一位五金店主打开一间窄小的店铺，让顾客自己提着篮子从货架上取下锤子、钉子和麻绳，而不必把清单念给柜台后的店员听。邻居们在街区外排起长队，第二年冬天他又开了三家分店。';
    expect(assessGroupSufficiency([{ title: '人形机器人灵巧手刷新精密装配纪录', excerpt: hook }])).toEqual({
      ok: false,
      reason: 'off-topic-teaser',
    });
  });
});

describe('rankGroups edge cases', () => {
  type A = GroupableArticle;
  /** The pre-PR implementation, verbatim: the no-options path must stay identical to it. */
  const legacyRank = (groups: ArticleGroup<A>[], limit: number) => {
    // biome-ignore lint/complexity/useMathMinMax: string comparison, not numeric
    const latest = (g: ArticleGroup<A>) => g.articles.reduce((m, a) => (a.seenAt > m ? a.seenAt : m), '');
    const sourceCount = (g: ArticleGroup<A>) => new Set(g.articles.map((a) => a.sourceId)).size;
    return [...groups]
      .sort((x, y) => sourceCount(y) - sourceCount(x) || latest(y).localeCompare(latest(x)))
      .slice(0, limit);
  };

  test('without options the ranking is the pre-PR ranking (the legacy clusterStories order)', () => {
    let seed = 7;
    const rnd = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    const sources = ['qbitai', 'techcrunch-ai', 'verge-ai', 'hackernews', 'openai'];
    for (let round = 0; round < 50; round++) {
      let id = 0;
      const groups: ArticleGroup<A>[] = Array.from({ length: 1 + Math.floor(rnd() * 30) }, (_, g) => ({
        headline: `g${g}`,
        articles: Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => ({
          id: id++,
          title: `t${id}`,
          sourceId: sources[Math.floor(rnd() * sources.length)] ?? 'openai',
          // Coarse times so ties are common.
          seenAt: `2026-12-1${Math.floor(rnd() * 3)}T0${Math.floor(rnd() * 3)}:00:00.000Z`,
        })),
      }));
      for (const limit of [0, 1, 5, 20, 35]) {
        expect(rankGroups(groups, limit)).toEqual(legacyRank(groups, limit));
      }
    }
  });

  test('(2026-12-16 qbitai 0/20) UTC+8 daytime items survive a US-evening flood: floor in the pool and in the edition', () => {
    // Edition at 11:30 UTC on Dec 16. qbitai posted Dec 15 01:00-10:00 UTC
    // (Beijing daytime); 24 English items arrived Dec 15 11:00-23:00 UTC.
    const zh = Array.from({ length: 8 }, (_, i) => ({
      id: 100 + i,
      title: `量子位第${i}号独家报道`,
      sourceId: 'qbitai',
      language: 'zh' as const,
      seenAt: `2026-12-15T${String(1 + i).padStart(2, '0')}:10:00.000Z`,
    }));
    const en = Array.from({ length: 24 }, (_, i) => ({
      id: 200 + i,
      title: `English item ${i}`,
      sourceId: ['techcrunch-ai', 'verge-ai', 'hackernews', 'google-ai'][i % 4] ?? 'openai',
      language: 'en' as const,
      seenAt: `2026-12-15T${String(11 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '45' : '15'}:00.000Z`,
    }));
    const groups = [...zh, ...en].map((a) => ({ headline: a.title, articles: [a] }));
    const zhCount = (gs: ArticleGroup<A>[]) => gs.filter((g) => g.articles[0]?.language === 'zh').length;

    expect(zhCount(rankGroups(groups, 20))).toBe(0); // the audited starvation
    expect(zhCount(rankGroups(groups, 35, { minZh: 7, maxPerSource: 8, sourceDecayHours: 6 }))).toBe(8);
    const edition = rankGroups(groups, 20, { minZh: 4, maxPerSource: 5, sourceDecayHours: 6 });
    expect(edition).toHaveLength(20);
    expect(zhCount(edition)).toBeGreaterThanOrEqual(4);
    // The cap holds for every source because the others can fill the edition.
    for (const s of ['qbitai', 'techcrunch-ai', 'verge-ai', 'hackernews', 'google-ai']) {
      expect(edition.filter((g) => g.articles[0]?.sourceId === s).length).toBeLessThanOrEqual(5);
    }
  });

  test('a future-dated or unparseable timestamp cannot take more than its source cap', () => {
    const groups = [
      ...Array.from({ length: 8 }, (_, i) => ({
        headline: `f${i}`,
        articles: [{ id: i, title: `f${i}`, sourceId: 'verge-ai', seenAt: `2027-0${1 + (i % 8)}-01T00:00:00.000Z` }],
      })),
      ...Array.from({ length: 8 }, (_, i) => ({
        headline: `n${i}`,
        articles: [
          {
            id: 50 + i,
            title: `n${i}`,
            sourceId: 'openai',
            seenAt: i === 0 ? 'not a date' : `2026-12-1${i}T00:00:00.000Z`,
          },
        ],
      })),
    ];
    const ranked = rankGroups(groups, 10, { maxPerSource: 5, sourceDecayHours: 6 });
    expect(ranked.filter((g) => g.articles[0]?.sourceId === 'verge-ai')).toHaveLength(5);
    expect(ranked.filter((g) => g.articles[0]?.sourceId === 'openai')).toHaveLength(5);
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
