// Published edition & archive rendering — pure deterministic functions only.
// The export activity (apps/worker) feeds these templates the edition's
// stories and optional podcast episode metadata and uploads the results to R2;
// the site Worker (apps/site) serves the uploaded bytes under strict CSP.
// No Node APIs, no I/O, no wall clock: identical inputs produce identical bytes.
//
// Safety: feed text, model summaries, and transcript turns are untrusted.
// Every interpolated string is HTML-escaped via escapeHtml, and anchors are
// emitted only when isSafeLinkUrl(url) is true (http: or https:).
import { PUBLISHED_ASSET_PATHS } from './publish-assets.ts';
import type { PodcastLanguage, PublishedEpisodeChapter, PublishedEpisodeMeta } from './publish-types.ts';
import type { RenderedStory } from './render.ts';
import { SOURCES } from './sources.ts';
import { STORY_CATEGORIES, type StoryCategory, type StorySignificance } from './summary.ts';

export type { RenderedStory } from './render.ts';

/**
 * The site's robots.txt, served open at /pub/static/robots.txt. The
 * whole site is private (Access, and `X-Robots-Tag: noindex` on every
 * response), so it disallows everything; exportEdition uploads it with
 * every export, which keeps it present after a backfill or a bucket reset.
 */
export const PUBLISHED_ROBOTS_TXT = 'User-agent: *\nDisallow: /\n';

const SAFE_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const WEEKDAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const WEEKDAYS_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

const SOURCE_NAME_BY_ID: ReadonlyMap<string, string> = new Map(SOURCES.map((s) => [s.id, s.name]));

const CATEGORY_LABELS: Record<StoryCategory, { en: string; zh: string }> = {
  models: { en: 'Models', zh: '模型' },
  agents: { en: 'Agents', zh: '智能体' },
  chips: { en: 'Chips', zh: '芯片' },
  'open-source': { en: 'Open Source', zh: '开源' },
  industry: { en: 'Industry', zh: '产业' },
  research: { en: 'Research', zh: '研究' },
  policy: { en: 'Policy', zh: '政策' },
};

const VALID_CATEGORIES: ReadonlySet<string> = new Set(STORY_CATEGORIES);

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

/** Formats seconds as `m:ss` (never `HH:MM:SS` so no wall-clock regex ever matches). */
export function formatAudioMmSs(sec: number): string {
  const total = Math.max(0, Math.round(Number.isFinite(sec) ? sec : 0));
  const mins = Math.floor(total / 60);
  const rem = String(total % 60).padStart(2, '0');
  return `${mins}:${rem}`;
}

/** Deterministic UTC date formatter for YYYY-MM-DD strings (no locale/ICU drift, no wall clock). */
function formatEditionDate(date: string): { en: string; zh: string } {
  if (!SAFE_DATE_RE.test(date)) return { en: date, zh: date };
  const parsed = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return { en: date, zh: date };
  const year = parsed.getUTCFullYear();
  const monthIdx = parsed.getUTCMonth();
  const day = parsed.getUTCDate();
  const dow = parsed.getUTCDay();
  return {
    en: `${WEEKDAYS_EN[dow]}, ${MONTHS_EN[monthIdx]} ${day}, ${year}`,
    zh: `${year}年${monthIdx + 1}月${day}日 ${WEEKDAYS_ZH[dow]}`,
  };
}

function matchCategoryKeywords(text: string): StoryCategory | null {
  if (
    /\b(nvidia|amd|tpu|gpu|gpus|chip|chips|wafer|tsmc|semiconductor|blackwell|cuda|h100|b200|server chips)\b|芯片|英伟达|算力|半导体/i.test(
      text,
    )
  ) {
    return 'chips';
  }
  if (
    /\b(policy|regulation|export control|export controls|ban|lawsuit|copyright|senate|compliance|antitrust|tariff)\b|管制|政策|监管|法案|合规/i.test(
      text,
    )
  ) {
    return 'policy';
  }
  if (/\b(agent|agents|agentic|mcp|tool use|computer use|coding assistant|autonom)\b|智能体/i.test(text)) {
    return 'agents';
  }
  if (
    /\b(open-source|open source|open-weight|open weight|hugging face|apache 2|mit license|ollama|llama\.cpp|vllm|quickwit)\b|开源/i.test(
      text,
    )
  ) {
    return 'open-source';
  }
  if (
    /\b(paper|arxiv|benchmark|dataset|protein|sim2real|robotics|3d reconstruction|theorem|lab tests|clickbench)\b|研究|论文|基准|实验室|仿真/i.test(
      text,
    )
  ) {
    return 'research';
  }
  if (
    /\b(gpt-|claude|gemini|deepseek|qwen|llama|mistral|llm|multimodal|reasoning model|weights|checkpoint|tts|diffusion)\b|大模型|模型/i.test(
      text,
    )
  ) {
    return 'models';
  }
  return null;
}

