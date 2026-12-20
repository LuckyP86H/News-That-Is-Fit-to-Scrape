import { schema } from '@newsroom/core/db';
import { eq } from 'drizzle-orm';
import { describe, expect, test } from 'vitest';
import { createActivities } from '../src/activities/index.ts';
import { NOW, testDeps } from './helpers.ts';

function seed(deps: ReturnType<typeof testDeps>) {
  const at = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
  deps.db
    .insert(schema.articles)
    .values([
      {
        sourceId: 'verge-ai',
        canonicalUrl: 'https://a.test/1',
        title: 'Nvidia reports record revenue on AI chip demand',
        firstSeenAt: at(2),
      },
      {
        sourceId: 'techcrunch-ai',
        canonicalUrl: 'https://b.test/1',
        title: 'Nvidia record revenue on strong AI chip demand',
        firstSeenAt: at(1),
      },
      {
        sourceId: 'openai',
        canonicalUrl: 'https://c.test/1',
        title: 'OpenAI announces a new reasoning model',
        firstSeenAt: at(3),
      },
      {
        sourceId: 'openai',
        canonicalUrl: 'https://c.test/old',
        title: 'Something from last week',
        firstSeenAt: at(24 * 7),
      },
    ])
    .run();
}

describe('clusterStories', () => {
  test('groups the same event across sources, skips old articles, and is safe to rerun', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    seed(deps);

    const ids = await acts.clusterStories({ editionDate: '2026-11-22' });
    expect(ids).toHaveLength(2); // the Nvidia pair is one story; the week-old article is ignored

    const links = deps.db.select().from(schema.storyArticles).all();
    expect(links).toHaveLength(3);

    expect(await acts.clusterStories({ editionDate: '2026-11-22' })).toEqual(ids);
    expect(deps.db.select().from(schema.storyArticles).all()).toHaveLength(3);
  });
});

// ---------------------------------------------------------------------------
// Reserve-pool selection (PR #67, proposal 2.1/2.2). Every fixture is synthetic
// (public-repo rule): made-up outlets, people and models with the audited
// fault shapes of the 2026-12-16 "20/20 green" run.
// ---------------------------------------------------------------------------

const EDITION = '2026-11-22';
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
/** A grounded feed excerpt: past THIN_EXCERPT_CHARS, so no page fetch is needed. */
const fullExcerpt = (title: string) =>
  `${title}. ${'The company described the release in a detailed post with figures, limits and availability dates for customers. '.repeat(5)}`;

interface SeedRow {
  sourceId: string;
  title: string;
  url: string;
  excerpt?: string;
  hours?: number;
}

function seedRows(deps: ReturnType<typeof testDeps>, rows: SeedRow[]): Map<string, number> {
  const ids = new Map<string, number>();
  for (const r of rows) {
    const row = deps.db
      .insert(schema.articles)
      .values({
        sourceId: r.sourceId,
        canonicalUrl: r.url,
        title: r.title,
        excerpt: r.excerpt ?? '',
        publishedAt: hoursAgo(r.hours ?? 3),
        firstSeenAt: hoursAgo(1),
      })
      .returning({ id: schema.articles.id })
      .get();
    ids.set(r.title, row.id);
    // HN-owned candidates need a recorded 'yes' relevance verdict to be clusterable.
    if (r.sourceId === 'hackernews')
      deps.db.insert(schema.hnVerdicts).values({ canonicalUrl: r.url, verdict: 'yes' }).run();
  }
  return ids;
}

/** The workflow's reserve-pool path, step by step: select → enrich thin → commit. */
async function reservePoolRun(acts: ReturnType<typeof createActivities>, editionDate = EDITION) {
  const selected = await acts.selectCandidatePool({ editionDate });
  const outcomes: Record<string, string> = {};
  for (const articleId of selected.thinArticleIds) {
    outcomes[articleId] = (await acts.enrichArticleExcerpt({ articleId })).outcome;
  }
  const committed = await acts.commitSufficientStories({ editionDate, poolGroups: selected.poolGroups });
  return { selected, committed, outcomes };
}

const committedHeadlines = (deps: ReturnType<typeof testDeps>) =>
  deps.db
    .select({ headline: schema.stories.headline })
    .from(schema.stories)
    .all()
    .map((s) => s.headline);

