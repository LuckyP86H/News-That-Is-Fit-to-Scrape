// Step 13: the reading pages' structure, states and weight. All data is invented.
import { gzipSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import {
  dateLabels,
  type PublishedEditionInput,
  publishedEditionJson,
  renderPublishedArchiveHtml,
  renderPublishedEditionHtml,
  renderPublishedIndexHtml,
  SITE_ASSETS,
  siteStaticFiles,
} from '../src/index.ts';
import { contentHash, minifyCss } from '../src/site/assets.ts';
import { PLAYER_JS_SOURCE } from '../src/site/player.ts';
import { APP_JS_SOURCE, BOOT_JS_SOURCE } from '../src/site/scripts.ts';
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
  previousStoryCount: 16,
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
  });

  test('a story gives its facts, not a glossary: terms stay in the JSON for the podcast', () => {
    expect(html).not.toContain('class="v"');
    expect(html).not.toContain(`<dt>${stories[0]?.vocabulary[0]?.term}`);
    expect(publishedEditionJson(edition).stories[0]?.vocabulary.length).toBeGreaterThan(0);
  });

  test('both languages are in the page, tagged, with radios for the tabs and no script needed', () => {
    for (const s of stories) {
      expect(html).toContain(`<span class="zh" lang="zh-Hans">${s.headlineZh}</span>`);
      expect(html).toContain(`<span class="en">${s.headlineEn}</span>`);
    }
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('<input type="radio" name="lang" id="l-en" checked>');
    expect(html).toContain('<input type="radio" name="lang" id="l-zh">');
    expect(count(html, '<label class="alt"><input type="checkbox" aria-label="EN/中文对照">')).toBe(stories.length);
    expect(count(html, '<audio controls preload="none"')).toBe(2);
  });

  test('what happened comes before why it matters, in the teaser and when expanded', () => {
    // Every story with a summary has a teaser: phone rows hide it, wider cards show it.
    expect(count(html, '<span class="dek">')).toBe(stories.filter((s) => s.basis !== 'headline').length);
    expect(count(html, '<p class="why">')).toBe(2 * stories.filter((s) => s.whyEn).length);
    expect(html.indexOf(`<p>${stories[0]?.summaryEn}</p>`)).toBeLessThan(html.indexOf('<p class="why">'));
    const without = renderPublishedEditionHtml({
      ...edition,
      stories: stories.map((s) => ({ ...s, whyEn: undefined, whyZh: undefined })),
    });
    expect(without).not.toContain('class="why"');
  });

  test('headline-only stories sit in their own module with the note, and no others', () => {
    const n = stories.filter((s) => s.basis === 'headline').length;
    expect(n).toBeGreaterThan(0);
    const brief = html.slice(html.indexOf('<section class="mod brief">'));
    expect(count(brief.slice(0, brief.indexOf('</section>')), '<article')).toBe(n);
    expect(count(html, '<p class="note"></p>')).toBe(n);
  });

  test('each module has a heading under the day heading: h2 day, h3 module, h4 story', () => {
    expect(count(html, '<h2 id="h-')).toBe(1);
    expect(html).toMatch(/<section class="mod top"><h3 class="sr">/);
    expect(html).toMatch(/<section class="mod more"><header class="mh"><h3>.*?<\/h3><span class="ct">14<\/span>/);
    expect(count(html, '<h4>')).toBe(stories.length);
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

  test('the feed: a newer link above, the day, and a control that loads the previous day below', () => {
    expect(html).toContain('<a href="/editions/2026-11-28/" rel="next"><span class="en">Newer: Sat, Nov 28</span>');
    expect(html).toContain(
      '<section class="day" id="d-2026-11-27" data-date="2026-11-27" data-prev="2026-11-26" aria-labelledby="h-2026-11-27">',
    );
    expect(html).toContain('<h2 id="h-2026-11-27" tabindex="-1">');
    // A real link: without the script it opens that day's page.
    expect(html).toContain('<a class="load" href="/editions/2026-11-26/" data-next="2026-11-26">');
    expect(html).toContain('Load previous day');
    expect(html).toContain('Thursday, November 26 · 16 stories');
    for (const state of ['st idle', 'st busy', 'st fail']) expect(html).toContain(`class="${state}"`);
    // Outside the control, which is swapped after each load, so it is announced from one place.
    expect(html).toContain('<p class="sr" id="feed-status" role="status" aria-live="polite"></p>');
    expect(html.indexOf('class="day"')).toBeLessThan(html.indexOf('class="older"'));
    expect(html).not.toContain('rel="prev"');
  });

  test('the newest day says so, and the first edition ends the feed', () => {
    expect(html).not.toContain('class="new"');
    const alone = renderPublishedEditionHtml({ ...edition, previousDate: undefined, nextDate: undefined });
    expect(alone).toContain('<span class="new">');
    expect(alone).not.toContain('class="newer"');
    expect(alone).not.toContain('class="load"');
    expect(alone).toContain('class="older end"');
    expect(alone).toContain('That&#39;s the first edition.');
  });

  test('missing sources are named, dates carry the weekday', () => {
    expect(html).toContain('Unavailable this day: 量子位');
    expect(html).toContain('<span class="sr">Friday, </span>November 27');
    expect(html).toContain(
      '<p class="eyebrow"><span class="en">Friday</span><span class="zh" lang="zh-Hans">星期五</span>',
    );
  });

  test('missed weekdays between two editions are said once, quietly; a weekend is not a gap', () => {
    const page = (previousDate: string) => renderPublishedEditionHtml({ ...edition, previousDate });
    expect(page('2026-11-26')).not.toContain('class="gap"');
    expect(page('2026-11-25')).toContain('No edition on Thu, Nov 26');
    expect(page('2026-11-23')).toContain('No editions from Tue, Nov 24 to Thu, Nov 26');
    const monday = renderPublishedEditionHtml({ ...edition, date: '2026-11-30', previousDate: '2026-11-27' });
    expect(monday).not.toContain('class="gap"');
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

  test('a language with no episode shows no box, and a day with none has no listen card', () => {
    const onlyEn = renderPublishedEditionHtml({ ...edition, episodes: { en: episodes.en } });
    expect(onlyEn).not.toContain('这一期没有中文播客');
    expect(onlyEn).toContain('<section class="listen"');
    expect(onlyEn).toContain(SITE_ASSETS.player.key);
    const none = renderPublishedEditionHtml({ ...edition, episodes: undefined });
    expect(none).not.toContain('class="listen"');
    expect(none).toContain('<div class="dhead">');
    expect(none).not.toContain('<audio');
    // The player stays: an earlier day loaded into the feed may have an episode.
    expect(none).toContain(SITE_ASSETS.player.key);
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
    expect(empty).toContain('No stories this day.');
    expect(empty).toContain('这一天没有新闻。');
    expect(empty).not.toContain('class="mod');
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

  test('the front page is the feed: the newest day in full, then the control for the day before', () => {
    const { nextDate: _, ...latest } = edition;
    const page = renderPublishedIndexHtml(entries, latest);
    expect(page).toContain('<span class="new">');
    expect(page).toContain('class="lc"');
    expect(count(page, 'class="s lead"')).toBe(1);
    expect(count(page, '<article')).toBe(stories.length);
    expect(page).toContain('data-next="2026-11-26"');
    expect(page).not.toContain('class="newer"');
    expect(page).toContain('href="/archive.html"');
  });

  test('all editions: grouped by month, newest first, with each lead and what was missing', () => {
    const page = renderPublishedArchiveHtml(entries);
    expect(page).toContain('November 2026');
    expect(page).toContain('2026年11月');
    expect(page.indexOf(`href="/editions/${DATE}/"`)).toBeLessThan(page.indexOf('href="/editions/2026-11-26/"'));
    expect(page).toContain('Older lead');
    expect(page).toContain('Unavailable: OpenAI News');
    expect(count(page, '<li>')).toBe(2);
    expectStrictCsp(page);
  });

  test('a long archive stays small: past the first 40, editions are listed by day number', () => {
    const many = Array.from({ length: 200 }, (_, i) => ({
      date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
      storyCount: 20,
      missingSources: [],
      leadHeadlineEn: 'A headline of ordinary length about a model release',
      leadHeadlineZh: '一条普通长度的模型发布标题',
    }));
    const page = renderPublishedArchiveHtml(many);
    expect(count(page, '<li>')).toBe(40);
    expect(page).toContain('<a href="/editions/2026-01-01/"><time datetime="2026-01-01">1</time></a>');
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

  test('(recurring error 16) every request a page script makes has a deadline', () => {
    // A request that never answers left the feed control busy and the
    // transcript on "Loading" for good. Each fetch goes through inTime.
    for (const [name, source] of [
      ['boot', BOOT_JS_SOURCE],
      ['app', APP_JS_SOURCE],
      ['player', PLAYER_JS_SOURCE],
    ] as const) {
      const requests = source.match(/\bfetch\(/g)?.length ?? 0;
      const bounded = source.match(/\binTime\(\s*fetch\(/g)?.length ?? 0;
      expect(`${name}: ${bounded} of ${requests}`).toBe(`${name}: ${requests} of ${requests}`);
    }
  });

  test('the scripts parse, and no script or stylesheet reaches another host', () => {
    for (const file of [SITE_ASSETS.boot, SITE_ASSETS.app, SITE_ASSETS.player]) {
      expect(() => new Function(String(file.body))).not.toThrow();
      expect(String(file.body)).not.toMatch(/https?:\/\//);
    }
    // Glyphs are inline SVG masks: data URIs are the only url() allowed, and they spell no URL.
    const css = String(SITE_ASSETS.css.body);
    expect(css).not.toMatch(/https?:\/\/|@import/);
    expect(css.replace(/url\("data:image\/svg\+xml,[^"]*"\)/g, '')).not.toMatch(/url\(/);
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
// and the player. The fixture's text differs from story to story, so the
// compressed figures are close to a real edition's.
//
// The ceilings were 90 KB / 27 KB for everything together, with the old page at
// 89,984 B. The 2026-12 redesign (topic glyphs, card layouts, the daily feed and
// its loader) took the first visit to about 109 KB / 28.9 KB, and the 2026-12-21
// visual and motion craft iteration (whole-sentence teasers, motion tokens,
// disclosure cues, dismissible player, two-zone lead expansion) brings the first
// visit to about 108.4 KB / 30.1 KB gzipped — all in the cached, immutable
// stylesheet and scripts downloaded once. What every further day costs is the
// page alone, staying well under 52 KB / 13.5 KB gzipped. Ceilings sit just
// above what was measured, to keep both from growing. Splitting the languages
// into separate pages is still the owner's open decision (docs/plan-archive.md Section 0.7).
describe('page weight: a 20-story bilingual edition with both episodes', () => {
  const assets = Object.values(SITE_ASSETS).map((f) => String(f.body));
  const parts = [html, ...assets];

  test('a first visit stays under 112 KB uncompressed and 30.5 KB gzipped', () => {
    const raw = parts.reduce((sum, part) => sum + bytes(part), 0);
    const zipped = parts.reduce((sum, part) => sum + gzipSync(part).length, 0);
    console.log(
      `page weight: ${raw} B raw (HTML ${bytes(html)}, CSS ${bytes(String(SITE_ASSETS.css.body))}, JS ${raw - bytes(html) - bytes(String(SITE_ASSETS.css.body))}), ${zipped} B gzipped`,
    );
    expect(raw).toBeLessThan(112_000);
    expect(zipped).toBeLessThan(30_500);
  });

  test('each further day in the feed (the page alone) stays under 52 KB and 13.5 KB gzipped', () => {
    expect(bytes(html)).toBeLessThan(52_000);
    expect(gzipSync(html).length).toBeLessThan(13_500);
  });
});