/** Deterministic topic bucket resolution with keyword fallback for historical v1/v2 stories (whose DB default is 'industry'). */
export function inferStoryCategory(story: RenderedStory): StoryCategory {
  if (story.category && story.category !== 'industry' && VALID_CATEGORIES.has(story.category)) return story.category;
  return (
    matchCategoryKeywords(`${story.headlineEn} ${story.headlineZh}`) ??
    matchCategoryKeywords(`${story.summaryEn} ${story.summaryZh}`) ??
    'industry'
  );
}

function sourceLink(source: { name: string; url: string }): string {
  const name = escapeHtml(source.name);
  if (!isSafeLinkUrl(source.url)) return name;
  return `<a href="${escapeHtml(source.url)}">${name}</a>`;
}

function formatMissingSource(id: string): string {
  const human = SOURCE_NAME_BY_ID.get(id);
  if (!human || human === id) return escapeHtml(id);
  return `${escapeHtml(human)} (${escapeHtml(id)})`;
}

export interface PublishedEditionInput {
  date: string;
  stories: RenderedStory[];
  missingSources: string[];
  prevDate?: string;
  nextDate?: string;
  episodes?: Partial<Record<PodcastLanguage, PublishedEpisodeMeta>>;
}

export interface PublishedEditionJsonStory {
  storyId?: number;
  headlineEn: string;
  summaryEn: string;
  headlineZh: string;
  summaryZh: string;
  category?: StoryCategory;
  significance?: StorySignificance;
  whyItMattersEn?: string;
  whyItMattersZh?: string;
  vocabulary: { term: string; definitionEn: string; glossZh: string }[];
  sources: { name: string; url: string }[];
}

/** The stable JSON shape served at editions/<date>.json (and embedded in index.json per date). */
export interface PublishedEditionJson {
  date: string;
  storyCount: number;
  missingSources: string[];
  stories: PublishedEditionJsonStory[];
  episodes?: Partial<Record<PodcastLanguage, PublishedEpisodeMeta>>;
}

function cloneEpisodeMeta(ep: PublishedEpisodeMeta): PublishedEpisodeMeta {
  return {
    editionDate: ep.editionDate,
    language: ep.language,
    status: ep.status,
    hosts: [ep.hosts[0], ep.hosts[1]],
    ...(ep.audioKey !== undefined ? { audioKey: ep.audioKey } : {}),
    ...(ep.durationSec !== undefined ? { durationSec: ep.durationSec } : {}),
    ...(ep.bytes !== undefined ? { bytes: ep.bytes } : {}),
    ...(ep.deepStoryCount !== undefined ? { deepStoryCount: ep.deepStoryCount } : {}),
    ...(ep.closingStrategy !== undefined ? { closingStrategy: ep.closingStrategy } : {}),
    chapters: ep.chapters.map((c) => ({
      index: c.index,
      title: c.title,
      startSec: c.startSec,
      ...(c.storyIndex !== undefined ? { storyIndex: c.storyIndex } : {}),
      ...(c.storyId !== undefined ? { storyId: c.storyId } : {}),
    })),
    transcript: ep.transcript.map((t) => ({
      speaker: t.speaker,
      kind: t.kind,
      text: t.text,
      chapterIndex: t.chapterIndex,
      startSec: t.startSec,
    })),
  };
}

/** Plain-data view of one edition: no rendering, just a stable, deterministic shape. */
export function publishedEditionJson(input: PublishedEditionInput): PublishedEditionJson {
  const hasEn = input.episodes?.en !== undefined;
  const hasZh = input.episodes?.zh !== undefined;
  const base: PublishedEditionJson = {
    date: input.date,
    storyCount: input.stories.length,
    missingSources: [...input.missingSources],
    stories: input.stories.map((s) => ({
      ...(s.storyId !== undefined ? { storyId: s.storyId } : {}),
      headlineEn: s.headlineEn,
      summaryEn: s.summaryEn,
      headlineZh: s.headlineZh,
      summaryZh: s.summaryZh,
      ...(s.category !== undefined ? { category: s.category } : {}),
      ...(s.significance !== undefined ? { significance: s.significance } : {}),
      ...(s.whyItMattersEn !== undefined ? { whyItMattersEn: s.whyItMattersEn } : {}),
      ...(s.whyItMattersZh !== undefined ? { whyItMattersZh: s.whyItMattersZh } : {}),
      vocabulary: s.vocabulary.map((v) => ({ term: v.term, definitionEn: v.definitionEn, glossZh: v.glossZh })),
      sources: s.sources.map((src) => ({ name: src.name, url: src.url })),
    })),
  };
  if (hasEn || hasZh) {
    base.episodes = {
      ...(input.episodes?.en ? { en: cloneEpisodeMeta(input.episodes.en) } : {}),
      ...(input.episodes?.zh ? { zh: cloneEpisodeMeta(input.episodes.zh) } : {}),
    };
  }
  return base;
}