const GROUNDED: SeedRow[] = [
  ['techcrunch-ai', 'Brightwell unveils a warehouse robot that sorts parcels by weight'],
  ['huggingface', 'Lumora opens a speech model for regional dialects'],
  ['techcrunch-ai', 'Tessel cuts GPU rental prices for university labs'],
  ['verge-ai', 'Corvid Systems adds memory controls to its office assistant'],
  ['google-ai', 'Pinebrook trains a weather model on ocean buoy readings'],
  ['openai', 'Quintet releases a coding agent benchmark with hidden tests'],
].map(([sourceId, title], i) => ({
  sourceId: sourceId as string,
  title: title as string,
  url: `https://grounded.example.com/${i}`,
  excerpt: fullExcerpt(title as string),
  hours: 2 + i,
}));

/** 2026-12-16 story-338 shape: HN, title names two people, excerpt "" and the page is paywalled. */
const HN_ZERO_BODY: SeedRow = {
  sourceId: 'hackernews',
  title: 'Commerce chief Marlo Venn hints at Quillmark behind Tobias Ferrante media attack',
  url: 'https://news.example.com/2026/venn-quillmark',
  hours: 1,
};
/** 2026-12-16 story-341 shape: HN → twitter.com, excerpt "". */
const HN_TWEET: SeedRow = {
  sourceId: 'hackernews',
  title: 'New Halcyon Flash gains 12 points on the Coding Agent Index',
  url: 'https://twitter.com/halcyonlab/status/1866',
  hours: 1,
};
/** 2026-12-16 story-339 shape: a 337-char "[…]" RSS hook about an unrelated 1910s anecdote. */
const OFF_TOPIC_TEASER: SeedRow = {
  sourceId: 'verge-ai',
  title: 'AI errands are clumsy, chaotic, and maybe great for retail',
  url: 'https://verge.example.com/ai-errands',
  excerpt:
    'In the spring of 1913, a hardware merchant named Ezra Pollard unlocked a narrow shop in Dayton, Ohio, and told customers to take a wicker basket and pull hammers, nails and twine off the shelves themselves instead of reading a list aloud to a clerk. Neighbors lined up around the block, and by the following winter Pollard had […]',
  hours: 1,
};

describe('reserve-pool selection: the 2026-12-16 replay', () => {
  test('(2026-12-16 story-338/339/341) no 0-char, off-topic-teaser or unreadable-host group reaches the writer, even with room left', async () => {
    const pageFetch = (async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      return url === HN_ZERO_BODY.url
        ? new Response('subscribe', { status: 402 })
        : new Response('nf', { status: 404 });
    }) as typeof fetch;
    const deps = testDeps({ pageFetch });
    const acts = createActivities(deps);
    await acts.listSources();
    seedRows(deps, [...GROUNDED, HN_ZERO_BODY, HN_TWEET, OFF_TOPIC_TEASER]);

    const { selected, outcomes } = await reservePoolRun(acts);

    // The tweet never enters the pool (proposal 2.1.1); the others were fetched and failed.
    expect(selected.poolGroups.map((g) => g.headline)).not.toContain(HN_TWEET.title);
    expect(Object.values(outcomes).sort()).toEqual(['http-error', 'paywall']);
    // Only the six grounded stories are committed: 14 slots stay empty rather than
    // being filled with a title-only story (the story-338 failure mode).
    expect(committedHeadlines(deps).sort()).toEqual(GROUNDED.map((g) => g.title).sort());
    // The rejected articles stay unclaimed, so the next edition can retry their pages.
    expect(deps.db.select().from(schema.storyArticles).all()).toHaveLength(GROUNDED.length);
  });
});

// Distinct made-up names and objects: titles built from them share at most
// one token, so groupArticles never merges two of them (Jaccard < 0.5).
const NAMES =
  'Alder Birchwell Cobalt Dunmore Ember Fennel Garnet Hazelrig Indigo Jasperly Kelpie Linden Marigold Nimbus Oakhaven Peregrine Quarry Rosewood Saffron Thistle Umber Vantage Willowby Yarrow Zephyr Ashgrove Bramble Cinder Driftwood Elmstead Foxglove Gableton Heathrow Ivybridge Juniper Kestrel Larkspur Meridian Northcote Ospry'.split(
    ' ',
  );
const OBJECTS =
  'parcels dialects rentals assistants buoys benchmarks invoices clinics tractors kiosks turbines lockers ledgers subtitles glaciers orchards bridges pharmacies harbors vineyards telescopes looms ferries quarries bakeries libraries satellites canals greenhouses museums stadiums shipyards bicycles foundries hangars observatories lighthouses granaries tunnels aqueducts'.split(
    ' ',
  );
