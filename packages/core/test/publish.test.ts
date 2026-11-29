import { describe, expect, test } from 'vitest';
import type { PublishedEpisodeMeta, RenderedStory } from '../src/index.ts';
import {
  APP_CSS_BODY,
  APP_JS_BODY,
  BOOT_JS_BODY,
  escapeHtml,
  fnv1aHex,
  formatAudioMmSs,
  getPublishedStaticAssets,
  inferStoryCategory,
  isSafeLinkUrl,
  PUBLISHED_ASSET_PATHS,
  renderPublishedEditionHtml,
  renderPublishedEditionJson,
  renderPublishedIndexHtml,
  renderPublishedIndexJson,
} from '../src/index.ts';

function story(overrides: Partial<RenderedStory> = {}): RenderedStory {
  return {
    headlineEn: 'Nvidia posts record revenue',
    summaryEn: 'Nvidia reported record quarterly revenue.',
    headlineZh: '英伟达营收创纪录',
    summaryZh: '英伟达公布创纪录的季度营收。',
    vocabulary: [{ term: 'revenue', definitionEn: 'Income from sales', glossZh: '营收' }],
    sources: [{ name: 'Example Feed', url: 'https://example.com/story' }],
    ...overrides,
  };
}

const edition = { date: '2026-11-23', stories: [story()], missingSources: ['qbitai'] };

describe('renderPublishedEditionHtml safety (Step 12)', () => {
  test('a summary containing <script> renders escaped, never as markup', () => {
    const html = renderPublishedEditionHtml({
      ...edition,
      stories: [story({ summaryEn: 'Big news <script>alert(1)</script> & "quotes"' })],
    });
    expect(html).toContain('Big news &lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;quotes&quot;');
    expect(html).not.toContain('<script>alert(1)</script>');
  });

  test('escapes headlines, vocabulary and source names too', () => {
    const html = renderPublishedEditionHtml({
      ...edition,
      stories: [
        story({
          headlineEn: '<img src=x onerror=alert(1)>',
          vocabulary: [{ term: '<b>term</b>', definitionEn: 'a & b', glossZh: '释义' }],
          sources: [{ name: '<i>Feed</i>', url: 'https://example.com/story' }],
        }),
      ],
    });
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('<strong>&lt;b&gt;term&lt;/b&gt;</strong> — a &amp; b');
    expect(html).toContain('<a href="https://example.com/story">&lt;i&gt;Feed&lt;/i&gt;</a>');
    expect(html).not.toContain('<img src=x');
  });

  test('a javascript: link renders as plain text with no anchor', () => {
    const html = renderPublishedEditionHtml({
      ...edition,
      stories: [story({ sources: [{ name: 'Evil Feed', url: 'javascript:alert(1)' }] })],
    });
    expect(html).toContain('Sources: Evil Feed');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('<a href="javascript');
  });

  test('data: and other non-http schemes also render as plain text', () => {
    for (const url of ['data:text/html,<script>1</script>', 'ftp://example.com/x', 'not a url', '']) {
      const html = renderPublishedEditionHtml({ ...edition, stories: [story({ sources: [{ name: 'F', url }] })] });
      expect(html).toContain('Sources: F');
      expect(html).not.toContain(`<a href="${url}"`);
      expect(isSafeLinkUrl(url)).toBe(false);
    }
  });

  test('http and https links render as anchors', () => {
    for (const url of ['http://example.com/a', 'https://example.com/b?x=1&y=2']) {
      const html = renderPublishedEditionHtml({ ...edition, stories: [story({ sources: [{ name: 'F', url }] })] });
      expect(html).toContain(`<a href="${url.replace(/&/g, '&amp;')}">F</a>`);
      expect(isSafeLinkUrl(url)).toBe(true);
    }
  });
});