export function renderPublishedEditionJson(input: PublishedEditionInput): string {
  return `${JSON.stringify(publishedEditionJson(input), null, 2)}\n`;
}

function appendDocumentHead(lines: string[], title: string, description: string): void {
  lines.push(
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(description)}">`,
    '<meta name="color-scheme" content="light dark">',
    '<meta name="theme-color" content="#faf7f2">',
    `<link rel="manifest" href="/${PUBLISHED_ASSET_PATHS.manifest}">`,
    `<link rel="icon" href="/${PUBLISHED_ASSET_PATHS.icon192}" type="image/svg+xml">`,
    `<link rel="apple-touch-icon" href="/${PUBLISHED_ASSET_PATHS.appleTouchIcon}">`,
    `<script src="/${PUBLISHED_ASSET_PATHS.bootJs}"></script>`,
    `<link rel="stylesheet" href="/${PUBLISHED_ASSET_PATHS.appCss}">`,
    '</head>',
  );
}

function appendControlBar(lines: string[], uniqueVocabCount: number): void {
  lines.push(
    '<div class="control-bar js-only"><div class="shell c-in">',
    '<div class="lang-tabs" role="tablist" aria-label="Language · 语言">',
    '<button type="button" role="tab" id="tab-en" class="lang-tab" data-lang-tab="en" aria-selected="true">English</button>',
    '<button type="button" role="tab" id="tab-zh" class="lang-tab" data-lang-tab="zh" aria-selected="false" lang="zh-Hans">中文</button>',
    '</div><div class="c-acts">',
  );
  if (uniqueVocabCount > 0) {
    lines.push(
      `<button type="button" id="glossary-btn" class="ctrl-btn" aria-haspopup="dialog"><span class="u-en">Glossary</span><span class="u-zh" lang="zh-Hans">词汇</span> <span class="ctrl-cnt num">${uniqueVocabCount}</span></button>`,
    );
  }
  lines.push(
    '<button type="button" id="theme-toggle" class="ctrl-btn" aria-label="Switch theme"><span id="theme-label">Auto</span></button>',
    '</div></div></div>',
  );
}

function isEpisodePlayable(ep: PublishedEpisodeMeta | undefined): ep is PublishedEpisodeMeta & { audioKey: string } {
  return Boolean(ep && ep.status === 'ready' && ep.audioKey && ep.audioKey.trim().length > 0);
}

function sanitizeAudioPath(audioKey: string): string {
  return `/${escapeHtml(audioKey.replace(/^\/+/, ''))}`;
}

function findStoryChapter(
  ep: PublishedEpisodeMeta | undefined,
  storyNumber: number,
  storyId: number | undefined,
): PublishedEpisodeChapter | undefined {
  if (!isEpisodePlayable(ep)) return undefined;
  return ep.chapters.find(
    (ch) =>
      ch.storyIndex === storyNumber || (storyId !== undefined && ch.storyId !== undefined && ch.storyId === storyId),
  );
}