const title = (i: number, verb = 'ships') => `${NAMES[i]} ${verb} ${OBJECTS[i]}`;
const ZH_TITLES = [
  '国产人形机器人灵巧手刷新精密装配纪录',
  '开源多模态大模型推理显存占用降低一半',
  '自动驾驶端到端视觉规划系统通过冬季路测',
  '科学计算超算中心部署异构算力调度平台',
  '语音合成引擎支持方言实时情感韵律转换',
  '农业无人机绘制果园冠层氮含量分布图',
  '医疗影像实验室验证胸片分诊辅助工具',
  '电网调度强化学习控制器投入试运行',
  '卫星星座测试在轨高光谱火情探测器',
  '材料研究所发现固态电解质晶体新家族',
];

describe('reserve-pool selection: operator record, caps, retries and races', () => {
  const thinNote = (t: string) => `${t}: a one-line note.`;

  test('(2026-12-16 story-338/339/341) every candidate the gate turns away is recorded with its reason', async () => {
    const pageFetch = (async () => new Response('subscribe', { status: 402 })) as unknown as typeof fetch;
    const deps = testDeps({ pageFetch });
    const acts = createActivities(deps);
    await acts.listSources();
    const thin: SeedRow = {
      sourceId: 'google-ai',
      title: 'Ridgeway adds offline maps to its field assistant',
      url: 'https://thin.example.com/ridgeway',
      excerpt: 'Ridgeway adds offline maps.',
    };
    const sources = ['techcrunch-ai', 'verge-ai', 'huggingface', 'google-ai', 'openai'];
    seedRows(deps, [
      ...Array.from({ length: 20 }, (_, i) => ({
        sourceId: sources[i % sources.length] ?? 'openai',
        title: title(i),
        url: `https://g.example.com/${i}`,
        excerpt: fullExcerpt(title(i)),
        hours: 2 + i,
      })),
      HN_ZERO_BODY,
      HN_TWEET,
      OFF_TOPIC_TEASER,
      thin,
    ]);

    const { selected, committed } = await reservePoolRun(acts);
    const skipped = [
      ...((selected as { skipped?: unknown[] }).skipped ?? []),
      ...((committed as { skipped?: unknown[] }).skipped ?? []),
    ];

    expect(deps.db.select().from(schema.stories).all()).toHaveLength(20);
    expect(skipped).toEqual(
      expect.arrayContaining([
        { headline: HN_TWEET.title, sourceId: 'hackernews', reason: 'unreadable-host' },
        { headline: HN_ZERO_BODY.title, sourceId: 'hackernews', reason: 'empty' },
        { headline: OFF_TOPIC_TEASER.title, sourceId: 'verge-ai', reason: 'off-topic-teaser' },
        // Thin but on-topic: not needed, because 20 grounded stories filled the edition.
        { headline: thin.title, sourceId: 'google-ai', reason: 'thin' },
      ]),
    );
    expect(skipped).toHaveLength(4);
  });

  test('the per-source cap counts stories already chosen from the grounded tier', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    const others = [
      'verge-ai',
      'verge-ai',
      'verge-ai',
      'huggingface',
      'huggingface',
      'google-ai',
      'google-ai',
      'openai',
      'openai',
      'deepmind',
    ];
    let n = 0;
    const next = () => n++;
    seedRows(deps, [
      // 15 grounded: 5 from techcrunch-ai (its cap), 10 from others.
      ...Array.from({ length: 5 }, (_, i) => {
        const t = title(next());
        return {
          sourceId: 'techcrunch-ai',
          title: t,
          url: `https://tc.example.com/full-${i}`,
          excerpt: fullExcerpt(t),
          hours: 10 + i,
        };
      }),
      ...others.map((sourceId, i) => {
        const t = title(next());
        return { sourceId, title: t, url: `https://o.example.com/full-${i}`, excerpt: fullExcerpt(t), hours: 10 + i };
      }),
      // Newer thin items from the capped outlet, older thin items from others.
      ...Array.from({ length: 6 }, (_, i) => {
        const t = title(next(), 'drafts');
        return {
          sourceId: 'techcrunch-ai',
          title: t,
          url: `https://tc.example.com/thin-${i}`,
          excerpt: thinNote(t),
          hours: 1 + i,
        };
      }),
      ...['verge-ai', 'huggingface', 'google-ai', 'openai', 'deepmind'].map((sourceId, i) => {
        const t = title(next(), 'drafts');
        return { sourceId, title: t, url: `https://o.example.com/thin-${i}`, excerpt: thinNote(t), hours: 30 + i };
      }),
    ]);

    await reservePoolRun(acts);

    const tc = deps.db
      .select({ sourceId: schema.articles.sourceId })
      .from(schema.storyArticles)
      .innerJoin(schema.articles, eq(schema.articles.id, schema.storyArticles.articleId))
      .all()
      .filter((r) => r.sourceId === 'techcrunch-ai');
    expect(deps.db.select().from(schema.stories).all()).toHaveLength(20);
    expect(tc).toHaveLength(5);
  });

  test('a top-up rerun counts the stories already in the edition against the zh floor and the cap', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    // An earlier attempt already committed 16 stories: 4 zh, 5 techcrunch-ai, 7 others.
    const existing: [string, string][] = [
      ...ZH_TITLES.slice(0, 4).map((t) => ['qbitai', t] as [string, string]),
      ...Array.from({ length: 5 }, (_, i) => ['techcrunch-ai', title(i)] as [string, string]),
      ...['huggingface', 'google-ai', 'openai', 'deepmind', 'huggingface', 'google-ai', 'openai'].map(
        (s, i) => [s, title(5 + i)] as [string, string],
      ),
    ];
    const ids = seedRows(
      deps,
      existing.map(([sourceId, t], i) => ({
        sourceId,
        title: t,
        url: `https://e.example.com/${i}`,
        excerpt: fullExcerpt(t),
        hours: 20,
      })),
    );
    for (const [, t] of existing) {
      const story = deps.db
        .insert(schema.stories)
        .values({ editionDate: EDITION, headline: t })
        .returning({ id: schema.stories.id })
        .get();
      deps.db
        .insert(schema.storyArticles)
        .values({ storyId: story.id, articleId: ids.get(t) ?? -1 })
        .run();
    }
    // New candidates: zh and techcrunch-ai items, plus verge-ai items.
    seedRows(deps, [
      ...ZH_TITLES.slice(4).map((t, i) => ({
        sourceId: 'qbitai',
        title: t,
        url: `https://q.example.com/${i}`,
        excerpt: fullExcerpt(t),
        hours: 8 + i,
      })),
      ...Array.from({ length: 6 }, (_, i) => {
        const t = title(12 + i, 'drafts');
        return {
          sourceId: 'techcrunch-ai',
          title: t,
          url: `https://tc.example.com/new-${i}`,
          excerpt: fullExcerpt(t),
          hours: 1 + i,
        };
      }),
      ...Array.from({ length: 6 }, (_, i) => {
        const t = title(18 + i, 'paints');
        return {
          sourceId: 'verge-ai',
          title: t,
          url: `https://v.example.com/new-${i}`,
          excerpt: fullExcerpt(t),
          hours: 2 + i,
        };
      }),
    ]);

    await reservePoolRun(acts);

    const mix = deps.db
      .select({ sourceId: schema.articles.sourceId })
      .from(schema.storyArticles)
      .innerJoin(schema.articles, eq(schema.articles.id, schema.storyArticles.articleId))
      .all();
    expect(deps.db.select().from(schema.stories).all()).toHaveLength(20);
    const count = (s: string) => mix.filter((r) => r.sourceId === s).length;
    expect(count('techcrunch-ai')).toBe(5); // already at the cap
    expect(count('qbitai')).toBeLessThanOrEqual(5); // floor already met: no forced zh top-up
    expect(count('verge-ai')).toBeGreaterThanOrEqual(3);
  });

  test('commit is idempotent on retry after a lost completion, and never claims an article another edition took meanwhile', async () => {
    const deps = testDeps();
    const acts = createActivities(deps);
    await acts.listSources();
    const ids = seedRows(deps, GROUNDED);
    const selected = await acts.selectCandidatePool({ editionDate: EDITION });

    // Another edition claims one pool article between the two phases.
    const raced = GROUNDED[0]?.title ?? '';
    const other = deps.db
      .insert(schema.stories)
      .values({ editionDate: '2026-11-21', headline: raced })
      .returning({ id: schema.stories.id })
      .get();
    deps.db
      .insert(schema.storyArticles)
      .values({ storyId: other.id, articleId: ids.get(raced) ?? -1 })
      .run();

    const first = await acts.commitSufficientStories({ editionDate: EDITION, poolGroups: selected.poolGroups });
    const retry = await acts.commitSufficientStories({ editionDate: EDITION, poolGroups: selected.poolGroups });
    const storyIds = (r: unknown) => (Array.isArray(r) ? r : (r as { storyIds: number[] }).storyIds);
    expect(storyIds(retry)).toEqual(storyIds(first));
    expect(storyIds(first)).toHaveLength(GROUNDED.length - 1);
    expect(deps.db.select().from(schema.storyArticles).all()).toHaveLength(GROUNDED.length);
  });
});