describe('published rendering determinism', () => {
  test('the same edition input renders identical bytes twice (page and JSON)', () => {
    expect(renderPublishedEditionHtml(edition)).toBe(renderPublishedEditionHtml(edition));
    expect(renderPublishedEditionJson(edition)).toBe(renderPublishedEditionJson(edition));
  });

  test('the edition JSON has the stable shape: date, count, missing sources, bilingual stories', () => {
    const parsed = JSON.parse(renderPublishedEditionJson(edition)) as Record<string, unknown>;
    expect(Object.keys(parsed)).toEqual(['date', 'storyCount', 'missingSources', 'stories']);
    expect(parsed).toMatchObject({ date: '2026-11-23', storyCount: 1, missingSources: ['qbitai'] });
    const stories = parsed.stories as { headlineZh: string; sources: { url: string }[] }[];
    expect(stories[0]?.headlineZh).toBe('英伟达营收创纪录');
    expect(stories[0]?.sources[0]?.url).toBe('https://example.com/story');
  });

  test('no wall-clock value appears in any rendered output or static asset', () => {
    const all = [
      renderPublishedEditionHtml(edition),
      renderPublishedEditionJson(edition),
      renderPublishedIndexHtml([{ date: '2026-11-23', storyCount: 1, missingSources: [] }]),
      renderPublishedIndexJson([{ date: '2026-11-23', storyCount: 1, missingSources: [] }]),
      ...getPublishedStaticAssets().map((a) => a.body),
    ].join('\n');
    expect(all).not.toMatch(/\d{2}:\d{2}:\d{2}/);
  });
});