function appendListenCard(
  lines: string[],
  lang: PodcastLanguage,
  date: string,
  ep: PublishedEpisodeMeta | undefined,
): void {
  const langClass = lang === 'zh' ? 'listen-zh' : 'listen-en';
  const langAttr = lang === 'zh' ? ' lang="zh-Hans"' : ' lang="en"';

  if (isEpisodePlayable(ep)) {
    const audioSrc = sanitizeAudioPath(ep.audioKey);
    const hostsText = `${escapeHtml(ep.hosts[0])} &amp; ${escapeHtml(ep.hosts[1])}`;
    const durText = ep.durationSec ? formatAudioMmSs(ep.durationSec) : '10:00';
    const deepText =
      ep.deepStoryCount && ep.deepStoryCount > 0
        ? lang === 'zh'
          ? ` · 精讲 ${ep.deepStoryCount} 篇`
          : ` · ${ep.deepStoryCount} deep ${ep.deepStoryCount === 1 ? 'story' : 'stories'}`
        : '';
    const title = lang === 'zh' ? '收听今日 AI 播客' : "Today's AI Briefing";
    const playLabel = lang === 'zh' ? '播放中文播客' : 'Play English briefing';
    const transcriptLabel = lang === 'zh' ? '文稿' : 'Transcript';
    const rssLabel = lang === 'zh' ? '订阅' : 'RSS';

    lines.push(
      `<div class="listen-card ${langClass}"${langAttr} data-episode-panel="${lang}" data-episode-status="ready" data-audio-src="${audioSrc}" data-edition-date="${escapeHtml(date)}" data-hosts="${hostsText}" data-duration-sec="${Math.max(0, Math.round(ep.durationSec ?? 0))}">`,
      `<button type="button" class="listen-play-btn js-only" data-play-episode="${lang}" aria-label="${playLabel}"><svg class="icon-play" width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.5 2.75l8.5 5.25-8.5 5.25V2.75z"/></svg><svg class="icon-pause" width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 3h2.75v10H4V3zm5.25 0H12v10H9.25V3z"/></svg></button>`,
      `<div class="l-meta"><div class="l-row"><strong class="l-t">${title}</strong><span class="l-dur num">${durText}</span></div><span class="l-sub">${hostsText}${deepText}</span></div>`,
      `<div class="l-acts js-only"><button type="button" class="pill-btn" data-open-drawer="transcript" data-drawer-lang="${lang}">${transcriptLabel}</button><button type="button" class="pill-btn" data-podcast-help="${lang}">${rssLabel}</button></div>`,
      `<audio class="native-audio no-js-only" controls preload="none" src="${audioSrc}"></audio>`,
      '</div>',
    );
    return;
  }

  if (ep?.status === 'generating') {
    const hostsHint =
      ep.hosts[0] && ep.hosts[1] ? ` (${escapeHtml(ep.hosts[0])} &amp; ${escapeHtml(ep.hosts[1])})` : '';
    const msg = lang === 'zh' ? `双人播客生成中${hostsHint}…` : `Generating today&#39;s two-host briefing${hostsHint}…`;
    lines.push(
      `<div class="listen-card ${langClass}"${langAttr} data-episode-panel="${lang}" data-episode-status="generating"><span class="s-dot" aria-hidden="true"></span><span>${msg}</span></div>`,
    );
    return;
  }

  const unavailMsg = lang === 'zh' ? '本期暂无语音播客' : 'Audio edition not published for this date';
  lines.push(
    `<div class="listen-card ${langClass}"${langAttr} data-episode-panel="${lang}" data-episode-status="unavailable"><span>${unavailMsg}</span></div>`,
  );
}

function appendVocabularyBlock(
  lines: string[],
  vocabulary: { term: string; definitionEn: string; glossZh: string }[],
): void {
  if (vocabulary.length === 0) return;
  lines.push(
    `<details class="story-vocab"><summary class="vs">Vocabulary · 词汇 (${vocabulary.length})</summary><ul class="vl">`,
  );
  for (const v of vocabulary) {
    lines.push(
      `<li><strong>${escapeHtml(v.term)}</strong> — ${escapeHtml(v.definitionEn)} · <span lang="zh-Hans">${escapeHtml(v.glossZh)}</span></li>`,
    );
  }
  lines.push('</ul></details>');
}

function appendStoryListenButtons(
  lines: string[],
  storyNumber: number,
  enChapter: PublishedEpisodeChapter | undefined,
  zhChapter: PublishedEpisodeChapter | undefined,
  extraClass = '',
): void {
  const cls = extraClass ? ` ${extraClass}` : '';
  if (enChapter) {
    lines.push(
      `<button type="button" class="story-listen-btn s-listen-en js-only${cls}" data-seek-lang="en" data-seek-sec="${enChapter.startSec}" aria-label="Listen to story ${storyNumber}">▶ <span class="num">${formatAudioMmSs(enChapter.startSec)}</span></button>`,
    );
  }
  if (zhChapter) {
    lines.push(
      `<button type="button" class="story-listen-btn s-listen-zh js-only${cls}" lang="zh-Hans" data-seek-lang="zh" data-seek-sec="${zhChapter.startSec}" aria-label="收听第 ${storyNumber} 条">▶ <span class="num">${formatAudioMmSs(zhChapter.startSec)}</span></button>`,
    );
  }
}

/**
 * One edition's published page: progressive-enhanced bilingual reading & listening app.
 * Strict CSP safe: zero inline <script>, zero <style>, zero style="..." attributes.
 */
