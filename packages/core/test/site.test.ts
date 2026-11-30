// Step 13: the reading pages' structure, states and weight. All data is invented.
import { gzipSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import {
  dateLabels,
  type PublishedEditionInput,
  publishedEditionJson,
  renderPublishedEditionHtml,
  renderPublishedIndexHtml,
  SITE_ASSETS,
  siteStaticFiles,
} from '../src/index.ts';
import { contentHash, minifyCss } from '../src/site/assets.ts';
import { fixtureEpisode, fixtureStories } from './site-fixture.ts';

const DATE = '2026-11-27';
const stories = fixtureStories();
const episodes = { en: fixtureEpisode(DATE, 'en', stories), zh: fixtureEpisode(DATE, 'zh', stories) };
const edition: PublishedEditionInput = {
  date: DATE,
  stories,
  missingSources: ['qbitai'],
  episodes,
  previousDate: '2026-11-26',
  nextDate: '2026-11-28',
};
const html = renderPublishedEditionHtml(edition);
const count = (text: string, part: string | RegExp) => text.split(part).length - 1;
const bytes = (body: string | Uint8Array) => Buffer.byteLength(body);

/** What the Content-Security-Policy would block: inline script, style and handlers, and other hosts. */
function expectStrictCsp(page: string) {
  expect(page).not.toMatch(/<style[\s>]/);
  expect(page).not.toMatch(/\sstyle=/);
  expect(page).not.toMatch(/\son[a-z]+=/);
  for (const tag of page.match(/<script[^>]*>[^<]*<\/script>/g) ?? []) {
    expect(tag).toMatch(/^<script src="\/assets\/[a-z]+-[0-9a-f]{12}\.js"( defer)?><\/script>$/);
  }
  expect(count(page, '<script')).toBe(page.match(/<script src=/g)?.length ?? 0);
  for (const [, url] of page.matchAll(/(?:src|<link[^>]*href)="([^"]*)"/g)) expect(url).toMatch(/^\/(?!\/)/);
}

describe('edition page', () => {
  test('one lead, two featured stories, then the list, all closed', () => {
    expect(count(html, 'class="s lead"')).toBe(1);
    expect(count(html, 'class="s feat"')).toBe(2);
    expect(count(html, 'class="s row"')).toBe(17);
    expect(html).not.toMatch(/<details[^>]* open/);
    expect(html).toContain('<details class="v"><summary data-n="3"></summary>');
  });

  test('both languages are in the page, tagged, with radios for the tabs and no script needed', () => {
    for (const s of stories) {
      expect(html).toContain(`<span class="zh" lang="zh-Hans">${s.headlineZh}</span>`);
      expect(html).toContain(`<span class="en">${s.headlineEn}</span>`);
    }
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('<input type="radio" name="lang" id="l-en" checked>');
    expect(html).toContain('<input type="radio" name="lang" id="l-zh">');
    expect(count(html, '<label class="alt"><input type="checkbox">')).toBe(stories.length);
    expect(count(html, '<audio controls preload="none"')).toBe(2);
  });

  test('what happened comes before why it matters, in the teaser and when expanded', () => {
    expect(count(html, '<span class="dek">')).toBe(3);
    expect(count(html, '<p class="why">')).toBe(2 * stories.filter((s) => s.whyEn).length);
    expect(html.indexOf(`<p>${stories[0]?.summaryEn}</p>`)).toBeLessThan(html.indexOf('<p class="why">'));
    const without = renderPublishedEditionHtml({
      ...edition,
      stories: stories.map((s) => ({ ...s, whyEn: undefined, whyZh: undefined })),
    });
    expect(without).not.toContain('class="why"');
  });

  test('headline-only stories are marked, and no others', () => {
    const n = stories.filter((s) => s.basis === 'headline').length;
    expect(n).toBeGreaterThan(0);
    expect(count(html, '<i></i>')).toBe(n);
    expect(count(html, '<p class="note"></p>')).toBe(n);
  });

  test('the topic filter appears only when there are two topics to choose between', () => {
    expect(html).toContain('<input type="radio" name="cat" id="c-all" checked>');
    expect(html).toContain('id="c-models"');
    const one = renderPublishedEditionHtml({
      ...edition,
      stories: stories.map((s) => ({ ...s, category: undefined })),
    });
    expect(one).not.toContain('class="chips"');
  });

  test('previous and next days link, missing sources are named, dates carry the weekday', () => {
    expect(html).toContain('rel="prev" href="/editions/2026-11-26/"');
    expect(html).toContain('rel="next" href="/editions/2026-11-28/"');
    expect(html).toContain('Unavailable today: 量子位');
    expect(html).toContain('Friday, November 27');
    expect(html).toContain('11月27日 星期五');
    const alone = renderPublishedEditionHtml({ ...edition, previousDate: undefined, nextDate: undefined });
    expect(alone).not.toContain('rel="prev"');
    expect(alone).not.toContain('rel="next"');
  });

  test('a story discussed in an episode records where that chapter starts', () => {
    expect(html).toMatch(/class="s lead" id="s1" data-c="models" data-en="8" data-zh="8"/);
    expect(count(html, ' data-en="')).toBe(5);
  });

  test('the listen card plays the gated audio path and never a token path; transcript JSON is linked', () => {
    expect(html).toContain(`<audio controls preload="none" src="/${episodes.en.audioKey}">`);
    expect(html).toContain(`data-json="/episodes/${DATE}-zh.json"`);
    expect(html).toContain('AI voices reading an AI-written digest');
    expect(html).toContain('Add to your podcast app');
    expect(html).toContain('添加到播客应用');
    expect(html).not.toMatch(/\/pub\/(?!static\/)/);
  });

  test('a language with no episode shows no box, and a page with none has no column or player', () => {
    const onlyEn = renderPublishedEditionHtml({ ...edition, episodes: { en: episodes.en } });
    expect(onlyEn).not.toContain('这一期没有中文播客');
    expect(onlyEn).toContain('<aside');
    expect(onlyEn).toContain(SITE_ASSETS.player.key);
    const none = renderPublishedEditionHtml({ ...edition, episodes: undefined });
    expect(none).not.toContain('<aside');
    expect(none).toContain('class="w solo"');
    expect(none).not.toContain(SITE_ASSETS.player.key);
    expect(none).not.toContain('<audio');
    expect(none).not.toContain('<dialog');
  });

  test('an episode of another date or with a key outside audio/ is not played', () => {
    for (const bad of [
      { ...episodes.en, date: '2026-11-26' },
      { ...episodes.en, audioKey: 'https://elsewhere.example/a.mp3' },
      { ...episodes.en, audioKey: 'audio/../index.html' },
      { ...episodes.en, audioKey: 'editions/x.mp3' },
    ]) {
      expect(renderPublishedEditionHtml({ ...edition, episodes: { en: bad } })).not.toContain('<audio');
    }
  });

  test('every new field is escaped', () => {
    const evil = '"><img src=x onerror=alert(1)>';
    const page = renderPublishedEditionHtml({
      ...edition,
      stories: stories.map((s) => ({
        ...s,
        headlineZh: evil,
        summaryZh: evil,
        whyEn: evil,
        whyZh: evil,
        category: evil as never,
        vocabulary: [{ term: evil, definitionEn: evil, glossZh: evil }],
        sources: [{ name: evil, url: `https://example.com/${evil}` }],
      })),
      missingSources: [evil],
      episodes: { en: { ...episodes.en, title: evil, hosts: [evil] } },
    });
    expect(page).not.toContain('<img');
    expect(page).toContain('&quot;&gt;&lt;img');
  });

  test('nothing the strict Content-Security-Policy would block', () => {
    expectStrictCsp(html);
    expectStrictCsp(renderPublishedIndexHtml([{ date: DATE, storyCount: 20, missingSources: [] }], edition));
  });

  test('deterministic with episodes', () => {
    expect(renderPublishedEditionHtml(structuredClone(edition))).toBe(html);
  });

  test('an empty edition renders', () => {
    const empty = renderPublishedEditionHtml({ date: DATE, stories: [], missingSources: [] });
    expect(empty).toContain('No stories today.');
    expect(empty).toContain('今天没有新闻。');
  });
});

describe('front page', () => {
  const entries = [
    {
      date: '2026-11-26',
      storyCount: 16,
      missingSources: ['openai'],
      leadHeadlineEn: 'Older lead',
      leadHeadlineZh: '旧头条',
    },
    { date: DATE, storyCount: 20, missingSources: [], leadHeadlineEn: 'x', leadHeadlineZh: 'y' },
  ];

  test('the newest edition comes first with its podcast and top headlines, then past editions', () => {
    const page = renderPublishedIndexHtml(entries, edition);
    expect(page).toContain('Latest edition');
    expect(page).toContain('class="lc"');
    expect(page).toContain(`href="/editions/${DATE}/#s1"`);
    expect(count(page, '<a class="hit"')).toBe(5);
    expect(page).toContain('Read all 20 stories');
    expect(page).toContain('Thu, Nov 26');
    expect(page).toContain('Older lead');
    expect(page).toContain('Unavailable: OpenAI News');
    expect(page.indexOf('Latest edition')).toBeLessThan(page.indexOf('Past editions'));
    expect(count(page, '<li>')).toBe(1);
  });

  test('a long archive stays small: older editions are listed by date', () => {
    const many = Array.from({ length: 200 }, (_, i) => ({
      date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
      storyCount: 20,
      missingSources: [],
      leadHeadlineEn: 'A headline of ordinary length about a model release',
      leadHeadlineZh: '一条普通长度的模型发布标题',
    }));
    const page = renderPublishedIndexHtml(many);
    expect(count(page, '<li>')).toBe(30);
    expect(page).toContain('href="/editions/2026-01-01/"');
    expect(bytes(page)).toBeLessThan(40_000);
  });

  test('no editions yet', () => {
    expect(renderPublishedIndexHtml([])).toContain('No editions published yet.');
  });
});

describe('dates', () => {
  test('formats from the string, with the weekday and no time-zone shift', () => {
    expect(dateLabels('2026-11-27')).toMatchObject({ longEn: 'Friday, November 27', shortZh: '11月27日 周五' });
    expect(dateLabels('2027-01-01').shortEn).toBe('Fri, Jan 1');
    expect(dateLabels('nonsense').longEn).toBe('nonsense');
  });
});

describe('edition JSON', () => {
  test('keeps the old fields and adds the new ones', () => {
    const json = publishedEditionJson(edition);
    expect(json.schemaVersion).toBe(2);
    expect(json.stories[0]).toMatchObject({ storyId: 1, category: 'models', importance: 5, basis: 'article' });
    expect(json.stories[0]?.whyZh).not.toBe('');
    const bare = publishedEditionJson({
      date: DATE,
      stories: [{ headlineEn: 'a', summaryEn: 'b', headlineZh: 'c', summaryZh: 'd', vocabulary: [], sources: [] }],
      missingSources: [],
    });
    expect(bare.stories[0]).toMatchObject({ storyId: null, whyEn: '', category: null, importance: null, basis: null });
  });
});

describe('assets and static files', () => {
  test('asset names carry the hash of their content', () => {
    for (const file of Object.values(SITE_ASSETS)) {
      expect(file.key).toContain(contentHash(String(file.body)));
    }
    expect(contentHash('a')).not.toBe(contentHash('b'));
  });

  test('the scripts parse, and no script or stylesheet reaches another host', () => {
    for (const file of [SITE_ASSETS.boot, SITE_ASSETS.app, SITE_ASSETS.player]) {
      expect(() => new Function(String(file.body))).not.toThrow();
      expect(String(file.body)).not.toMatch(/https?:\/\//);
    }
    expect(String(SITE_ASSETS.css.body)).not.toMatch(/https?:\/\/|@import|url\(/);
  });

  test('minifying keeps quoted labels as written', () => {
    expect(minifyCss('a::before { content: "Yes, then ; { no }" ; }')).toBe('a::before{content:"Yes, then ; { no }"}');
    expect(String(SITE_ASSETS.css.body)).toContain(
      'No article text was available, so this rests on the headline alone.',
    );
  });

  test('the manifest and icons live under pub/static/ and the icons are the sizes they claim', () => {
    const files = siteStaticFiles();
    expect(files.every((f) => f.key.startsWith('pub/static/'))).toBe(true);
    const manifest = JSON.parse(String(files.find((f) => f.key.endsWith('manifest.webmanifest'))?.body)) as {
      start_url: string;
      scope: string;
      display: string;
      icons: { src: string; sizes: string; purpose: string }[];
    };
    expect(manifest).toMatchObject({ start_url: '/', scope: '/', display: 'standalone' });
    expect(manifest.icons.map((i) => i.purpose)).toContain('maskable');
    const sizes = [['/pub/static/apple-touch-icon.png', '180x180'], ...manifest.icons.map((i) => [i.src, i.sizes])];
    for (const [src, size] of sizes) {
      const png = Buffer.from(files.find((f) => `/${f.key}` === src)?.body as Uint8Array);
      expect(png.subarray(1, 4).toString()).toBe('PNG');
      expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(size);
    }
  });
});

// Design Section 6.5 asks for at most 60 KB of HTML, CSS and JavaScript a page.
// A twenty-story bilingual edition with both podcasts does not fit that: its
// visible text alone is about 20 KB, and the rest is the markup, one stylesheet
// and the player. These ceilings keep it from growing further. The fixture's
// text differs from story to story, so the compressed figure is close to a real
// edition's (about 25 KB). Whether to accept this or split the languages into
// separate pages is the owner's decision, still open (docs/plan-archive.md Section 0.7).
describe('page weight: a 20-story bilingual edition with both episodes', () => {
  const assets = Object.values(SITE_ASSETS).map((f) => String(f.body));
  const parts = [html, ...assets];

  test('stays under 90 KB uncompressed and 27 KB gzipped', () => {
    const raw = parts.reduce((sum, part) => sum + bytes(part), 0);
    const zipped = parts.reduce((sum, part) => sum + gzipSync(part).length, 0);
    console.log(
      `page weight: ${raw} B raw (HTML ${bytes(html)}, CSS ${bytes(String(SITE_ASSETS.css.body))}, JS ${raw - bytes(html) - bytes(String(SITE_ASSETS.css.body))}), ${zipped} B gzipped`,
    );
    expect(raw).toBeLessThan(90_000);
    expect(zipped).toBeLessThan(27_000);
  });
});