describe('published archive index', () => {
  const entries = [
    { date: '2026-11-21', storyCount: 3, missingSources: [] },
    { date: '2026-11-23', storyCount: 1, missingSources: ['qbitai'] },
    { date: '2026-11-22', storyCount: 2, missingSources: [] },
  ];

  test('lists each published date exactly once, descending, in HTML and JSON', () => {
    const withDupe = [...entries, { date: '2026-11-22', storyCount: 99, missingSources: [] }];
    const html = renderPublishedIndexHtml(withDupe);
    for (const date of ['2026-11-21', '2026-11-22', '2026-11-23']) {
      expect(html.match(new RegExp(`/editions/${date}/`, 'g'))).toHaveLength(1);
    }
    expect(html.indexOf('2026-11-23')).toBeLessThan(html.indexOf('2026-11-22'));
    expect(html.indexOf('2026-11-22')).toBeLessThan(html.indexOf('2026-11-21'));
    const parsed = JSON.parse(renderPublishedIndexJson(withDupe)) as { editions: { date: string }[] };
    expect(parsed.editions.map((e) => e.date)).toEqual(['2026-11-23', '2026-11-22', '2026-11-21']);
  });

  test('renders podcast badges and escaped leadHeadlines while preserving single link per date', () => {
    const html = renderPublishedIndexHtml([
      {
        date: '2026-11-27',
        storyCount: 18,
        missingSources: [],
        leadHeadlines: { en: 'Top <AI> shift', zh: '头版 <AI> 动态' },
        hasPodcastEn: true,
        hasPodcastZh: true,
      },
    ]);
    expect(html.match(/\/editions\/2026-11-27\//g)).toHaveLength(1);
    expect(html).toContain('<h1>AI News · AI 新闻</h1>');
    expect(html).toContain('🎧 EN');
    expect(html).toContain('🎧 中文');
    expect(html).toContain('Top &lt;AI&gt; shift');
    expect(html).toContain('头版 &lt;AI&gt; 动态');
  });

  test('index rendering is deterministic', () => {
    expect(renderPublishedIndexHtml(entries)).toBe(renderPublishedIndexHtml(entries));
    expect(renderPublishedIndexJson(entries)).toBe(renderPublishedIndexJson(entries));
  });
});

describe('strict CSP, static assets, episodes, and bundle budget (Phase 2)', () => {
  const readyEn: PublishedEpisodeMeta = {
    editionDate: '2026-11-27',
    language: 'en',
    status: 'ready',
    hosts: ['Mia', 'Leo'],
    audioKey: 'audio/2026-11-27-en-v1.mp3',
    durationSec: 615,
    deepStoryCount: 2,
    chapters: [
      { index: 0, title: 'Cold open', startSec: 0 },
      { index: 1, title: '1 · Nvidia server chips', startSec: 22, storyIndex: 1 },
      { index: 3, title: '3 · Brief deep-dive', startSec: 185, storyIndex: 3 },
    ],
    transcript: [
      {
        speaker: 'Mia',
        kind: 'cold-open',
        text: 'Good morning <listeners> & friends.',
        chapterIndex: 0,
        startSec: 0,
      },
      {
        speaker: 'Leo',
        kind: 'news',
        text: 'Nvidia paused server chip deliveries.',
        chapterIndex: 1,
        startSec: 22,
      },
    ],
  };

  test('emits zero inline scripts, zero style tags/attributes, and zero JS CSSOM .style mutations', () => {
    const htmlPages = [
      renderPublishedEditionHtml({
        date: '2026-11-27',
        prevDate: '2026-11-26',
        nextDate: '2026-11-28',
        stories: Array.from({ length: 5 }, (_, i) => story({ storyId: i + 1 })),
        missingSources: ['qbitai'],
        episodes: { en: readyEn },
      }),
      renderPublishedIndexHtml([{ date: '2026-11-27', storyCount: 5, missingSources: [] }]),
    ];

    for (const html of htmlPages) {
      const scriptTags = html.match(/<script\b[^>]*>/gi) ?? [];
      expect(scriptTags.length).toBeGreaterThan(0);
      for (const tag of scriptTags) {
        expect(tag).toMatch(/^<script src="\/assets\/(boot|app)\.[0-9a-f]{10}\.js"(?: defer)?>$/);
      }
      expect(html).not.toMatch(/<style\b/i);
      expect(html).not.toMatch(/\bstyle\s*=/i);
      expect(html).not.toMatch(/\bon[a-z]+\s*=/i);
    }

    for (const asset of getPublishedStaticAssets()) {
      if (asset.contentType.startsWith('image/svg+xml')) {
        expect(asset.body).not.toMatch(/\bstyle\s*=/i);
      }
    }

    expect(BOOT_JS_BODY).not.toMatch(/\.style\b/);
    expect(APP_JS_BODY).not.toMatch(/\.style\b/);
    expect(BOOT_JS_BODY).not.toContain('Date.now');
    expect(APP_JS_BODY).not.toContain('Date.now');
  });

  test('getPublishedStaticAssets returns 7 deterministic hashed & PWA assets', () => {
    const assets = getPublishedStaticAssets();
    expect(assets).toHaveLength(7);
    expect(assets.map((a) => a.key)).toEqual([
      PUBLISHED_ASSET_PATHS.bootJs,
      PUBLISHED_ASSET_PATHS.appCss,
      PUBLISHED_ASSET_PATHS.appJs,
      'pub/static/manifest.webmanifest',
      'pub/static/icon-192.svg',
      'pub/static/icon-512.svg',
      'pub/static/apple-touch-icon.svg',
    ]);
    expect(PUBLISHED_ASSET_PATHS.bootJs).toBe(`assets/boot.${fnv1aHex(BOOT_JS_BODY)}.js`);
    expect(PUBLISHED_ASSET_PATHS.appCss).toBe(`assets/app.${fnv1aHex(APP_CSS_BODY)}.css`);
    expect(PUBLISHED_ASSET_PATHS.appJs).toBe(`assets/app.${fnv1aHex(APP_JS_BODY)}.js`);
  });

  test('renders ready, generating, and unavailable episode states across en and zh', () => {
    const stories = [
      story({ storyId: 1, headlineEn: 'Chip export shift' }),
      story({ storyId: 2, headlineEn: 'Agent benchmark win' }),
      story({ storyId: 3, headlineEn: 'Open-source model release' }),
    ];

    const htmlReadyAndGen = renderPublishedEditionHtml({
      date: '2026-11-27',
      stories,
      missingSources: ['qbitai'],
      episodes: {
        en: readyEn,
        zh: {
          editionDate: '2026-11-27',
          language: 'zh',
          status: 'generating',
          hosts: ['小雨', '阿哲'],
          chapters: [],
          transcript: [],
        },
      },
    });

    expect(htmlReadyAndGen).toContain('data-episode-panel="en" data-episode-status="ready"');
    expect(htmlReadyAndGen).toContain('data-audio-src="/audio/2026-11-27-en-v1.mp3"');
    expect(htmlReadyAndGen).toContain('10:15');
    expect(htmlReadyAndGen).toContain('data-seek-lang="en" data-seek-sec="22"');
    expect(htmlReadyAndGen).toContain('data-seek-lang="en" data-seek-sec="185"');
    expect(htmlReadyAndGen).toContain('Good morning &lt;listeners&gt; &amp; friends.');
    expect(htmlReadyAndGen).toContain('data-episode-panel="zh" data-episode-status="generating"');
    expect(htmlReadyAndGen).toContain('双人播客生成中 (小雨 &amp; 阿哲)…');
    expect(htmlReadyAndGen).toContain('id="mini-player"');
    expect(htmlReadyAndGen).toContain('class="player-scrubber"');
    expect(htmlReadyAndGen).toContain('量子位 (qbitai)');

    const htmlUnavail = renderPublishedEditionHtml({
      date: '2026-11-27',
      stories: [story()],
      missingSources: [],
    });
    expect(htmlUnavail).toContain('data-episode-panel="en" data-episode-status="unavailable"');
    expect(htmlUnavail).toContain('data-episode-panel="zh" data-episode-status="unavailable"');
    expect(htmlUnavail).not.toContain('id="mini-player"');

    const jsonWithEpisodes = JSON.parse(
      renderPublishedEditionJson({
        date: '2026-11-27',
        stories: [story()],
        missingSources: [],
        episodes: { en: readyEn },
      }),
    ) as Record<string, unknown>;
    expect(Object.keys(jsonWithEpisodes)).toEqual(['date', 'storyCount', 'missingSources', 'stories', 'episodes']);
  });

  test('formats durations strictly as m:ss and infers deterministic story categories', () => {
    expect(formatAudioMmSs(0)).toBe('0:00');
    expect(formatAudioMmSs(155)).toBe('2:35');
    expect(formatAudioMmSs(615)).toBe('10:15');
    expect(formatAudioMmSs(3725)).toBe('62:05');
    expect(formatAudioMmSs(3725)).not.toMatch(/\d{2}:\d{2}:\d{2}/);

    expect(inferStoryCategory(story({ headlineEn: 'Nvidia pauses server chips', headlineZh: '英伟达暂停芯片' }))).toBe(
      'chips',
    );
    expect(
      inferStoryCategory(
        story({
          headlineEn: '20 coding agents top benchmark',
          headlineZh: '20 个智能体登顶',
          summaryEn: 'Agents won.',
        }),
      ),
    ).toBe('agents');
    expect(
      inferStoryCategory(
        story({
          headlineEn: 'Hugging Face releases open-source toolkit',
          headlineZh: '开源工具包发布',
          summaryEn: 'Apache 2.',
        }),
      ),
    ).toBe('open-source');
    expect(
      inferStoryCategory(
        story({ headlineEn: 'Senate debates export controls', headlineZh: '出口管制法案', summaryEn: 'New policy.' }),
      ),
    ).toBe('policy');
  });

  test('stays strictly under the 60,000-byte uncompressed bundle budget for an 18-story edition', () => {
    const eighteenStories = Array.from({ length: 18 }, (_, i) =>
      story({
        storyId: i + 1,
        headlineEn: `Story ${i + 1}: Frontier reasoning models cut production latency across cloud clusters`,
        summaryEn:
          'Engineers reported substantial gains in inference throughput and KV-cache efficiency across benchmarked deployments.',
        headlineZh: `第 ${i + 1} 条：前沿推理大模型显著降低云端集群生产延迟`,
        summaryZh: '工程团队公布了推理吞吐量与键值缓存效率的显著提升，并在公开基准测试中完成验证。',
        whyItMattersEn: i < 2 ? 'Lowers multi-step agent serving cost in production.' : '',
        whyItMattersZh: i < 2 ? '显著降低生产环境中多步智能体的推理成本。' : '',
        vocabulary: [{ term: `kv_cache_${i + 1}`, definitionEn: 'Cached attention state', glossZh: '键值缓存' }],
      }),
    );
    const html = renderPublishedEditionHtml({
      date: '2026-11-27',
      prevDate: '2026-11-26',
      stories: eighteenStories,
      missingSources: ['qbitai'],
    });
    const totalBytes =
      Buffer.byteLength(html) +
      Buffer.byteLength(BOOT_JS_BODY) +
      Buffer.byteLength(APP_CSS_BODY) +
      Buffer.byteLength(APP_JS_BODY);
    expect(totalBytes).toBeLessThan(60_000);
  });
});

describe('escapeHtml', () => {
  test('escapes the five HTML-significant characters', () => {
    expect(escapeHtml(`<a href="x">&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  });

  test('leaves CJK and ordinary text unchanged', () => {
    expect(escapeHtml('中文标题，标点。plain text 123')).toBe('中文标题，标点。plain text 123');
  });
});