export function renderPublishedEditionHtml(input: PublishedEditionInput): string {
  const formattedDate = formatEditionDate(input.date);
  const categories = input.stories.map(inferStoryCategory);

  const seenTerms = new Set<string>();
  for (const s of input.stories) {
    for (const v of s.vocabulary) seenTerms.add(v.term.trim().toLowerCase());
  }
  const uniqueVocabCount = seenTerms.size;

  const lines: string[] = [];
  appendDocumentHead(
    lines,
    `AI News · AI 新闻 — ${input.date}`,
    `Bilingual AI briefing for ${formattedDate.en} (${input.stories.length} stories).`,
  );

  lines.push(
    '<body>',
    '<a class="skip-link" href="#main-content">Skip to stories · 跳至正文</a>',
    '<header class="masthead"><div class="shell m-in"><div class="m-brand">',
    `<span class="m-kick"><span class="u-en">${escapeHtml(formattedDate.en)}</span><span class="u-zh" lang="zh-Hans">${escapeHtml(formattedDate.zh)}</span></span>`,
    `<h1>AI News · AI 新闻 — ${escapeHtml(input.date)}</h1>`,
    '</div><nav class="m-nav" aria-label="Edition navigation">',
  );

  if (input.prevDate && SAFE_DATE_RE.test(input.prevDate)) {
    lines.push(
      `<a class="nav-a" rel="prev" href="/editions/${escapeHtml(input.prevDate)}/" aria-label="Previous edition ${escapeHtml(input.prevDate)}">←</a>`,
    );
  } else {
    lines.push('<span class="nav-a is-off" aria-disabled="true">←</span>');
  }
  lines.push(
    '<a class="nav-a" href="/"><span class="u-en">Archive</span><span class="u-zh" lang="zh-Hans">往期</span></a>',
  );
  if (input.nextDate && SAFE_DATE_RE.test(input.nextDate)) {
    lines.push(
      `<a class="nav-a" rel="next" href="/editions/${escapeHtml(input.nextDate)}/" aria-label="Next edition ${escapeHtml(input.nextDate)}">→</a>`,
    );
  } else {
    lines.push('<span class="nav-a is-off" aria-disabled="true">→</span>');
  }
  lines.push('</nav></div></header>');

  appendControlBar(lines, uniqueVocabCount);

  lines.push(
    '<main id="main-content" class="shell main-content">',
    '<section class="listen-deck" aria-label="Audio briefing · 语音播客">',
  );
  appendListenCard(lines, 'en', input.date, input.episodes?.en);
  appendListenCard(lines, 'zh', input.date, input.episodes?.zh);
  lines.push('</section>');

  if (input.stories.length > 0) {
    const counts = new Map<StoryCategory, number>();
    for (const c of categories) counts.set(c, (counts.get(c) ?? 0) + 1);

    lines.push(
      '<nav class="topic-strip js-only" aria-label="Topics · 主题筛选">',
      `<button type="button" class="topic-chip" data-topic-btn="all" aria-pressed="true"><span class="u-en">All</span><span class="u-zh" lang="zh-Hans">全部</span> <span class="chip-num num">${input.stories.length}</span></button>`,
    );
    for (const cat of STORY_CATEGORIES) {
      const count = counts.get(cat) ?? 0;
      if (count > 0) {
        const lbl = CATEGORY_LABELS[cat];
        lines.push(
          `<button type="button" class="topic-chip" data-topic-btn="${cat}" aria-pressed="false"><span class="u-en">${lbl.en}</span><span class="u-zh" lang="zh-Hans">${lbl.zh}</span> <span class="chip-num num">${count}</span></button>`,
        );
      }
    }
    lines.push('</nav>');
  }

  if (input.stories.length === 0) {
    lines.push('<p class="empty-state"><em>No stories today. 今天没有新闻。</em></p>');
  } else {
    const leadStories = input.stories.slice(0, 2);
    const briefStories = input.stories.slice(2);

    lines.push('<section class="story-section lead-section" aria-label="Lead stories">');
    leadStories.forEach((s, i) => {
      const n = i + 1;
      const cat = categories[i] ?? 'industry';
      const enChap = findStoryChapter(input.episodes?.en, n, s.storyId);
      const zhChap = findStoryChapter(input.episodes?.zh, n, s.storyId);
      const hasAudio = Boolean(enChap || zhChap);
      const srcTag = s.sources[0] ? `<span class="s-src">· ${escapeHtml(s.sources[0].name)}</span>` : '';

      lines.push(
        `<article class="story story-lead${hasAudio ? ' has-audio' : ''}" id="s${n}" data-topic="${cat}">`,
        `<div class="s-meta"><b class="sn num">${String(n).padStart(2, '0')}</b><i class="s-cat" aria-hidden="true"></i>${srcTag}`,
      );
      appendStoryListenButtons(lines, n, enChap, zhChap);
      lines.push('</div><div class="en" lang="en">');
      lines.push(`<h2 class="s-hl">${n}. ${escapeHtml(s.headlineEn)}</h2>`);
      if (s.whyItMattersEn && s.whyItMattersEn.trim().length > 0) {
        lines.push(`<p class="s-dek">${escapeHtml(s.whyItMattersEn)}</p>`);
      }
      lines.push(`<p class="s-sum">${escapeHtml(s.summaryEn)}</p></div><div class="zh" lang="zh-Hans">`);
      lines.push(`<h3 class="s-hl">${n}. ${escapeHtml(s.headlineZh)}</h3>`);
      if (s.whyItMattersZh && s.whyItMattersZh.trim().length > 0) {
        lines.push(`<p class="s-dek">${escapeHtml(s.whyItMattersZh)}</p>`);
      }
      lines.push(
        `<p class="s-sum">${escapeHtml(s.summaryZh)}</p></div>`,
        '<div class="s-foot"><button type="button" class="inline-btn expand-btn js-only" data-expand-story aria-expanded="false"></button><button type="button" class="bilingual-peek js-only" data-peek></button>',
      );
      if (s.sources.length > 0) {
        lines.push(`<p class="s-sources">Sources: ${s.sources.map(sourceLink).join(' · ')}</p>`);
      }
      lines.push('</div>');
      appendVocabularyBlock(lines, s.vocabulary);
      lines.push('</article>');
    });
    lines.push('</section>');

    if (briefStories.length > 0) {
      lines.push(
        '<section class="story-section brief-section" aria-label="In brief">',
        `<h2 class="sec-hd"><span class="u-en">In Brief</span><span class="u-zh" lang="zh-Hans">今日速览</span> <span class="num">${briefStories.length}</span></h2>`,
      );
      briefStories.forEach((s, offset) => {
        const i = offset + 2;
        const n = i + 1;
        const cat = categories[i] ?? 'industry';
        const enChap = findStoryChapter(input.episodes?.en, n, s.storyId);
        const zhChap = findStoryChapter(input.episodes?.zh, n, s.storyId);
        const hasAudio = Boolean(enChap || zhChap);

        lines.push(
          `<article class="story story-brief${hasAudio ? ' has-audio' : ''}" id="s${n}" data-topic="${cat}">`,
          `<details class="brief-story"><summary class="bs"><b class="sn num">${String(n).padStart(2, '0')}</b><i class="s-cat" aria-hidden="true"></i><span class="bt en" lang="en">${escapeHtml(s.headlineEn)}</span><span class="bt zh" lang="zh-Hans">${escapeHtml(s.headlineZh)}</span></summary>`,
          '<div class="bb">',
        );
        if (s.whyItMattersEn && s.whyItMattersEn.trim().length > 0) {
          lines.push(
            `<div class="en" lang="en"><p class="s-dek">${escapeHtml(s.whyItMattersEn)}</p><p class="s-sum">${escapeHtml(s.summaryEn)}</p></div>`,
          );
        } else {
          lines.push(`<p class="s-sum en" lang="en">${escapeHtml(s.summaryEn)}</p>`);
        }
        if (s.whyItMattersZh && s.whyItMattersZh.trim().length > 0) {
          lines.push(
            `<div class="zh" lang="zh-Hans"><p class="s-dek">${escapeHtml(s.whyItMattersZh)}</p><p class="s-sum">${escapeHtml(s.summaryZh)}</p></div>`,
          );
        } else {
          lines.push(`<p class="s-sum zh" lang="zh-Hans">${escapeHtml(s.summaryZh)}</p>`);
        }
        lines.push('<div class="s-foot"><button type="button" class="bilingual-peek js-only" data-peek></button>');
        if (s.sources.length > 0) {
          lines.push(`<p class="s-sources">Sources: ${s.sources.map(sourceLink).join(' · ')}</p>`);
        }
        lines.push('</div>');
        appendVocabularyBlock(lines, s.vocabulary);
        lines.push('</div></details>');
        appendStoryListenButtons(lines, n, enChap, zhChap, 'b-listen');
        lines.push('</article>');
      });
      lines.push('</section>');
    }
  }

  lines.push('<footer class="ed-foot">');
  if (input.missingSources.length > 0) {
    lines.push(
      `<p class="missing-sources"><em>Unavailable today: ${input.missingSources.map(formatMissingSource).join(', ')}</em></p>`,
    );
  }
  lines.push('<p><a href="/">All editions · 全部往期</a></p></footer></main>');

  const readyLangs: PodcastLanguage[] = [];
  if (isEpisodePlayable(input.episodes?.en)) readyLangs.push('en');
  if (isEpisodePlayable(input.episodes?.zh)) readyLangs.push('zh');

  if (readyLangs.length > 0) {
    lines.push(
      '<aside class="mini-player" id="mini-player" aria-label="Audio player" hidden>',
      '<audio id="newsroom-audio" preload="none"></audio>',
      '<div class="shell"><input type="range" id="player-scrubber" class="player-scrubber" min="0" max="1000" value="0" step="1" aria-label="Seek episode position">',
      '<div class="mini-row">',
      '<button type="button" id="player-toggle" class="p-btn is-pri" aria-label="Play or pause">▶</button>',
      '<button type="button" id="player-back" class="p-btn num" aria-label="Rewind 15 seconds">-15s</button>',
      '<button type="button" id="player-fwd" class="p-btn num" aria-label="Forward 15 seconds">+15s</button>',
      '<div class="p-info"><span id="player-chapter-label" class="p-chap">AI News Briefing</span><span id="player-time" class="p-time num">0:00 / 0:00</span></div>',
      '<button type="button" id="player-rate" class="p-btn num" aria-label="Playback speed">1×</button>',
      '<button type="button" id="player-transcript-btn" class="p-btn" aria-expanded="false"><span class="u-en">Transcript</span><span class="u-zh" lang="zh-Hans">文稿</span></button>',
      '</div></div></aside>',
      '<section class="transcript-drawer" id="transcript-drawer" aria-label="Chapters and transcript">',
      '<div class="shell d-hd"><h2 class="d-title"><span class="u-en">Chapters &amp; Transcript</span><span class="u-zh" lang="zh-Hans">章节与逐字稿</span></h2><button type="button" class="ctrl-btn js-only" data-close-drawer aria-label="Close transcript"><span class="u-en">Close</span><span class="u-zh" lang="zh-Hans">关闭</span></button></div>',
      '<div class="shell d-scroll">',
    );

    for (const lang of readyLangs) {
      const ep = input.episodes?.[lang];
      if (!ep) continue;
      const paneLangAttr = lang === 'zh' ? ' lang="zh-Hans"' : ' lang="en"';
      lines.push(`<div class="t-pane" data-transcript-pane="${lang}"${paneLangAttr}>`);
      if (ep.chapters.length > 0) {
        lines.push('<ol class="chap-list">');
        for (const c of ep.chapters) {
          lines.push(
            `<li><button type="button" class="chap-btn" data-chapter-btn="${lang}" data-chapter-index="${c.index}" data-start-sec="${c.startSec}"><span class="chap-t num">${formatAudioMmSs(c.startSec)}</span><span class="chap-ttl">${escapeHtml(c.title)}</span></button></li>`,
          );
        }
        lines.push('</ol>');
      }
      if (ep.transcript.length > 0) {
        lines.push('<ol class="tr-list">');
        for (const t of ep.transcript) {
          lines.push(
            `<li class="transcript-turn" data-turn="${lang}" data-kind="${escapeHtml(t.kind)}" data-chapter-index="${t.chapterIndex}" data-start-sec="${t.startSec}"><button type="button" class="turn-btn" data-seek-lang="${lang}" data-seek-sec="${t.startSec}"><span class="t-meta"><strong class="t-spk">${escapeHtml(t.speaker)}</strong><span class="t-tm num">${formatAudioMmSs(t.startSec)}</span></span><span class="t-txt">${escapeHtml(t.text)}</span></button></li>`,
          );
        }
        lines.push('</ol>');
      }
      lines.push('</div>');
    }
    lines.push(
      '</div></section>',
      '<dialog class="modal-dialog" id="podcast-dialog" aria-labelledby="podcast-dialog-title"><div class="m-body">',
      '<div class="m-hd"><h2 id="podcast-dialog-title"><span class="u-en">Subscribe in a Podcast App</span><span class="u-zh" lang="zh-Hans">在播客客户端订阅</span></h2><button type="button" class="ctrl-btn" data-close-dialog><span class="u-en">Done</span><span class="u-zh" lang="zh-Hans">完成</span></button></div>',
      '<p><span class="u-en">Apple Podcasts: Library → ⋯ → Follow a Show by URL. Overcast / Pocket Casts: Add by URL.</span><span class="u-zh" lang="zh-Hans">Apple 播客：资料库 → ⋯ → 通过 URL 关注节目；Pocket Casts：通过 RSS 添加。</span></p>',
      '<div class="feed-box"><label for="podcast-token-input"><span class="u-en">Private listener token</span><span class="u-zh" lang="zh-Hans">专属收听口令</span></label><input id="podcast-token-input" class="feed-in" type="text" autocomplete="off" spellcheck="false" placeholder="listener-token"><code id="podcast-feed-url" class="feed-pre">/pub/&lt;listener-token&gt;/feeds/podcast-en.xml</code><button type="button" id="copy-feed-btn" class="ctrl-btn copy-btn"><span class="c-idle"><span class="u-en">Copy Private Feed URL</span><span class="u-zh" lang="zh-Hans">复制私享订阅链接</span></span><span class="c-done"><span class="u-en">Copied</span><span class="u-zh" lang="zh-Hans">已复制</span></span></button></div>',
      '</div></dialog>',
    );
  }

  if (uniqueVocabCount > 0) {
    lines.push(
      '<dialog class="modal-dialog" id="glossary-drawer" aria-labelledby="glossary-drawer-title"><div class="m-body">',
      `<div class="m-hd"><h2 id="glossary-drawer-title">Glossary · 词汇 (${uniqueVocabCount})</h2><button type="button" class="ctrl-btn" data-close-dialog><span class="u-en">Close</span><span class="u-zh" lang="zh-Hans">关闭</span></button></div>`,
      '<ul class="g-grid" id="glossary-list"></ul></div></dialog>',
    );
  }

  lines.push(`<script src="/${PUBLISHED_ASSET_PATHS.appJs}" defer></script>`, '</body>', '</html>');
  return `${lines.join('\n')}\n`;
}

