// Step 12: the published edition's rendering — pure functions only.
// The export activity (apps/worker) feeds these templates the edition's
// stories (the StorySummary contract plus sources, via RenderedStory) and
// uploads the results to R2; the site Worker (apps/site) only serves the
// uploaded bytes. No I/O, no wall clock: the same inputs give the same
// bytes, so re-exports are byte-identical.
//
// Safety: feed text and model output are untrusted, and a static page has
// no React-style guard, so EVERY interpolated field is HTML-escaped here,
// and a source link is emitted only for http:/https: URLs — any other
// scheme (today's canonicalizeUrl passes javascript:/data: through
// unchanged) renders as plain text with no anchor.
import type { RenderedStory } from './render.ts';

export type { RenderedStory } from './render.ts';

/**
 * The site's robots.txt, served open at /pub/static/robots.txt. The
 * whole site is private (Access, and `X-Robots-Tag: noindex` on every
 * response), so it disallows everything; exportEdition uploads it with
 * every export, which keeps it present after a backfill or a bucket reset.
 */
export const PUBLISHED_ROBOTS_TXT = 'User-agent: *\nDisallow: /\n';

/** Escapes a string for interpolation into HTML text or a double-quoted attribute. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** True only for URLs that may appear in an href: http: and https:. */
export function isSafeLinkUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function sourceLink(source: { name: string; url: string }): string {
  const name = escapeHtml(source.name);
  if (!isSafeLinkUrl(source.url)) return name;
  return `<a href="${escapeHtml(source.url)}">${name}</a>`;
}

export interface PublishedEditionInput {
  date: string;
  stories: RenderedStory[];
  missingSources: string[];
}

/** The stable JSON shape served at editions/<date>.json (and embedded in index.json per date). */
export interface PublishedEditionJson {
  date: string;
  storyCount: number;
  missingSources: string[];
  stories: {
    headlineEn: string;
    summaryEn: string;
    headlineZh: string;
    summaryZh: string;
    vocabulary: { term: string; definitionEn: string; glossZh: string }[];
    sources: { name: string; url: string }[];
  }[];
}

/** Plain-data view of one edition: no rendering, just a stable, deterministic shape. */
export function publishedEditionJson(input: PublishedEditionInput): PublishedEditionJson {
  return {
    date: input.date,
    storyCount: input.stories.length,
    missingSources: [...input.missingSources],
    stories: input.stories.map((s) => ({
      headlineEn: s.headlineEn,
      summaryEn: s.summaryEn,
      headlineZh: s.headlineZh,
      summaryZh: s.summaryZh,
      vocabulary: s.vocabulary.map((v) => ({ term: v.term, definitionEn: v.definitionEn, glossZh: v.glossZh })),
      sources: s.sources.map((src) => ({ name: src.name, url: src.url })),
    })),
  };
}

export function renderPublishedEditionJson(input: PublishedEditionInput): string {
  return `${JSON.stringify(publishedEditionJson(input), null, 2)}\n`;
}

/**
 * One edition's published page: plain, semantic HTML (Step 13 restyles
 * these templates, not the pipeline). English and Chinese blocks carry
 * lang attributes so browsers and screen readers pick the right glyphs
 * and voices.
 */
export function renderPublishedEditionHtml(input: PublishedEditionInput): string {
  const lines: string[] = [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>AI News · AI 新闻 — ${escapeHtml(input.date)}</title>`,
    '</head>',
    '<body>',
    '<main>',
    `<h1>AI News · AI 新闻 — ${escapeHtml(input.date)}</h1>`,
  ];
  if (input.stories.length === 0) {
    lines.push('<p><em>No stories today. 今天没有新闻。</em></p>');
  }
  input.stories.forEach((s, i) => {
    lines.push(
      '<article>',
      `<h2>${i + 1}. ${escapeHtml(s.headlineEn)}</h2>`,
      `<p lang="en">${escapeHtml(s.summaryEn)}</p>`,
      `<h3 lang="zh-Hans">${escapeHtml(s.headlineZh)}</h3>`,
      `<p lang="zh-Hans">${escapeHtml(s.summaryZh)}</p>`,
    );
    if (s.vocabulary.length > 0) {
      lines.push('<h4>Vocabulary · 词汇</h4>', '<ul>');
      for (const v of s.vocabulary) {
        lines.push(
          `<li><strong>${escapeHtml(v.term)}</strong> — ${escapeHtml(v.definitionEn)} · <span lang="zh-Hans">${escapeHtml(v.glossZh)}</span></li>`,
        );
      }
      lines.push('</ul>');
    }
    if (s.sources.length > 0) {
      lines.push(`<p>Sources: ${s.sources.map(sourceLink).join(' · ')}</p>`);
    }
    lines.push('</article>');
  });
  if (input.missingSources.length > 0) {
    lines.push(`<p><em>Unavailable today: ${input.missingSources.map(escapeHtml).join(', ')}</em></p>`);
  }
  lines.push('<p><a href="/">All editions</a></p>', '</main>', '</body>', '</html>');
  return `${lines.join('\n')}\n`;
}

/** One published date in the archive index. */
export interface PublishedIndexEntry {
  date: string;
  storyCount: number;
  missingSources: string[];
}

/** Archive dates, newest first; a date listed twice collapses to its first entry. */
function indexEntriesDescending(entries: PublishedIndexEntry[]): PublishedIndexEntry[] {
  const byDate = new Map<string, PublishedIndexEntry>();
  for (const entry of entries) {
    if (!byDate.has(entry.date)) byDate.set(entry.date, entry);
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

export function renderPublishedIndexJson(entries: PublishedIndexEntry[]): string {
  const editions = indexEntriesDescending(entries).map((e) => ({
    date: e.date,
    storyCount: e.storyCount,
    missingSources: [...e.missingSources],
  }));
  return `${JSON.stringify({ editions }, null, 2)}\n`;
}

/** The archive front page: every published edition, newest first, each listed exactly once. */
export function renderPublishedIndexHtml(entries: PublishedIndexEntry[]): string {
  const editions = indexEntriesDescending(entries);
  const lines: string[] = [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>AI News · AI 新闻</title>',
    '</head>',
    '<body>',
    '<main>',
    '<h1>AI News · AI 新闻</h1>',
  ];
  if (editions.length === 0) {
    lines.push('<p><em>No editions published yet.</em></p>');
  } else {
    lines.push('<ul>');
    for (const e of editions) {
      lines.push(
        `<li><a href="/editions/${escapeHtml(e.date)}/">${escapeHtml(e.date)}</a> — ${e.storyCount} ${e.storyCount === 1 ? 'story' : 'stories'}</li>`,
      );
    }
    lines.push('</ul>');
  }
  lines.push('</main>', '</body>', '</html>');
  return `${lines.join('\n')}\n`;
}
