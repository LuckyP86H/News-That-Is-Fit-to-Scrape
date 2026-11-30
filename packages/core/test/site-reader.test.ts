// What a reader gets: no empty stories, headline-only ones grouped, a row of
// days, and a both-languages choice.
import { describe, expect, test } from 'vitest';
import { readerStories, renderPublishedEditionHtml, renderPublishedIndexHtml } from '../src/publish.ts';
import { SITE_CSS_SOURCE } from '../src/site/styles.ts';
import { saysNothing, sourceMaterialProblems } from '../src/summary.ts';
import { fixtureStories } from './site-fixture.ts';

const stories = fixtureStories(8);
function at(i: number) {
  const story = stories[i];
  if (!story) throw new Error(`No fixture story ${i}`);
  return story;
}
const headlineOnly = (i: number) => ({ ...at(i), basis: 'headline' as const });
const empty = {
  ...at(1),
  headlineEn: 'No news content available to summarize.',
  headlineZh: '暂无可总结的新闻内容。',
};

describe('reader stories', () => {
  test('an empty story is dropped and headline-only ones go last, order otherwise kept', () => {
    const out = readerStories([headlineOnly(0), empty, at(2), at(3)]);
    expect(out.map((s) => s.storyId)).toEqual([at(2).storyId, at(3).storyId, at(0).storyId]);
  });

  test('both empty headlines seen in real editions are caught, and a real headline is not', () => {
    for (const headlineEn of [
      'No news content available to summarize.',
      'Title-only listing lacks body text for story on Claude',
      'Source 1 contains insufficient information for summary',
      'No specific story details available; source only states that AI is making self-hosting fun.',
    ]) {
      expect(saysNothing({ headlineEn, headlineZh: '标题' })).toBe(true);
    }
    expect(saysNothing({ headlineEn: 'Library drops title-only search', headlineZh: '图书馆取消仅标题搜索' })).toBe(
      false,
    );
    expect(sourceMaterialProblems({ ...empty, summaryEn: 'x', summaryZh: 'x' })).toHaveLength(1);
  });
});

describe('edition page for a reader', () => {
  const page = renderPublishedEditionHtml({
    date: '2026-11-27',
    stories: [headlineOnly(0), at(1), at(2), at(3), at(5)],
    missingSources: [],
    previousDate: '2026-11-26',
    days: ['2026-11-25', '2026-11-26', '2026-11-27'],
  });

  test('a headline-only story never leads and sits under its own heading', () => {
    expect(page).toContain(`class="s lead" id="s${at(1).storyId}"`);
    expect(page).toContain(`class="s row" id="s${at(0).storyId}"`);
    expect(page.indexOf('Headlines only')).toBeGreaterThan(page.indexOf(at(5).headlineEn));
    expect(page.indexOf('Headlines only')).toBeLessThan(page.indexOf(at(0).headlineEn));
  });

  test('the row of days marks the shown one', () => {
    expect(page).toContain('href="/editions/2026-11-27/" aria-current="page"');
    expect(page).toContain('href="/editions/2026-11-26/" rel="prev"');
    expect(page).toContain('href="/editions/2026-11-25/">');
  });

  test('the both-languages choice shows the Chinese teaser too, not only the body', () => {
    const both = SITE_CSS_SOURCE.slice(SITE_CSS_SOURCE.indexOf('both languages: English first'));
    // The shared line cut is lifted and each language is cut on its own.
    expect(both).toContain('& .dek{-webkit-line-clamp:none}');
    expect(both).toContain('& .dek>span{display:-webkit-box');
    expect(both).toContain('& .dek>.zh');
  });

  test('three language choices, and the front page has the row too', () => {
    for (const id of ['l-en', 'l-zh', 'l-both']) expect(page).toContain(`id="${id}"`);
    const front = renderPublishedIndexHtml([{ date: '2026-11-27', storyCount: 1, missingSources: [] }], {
      date: '2026-11-27',
      stories: [at(1)],
      missingSources: [],
      days: ['2026-11-26', '2026-11-27'],
    });
    expect(front).toContain('class="strip"');
    expect(front).not.toContain('<aside');
  });
});