/** One published date in the archive index. */
export interface PublishedIndexEntry {
  date: string;
  storyCount: number;
  missingSources: string[];
  leadHeadlines?: { en: string; zh: string };
  hasPodcastEn?: boolean;
  hasPodcastZh?: boolean;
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
    ...(e.leadHeadlines !== undefined ? { leadHeadlines: { en: e.leadHeadlines.en, zh: e.leadHeadlines.zh } } : {}),
    ...(e.hasPodcastEn !== undefined ? { hasPodcastEn: e.hasPodcastEn } : {}),
    ...(e.hasPodcastZh !== undefined ? { hasPodcastZh: e.hasPodcastZh } : {}),
  }));
  return `${JSON.stringify({ editions }, null, 2)}\n`;
}

/** The archive front page: every published edition, newest first, each listed exactly once. */
export function renderPublishedIndexHtml(entries: PublishedIndexEntry[]): string {
  const editions = indexEntriesDescending(entries);
  const lines: string[] = [];
  appendDocumentHead(lines, 'AI News · AI 新闻', 'Bilingual AI news archive and daily two-host briefings.');

  lines.push(
    '<body>',
    '<a class="skip-link" href="#main-content">Skip to archive · 跳至往期</a>',
    '<header class="masthead"><div class="shell m-in"><div class="m-brand">',
    '<span class="m-kick"><span class="u-en">Edition Archive</span><span class="u-zh" lang="zh-Hans">往期归档</span></span>',
    '<h1>AI News · AI 新闻</h1>',
    '</div></div></header>',
  );
  appendControlBar(lines, 0);

  lines.push('<main id="main-content" class="shell main-content">');
  if (editions.length === 0) {
    lines.push(
      '<p class="empty-state"><em>No editions published yet.</em> <span lang="zh-Hans">暂无已发布期刊。</span></p>',
    );
  } else {
    lines.push(
      `<p class="arc-intro num"><span class="u-en">${editions.length} published ${editions.length === 1 ? 'edition' : 'editions'}, newest first.</span><span class="u-zh" lang="zh-Hans">共 ${editions.length} 期已发布简报，按日期倒序排列。</span></p>`,
      '<ul class="arc-list">',
    );
    for (const e of editions) {
      const fmt = formatEditionDate(e.date);
      lines.push(
        '<li class="archive-item"><div class="arc-row">',
        `<div><a class="arc-link num" href="/editions/${escapeHtml(e.date)}/">${escapeHtml(e.date)}</a><span class="arc-sub"><span class="u-en">${escapeHtml(fmt.en)}</span><span class="u-zh" lang="zh-Hans">${escapeHtml(fmt.zh)}</span></span></div>`,
        `<div class="arc-badges num"><span><span class="u-en">${e.storyCount} ${e.storyCount === 1 ? 'story' : 'stories'}</span><span class="u-zh" lang="zh-Hans">${e.storyCount} 篇报道</span></span>`,
      );
      if (e.hasPodcastEn) lines.push('<span class="pod-badge">🎧 EN</span>');
      if (e.hasPodcastZh) lines.push('<span class="pod-badge" lang="zh-Hans">🎧 中文</span>');
      lines.push('</div></div>');
      if (e.leadHeadlines) {
        lines.push(
          `<p class="arc-lead en" lang="en">${escapeHtml(e.leadHeadlines.en)}</p>`,
          `<p class="arc-lead zh" lang="zh-Hans">${escapeHtml(e.leadHeadlines.zh)}</p>`,
        );
      }
      lines.push('</li>');
    }
    lines.push('</ul>');
  }
  lines.push('</main>', `<script src="/${PUBLISHED_ASSET_PATHS.appJs}" defer></script>`, '</body>', '</html>');
  return `${lines.join('\n')}\n`;
}
