// Pure deterministic static assets for the published reading & listening app.
// No Node APIs or wall-clock values: workflow code imports @newsroom/core.
import type { PublishedAsset } from './publish-types.ts';

/** Deterministic dual-32-bit FNV-1a hash rendered as 10 lowercase hex chars (pure ES2015+, no node:crypto). */
export function fnv1aHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ ((code << 1) | 1), 0x01000193) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`.slice(0, 10);
}

function compactCss(raw: string): string {
  return `${raw
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{};])\s*/g, '$1')
    .replace(/:\s+/g, ':')
    .replace(/,\s+/g, ',')
    .replace(/;\}/g, '}')
    .trim()}\n`;
}

function stripJsIndent(raw: string): string {
  return `${raw
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('//'))
    .join('\n')}\n`;
}

/**
 * Synchronous zero-FOUC boot script loaded in <head>.
 * Strictly CSP-safe: never touches element.style or wall clock.
 */
export const BOOT_JS_BODY = stripJsIndent(`
(() => {
  const r = document.documentElement;
  r.dataset.js = '1';
  let l = null;
  try {
    const q = new URLSearchParams(location.search).get('lang');
    if (q === 'en' || q === 'zh') l = q;
  } catch {}
  if (!l) {
    try {
      const s = localStorage.getItem('newsroom_lang');
      if (s === 'en' || s === 'zh') l = s;
    } catch {}
  }
  if (!l) l = (navigator.language || '').toLowerCase().startsWith('zh') ? 'zh' : 'en';
  r.dataset.lang = l;
  r.lang = l === 'zh' ? 'zh-Hans' : 'en';
  let t = 'auto';
  try {
    const st = localStorage.getItem('newsroom_theme');
    if (st === 'light' || st === 'dark' || st === 'auto') t = st;
  } catch {}
  r.dataset.theme = t;
})();
`);

/**
 * Editorial reading & listening stylesheet.
 * Warm newsprint ivory light mode & deep obsidian dark mode (WCAG AA >= 4.5:1).
 * Zero external fonts, zero purple-on-dark, zero gradient text.
 */
export const APP_CSS_BODY = compactCss(`
:root {
  color-scheme: light;
  --bg: #faf7f2; --sf: #ffffff; --sb: #f2ece2;
  --ln: #e4ddd0; --ls: #cbc1b0;
  --fg: #1c1917; --f2: #3a342f; --mu: #5c554e;
  --ac: #b83a1b; --as: #a63216; --ai: #ffffff;
  --ab: #f7e7e2; --al: #dfa999;
  --serif: 'Iowan Old Style', 'Palatino Linotype', Palatino, 'Songti SC', 'STSong', 'Noto Serif CJK SC', Georgia, serif;
  --sans: -apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', Roboto, 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans CJK SC', sans-serif;
  --mono: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    color-scheme: dark;
    --bg: #111315; --sf: #181b1f; --sb: #20242a; --ln: #2a2f36; --ls: #3c434d;
    --fg: #ede8df; --f2: #d0cabf; --mu: #a39e93;
    --ac: #f08c5b; --as: #f08c5b; --ai: #111315; --ab: #2b1f1a; --al: #633c2c;
  }
}
:root[data-theme="dark"] {
  color-scheme: dark;
  --bg: #111315; --sf: #181b1f; --sb: #20242a; --ln: #2a2f36; --ls: #3c434d;
  --fg: #ede8df; --f2: #d0cabf; --mu: #a39e93;
  --ac: #f08c5b; --as: #f08c5b; --ai: #111315; --ab: #2b1f1a; --al: #633c2c;
}
@media (prefers-contrast: more) { :root:root { --mu: var(--fg); --ln: var(--fg); --ls: var(--fg); } }
*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }
html { -webkit-text-size-adjust: 100%; text-size-adjust: 100%; background: var(--bg); color: var(--fg); }
body {
  margin: 0; background: var(--bg); color: var(--fg); font-family: var(--sans);
  font-size: .96875rem; line-height: 1.6; text-rendering: optimizeLegibility;
  padding: env(safe-area-inset-top, 0px) 0 env(safe-area-inset-bottom, 0px);
}
html[data-player-state] body { padding-bottom: calc(5.75rem + env(safe-area-inset-bottom, 0px)); }
:lang(zh-Hans) { line-height: 1.72; }
a { color: var(--ac); text-underline-offset: .18em; }
a:hover { color: var(--fg); }
button, input { font: inherit; color: inherit; }
button { appearance: none; cursor: pointer; }
:focus-visible { outline: 2px solid var(--ac); outline-offset: 2px; border-radius: 4px; }
.num { font-variant-numeric: tabular-nums; }
.vl, .arc-list, .chap-list, .tr-list, .g-grid { list-style: none; margin: 0; padding: 0; }
.m-title, .m-brand h1, .l-row, .l-sub, .s-src, .p-chap { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.skip-link {
  position: absolute; left: 1rem; top: -4rem; z-index: 50; padding: .6rem 1rem;
  background: var(--as); color: var(--ai); border-radius: 6px; text-decoration: none; font-weight: 600;
}
.skip-link:focus { top: .75rem; }
.shell {
  max-width: 48rem; margin-inline: auto;
  padding-inline: max(14px, env(safe-area-inset-left, 0px)) max(14px, env(safe-area-inset-right, 0px));
}
@media (min-width: 48rem) {
  .shell { padding-inline: max(28px, env(safe-area-inset-left, 0px)) max(28px, env(safe-area-inset-right, 0px)); }
}

html:not([data-js="1"]) .js-only, html[data-js="1"] .no-js-only { display: none !important; }
html:not([data-js="1"]) .u-zh { margin-left: .25rem; }
[data-lang="en"] .u-zh, [data-lang="zh"] .u-en,
[data-lang="en"] .listen-zh, [data-lang="zh"] .listen-en,
[data-lang="en"] .story:not([data-peek="1"]) .zh,
[data-lang="zh"] .story:not([data-peek="1"]) .en,
[data-lang="en"] .archive-item .zh, [data-lang="zh"] .archive-item .en,
[data-lang="en"] .s-listen-zh, [data-lang="zh"] .s-listen-en { display: none; }
html:not([data-js="1"]) .story-lead .zh, html:not([data-js="1"]) .bb .zh {
  margin-top: .55rem; padding-top: .55rem; border-top: 1px dashed var(--ln);
}
[data-lang="en"] .story-lead[data-peek="1"] .zh, [data-lang="zh"] .story-lead[data-peek="1"] .en,
[data-lang="en"] .story-brief[data-peek="1"] .bb .zh, [data-lang="zh"] .story-brief[data-peek="1"] .bb .en {
  margin-top: .5rem; padding: .5rem .65rem; background: var(--sb); border-radius: 6px;
}
.story-brief[data-peek="1"] .bs { flex-wrap: wrap; }
[data-lang="en"] .story-brief[data-peek="1"] .bs .zh,
[data-lang="zh"] .story-brief[data-peek="1"] .bs .en {
  flex-basis: 100%; padding-left: 1.55rem; color: var(--mu); font-size: .875rem;
}
[data-lang="en"] .bilingual-peek::before { content: "对照中文"; }
[data-lang="zh"] .bilingual-peek::before { content: "Read in English"; }

[data-topic="models"] .s-cat::before { content: "Models"; }
[data-topic="agents"] .s-cat::before { content: "Agents"; }
[data-topic="chips"] .s-cat::before { content: "Chips"; }
[data-topic="open-source"] .s-cat::before { content: "Open Source"; }
[data-topic="industry"] .s-cat::before { content: "Industry"; }
[data-topic="research"] .s-cat::before { content: "Research"; }
[data-topic="policy"] .s-cat::before { content: "Policy"; }
[data-lang="zh"] [data-topic="models"] .s-cat::before { content: "模型"; }
[data-lang="zh"] [data-topic="agents"] .s-cat::before { content: "智能体"; }
[data-lang="zh"] [data-topic="chips"] .s-cat::before { content: "芯片"; }
[data-lang="zh"] [data-topic="open-source"] .s-cat::before { content: "开源"; }
[data-lang="zh"] [data-topic="industry"] .s-cat::before { content: "产业"; }
[data-lang="zh"] [data-topic="research"] .s-cat::before { content: "研究"; }
[data-lang="zh"] [data-topic="policy"] .s-cat::before { content: "政策"; }

.masthead { border-bottom: 1px solid var(--ls); background: var(--bg); }
@media (min-width: 48rem) {
  .masthead {
    position: sticky; top: 0; z-index: 20;
    background: color-mix(in srgb, var(--bg) 92%, transparent);
    -webkit-backdrop-filter: blur(10px); backdrop-filter: blur(10px);
  }
}
.m-in, .c-in { display: flex; align-items: center; justify-content: space-between; gap: .35rem; min-height: 44px; padding-block: 1px; }
.m-brand { min-width: 0; }
.m-kick { display: block; font-size: .65rem; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--mu); line-height: 1.15; }
.m-brand h1 { margin: 0; font-family: var(--serif); font-size: .8125rem; font-weight: 700; letter-spacing: -.02em; line-height: 1.2; }
@media (min-width: 48rem) { .m-brand h1 { font-size: 1.1875rem; letter-spacing: -.015em; } }
.m-nav, .c-acts, .l-acts, .arc-badges { display: inline-flex; align-items: center; gap: .25rem; flex-shrink: 0; }
.nav-a {
  display: inline-flex; align-items: center; justify-content: center; min-height: 44px; min-width: 36px;
  padding: 0 .35rem; border-radius: 6px; color: var(--f2); text-decoration: none; font-size: .78125rem; font-weight: 600;
}
.nav-a:hover, .ctrl-btn:hover, .pill-btn:hover, .topic-chip:hover, .turn-btn:hover { background: var(--sb); color: var(--fg); }
.nav-a.is-off { color: var(--ls); pointer-events: none; }

.control-bar { border-bottom: 1px solid var(--ln); background: var(--bg); }
.lang-tabs { display: inline-flex; align-items: center; padding: 2px; background: var(--sb); border: 1px solid var(--ln); border-radius: 8px; }
.lang-tab { border: 0; background: transparent; min-height: 36px; min-width: 4.1rem; padding: 0 .65rem; border-radius: 6px; font-size: .8125rem; font-weight: 600; color: var(--mu); }
.lang-tab[aria-selected="true"] { background: var(--sf); color: var(--fg); box-shadow: 0 1px 2px rgb(0 0 0 / .08); }
.ctrl-btn { display: inline-flex; align-items: center; gap: .28rem; min-height: 40px; padding: 0 .5rem; border: 1px solid var(--ln); border-radius: 8px; background: var(--sf); color: var(--f2); font-size: .75rem; font-weight: 600; }
.ctrl-cnt { padding: 0 .32rem; border-radius: 999px; background: var(--sb); color: var(--mu); font-size: .7rem; }

.main-content { padding: 4px 0 2.5rem; }
.listen-deck { margin-bottom: 4px; }
.listen-card { display: flex; align-items: center; gap: .5rem; min-height: 56px; padding: 4px 9px; background: var(--sf); border: 1px solid var(--ls); border-radius: 10px; }
.listen-card[data-episode-status="generating"], .listen-card[data-episode-status="unavailable"] { min-height: 36px; padding: 4px 12px; background: var(--sb); border-color: var(--ln); font-size: .8125rem; color: var(--mu); }
.s-dot { width: 8px; height: 8px; border-radius: 999px; background: var(--as); flex-shrink: 0; }
@media (prefers-reduced-motion: no-preference) { .s-dot { animation: pdot 1.8s ease-in-out infinite; } }
@keyframes pdot { 0%, 100% { opacity: 1; } 50% { opacity: .32; } }
.listen-play-btn { border: 0; width: 44px; height: 44px; border-radius: 999px; background: var(--as); color: var(--ai); display: inline-grid; place-items: center; flex-shrink: 0; }
.listen-play-btn .icon-pause, .listen-play-btn[data-playing="1"] .icon-play { display: none; }
.listen-play-btn[data-playing="1"] .icon-pause { display: block; }
.l-meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.l-row { display: flex; align-items: baseline; gap: .35rem; }
.l-t { font-size: .84375rem; font-weight: 700; color: var(--fg); line-height: 1.2; }
.l-dur { font-size: .75rem; font-weight: 600; color: var(--ac); }
.l-sub { font-size: .72rem; color: var(--mu); line-height: 1.2; }
.pill-btn { min-height: 40px; padding: 0 .48rem; border: 1px solid var(--ln); border-radius: 7px; background: var(--bg); color: var(--f2); font-size: .73rem; font-weight: 600; }
.native-audio { width: 100%; height: 36px; margin-top: 4px; }
html:not([data-js="1"]) .listen-card { flex-wrap: wrap; }

.topic-strip { display: flex; align-items: center; gap: 5px; overflow-x: auto; scrollbar-width: none; padding: 1px 0 4px; border-bottom: 1px solid var(--ln); }
.topic-strip::-webkit-scrollbar { display: none; }
.topic-chip { display: inline-flex; align-items: center; gap: 4px; min-height: 32px; padding: 0 .6rem; border: 1px solid var(--ln); border-radius: 999px; background: var(--sf); color: var(--f2); font-size: .73rem; font-weight: 600; white-space: nowrap; }
.topic-chip[aria-pressed="true"] { background: var(--fg); border-color: var(--fg); color: var(--bg); }
.chip-num { font-size: .6875rem; opacity: .78; }
[data-topic="models"] .story:not([data-topic="models"]),
[data-topic="agents"] .story:not([data-topic="agents"]),
[data-topic="chips"] .story:not([data-topic="chips"]),
[data-topic="open-source"] .story:not([data-topic="open-source"]),
[data-topic="industry"] .story:not([data-topic="industry"]),
[data-topic="research"] .story:not([data-topic="research"]),
[data-topic="policy"] .story:not([data-topic="policy"]) { display: none; }

.story-section { margin: 0; }
.story-lead { padding-block: 6px; border-bottom: 1px solid var(--ln); }
@media (min-width: 48rem) { .story-lead { padding-block: 16px; } }
.s-meta { display: flex; align-items: center; gap: .35rem; margin-bottom: 2px; font-size: .7rem; color: var(--mu); }
.sn { font-weight: 700; color: var(--ac); font-size: .72rem; flex-shrink: 0; }
.s-cat { font-style: normal; font-size: .65rem; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--mu); flex-shrink: 0; }
.s-src { color: var(--mu); }
.story-listen-btn { margin-left: auto; display: inline-flex; align-items: center; gap: 3px; min-height: 24px; padding: 0 .42rem; border: 1px solid var(--al); border-radius: 999px; background: var(--ab); color: var(--ac); font-size: .6875rem; font-weight: 700; }
.story-listen-btn:hover { background: var(--as); color: var(--ai); }
.s-hl { margin: 0 0 2px; font-family: var(--serif); font-size: .96875rem; font-weight: 700; line-height: 1.22; letter-spacing: -.012em; color: var(--fg); text-wrap: balance; }
:lang(zh-Hans) .s-hl { line-height: 1.3; letter-spacing: 0; }
@media (min-width: 48rem) { .s-hl { font-size: 1.35rem; margin-bottom: 5px; } }
.s-dek { margin: 0 0 3px; font-size: .84375rem; font-weight: 600; line-height: 1.38; color: var(--f2); }
.s-dek::before { content: "◆ "; color: var(--ac); font-size: .7em; }
.s-sum { margin: 0; font-size: .825rem; line-height: 1.38; color: var(--f2); }
@media (min-width: 48rem) { .s-sum { font-size: .96875rem; line-height: 1.62; } }
@media (max-width: 47.99rem) {
  html[data-js="1"] .story-lead:not([data-expanded="1"]) .s-sum { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
  html[data-js="1"] .story-lead:not([data-expanded="1"]) .s-dek { display: none; }
}
@media (min-width: 48rem) { .expand-btn { display: none !important; } }
.s-foot { display: flex; flex-wrap: wrap; align-items: center; gap: .15rem .55rem; margin-top: 2px; font-size: .71rem; color: var(--mu); }
.s-sources { margin: 0; }
.inline-btn, .bilingual-peek { border: 0; padding: 1px 0; background: transparent; color: var(--ac); font-size: .71rem; font-weight: 600; }
.inline-btn:hover, .bilingual-peek:hover { text-decoration: underline; }
[data-lang="en"] .story-lead:not([data-expanded="1"]) .expand-btn::before { content: "More"; }
[data-lang="zh"] .story-lead:not([data-expanded="1"]) .expand-btn::before { content: "展开"; }
[data-lang="en"] .story-lead[data-expanded="1"] .expand-btn::before { content: "Less"; }
[data-lang="zh"] .story-lead[data-expanded="1"] .expand-btn::before { content: "收起"; }

.story-vocab { margin-top: 1px; }
.vs { cursor: pointer; font-size: .71rem; font-weight: 600; color: var(--mu); user-select: none; line-height: 1.25; }
.vs:hover { color: var(--fg); }
.vl { margin-top: 5px; display: grid; gap: 4px; }
.vl li, .g-grid li { padding: 5px 9px; border-radius: 6px; background: var(--sb); font-size: .8125rem; line-height: 1.45; color: var(--f2); }
.vl strong, .g-grid strong { color: var(--fg); }

.sec-hd { display: flex; align-items: center; gap: .45rem; margin: 5px 0 1px; font-size: .6875rem; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: var(--mu); }
.sec-hd::after { content: ""; flex: 1; height: 1px; background: var(--ln); }
.story-brief { position: relative; border-bottom: 1px solid var(--ln); }
.brief-story > summary { list-style: none; }
.brief-story > summary::-webkit-details-marker { display: none; }
.bs { display: flex; align-items: baseline; gap: .38rem; min-height: 44px; padding: 6px 1.25rem 6px 0; cursor: pointer; }
.story-brief.has-audio .bs { padding-right: 4.4rem; }
.bs::after { content: "+"; position: absolute; right: .05rem; top: .45rem; color: var(--mu); font-weight: 600; font-size: .9rem; }
.brief-story[open] > .bs::after { content: "−"; }
.bt { flex: 1; min-width: 0; font-family: var(--serif); font-size: .9rem; font-weight: 600; line-height: 1.24; color: var(--fg); }
@media (max-width: 47.99rem) {
  .brief-story:not([open]) .bt { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
}
@media (min-width: 48rem) { .bt { font-size: 1.0625rem; } }
.b-listen { position: absolute; right: 1.1rem; top: 8px; }
.bb { padding: 2px 0 10px 1.4rem; }

.ed-foot { margin-top: 1.5rem; padding-top: .9rem; border-top: 1px solid var(--ls); font-size: .8125rem; color: var(--mu); display: grid; gap: .45rem; }
.ed-foot p { margin: 0; }
.empty-state { padding: 2rem 0; color: var(--mu); }
.arc-intro { padding-block: .75rem; border-bottom: 1px solid var(--ln); color: var(--mu); font-size: .875rem; margin: 0; }
.archive-item { padding-block: .85rem; border-bottom: 1px solid var(--ln); }
.arc-row { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: .3rem .75rem; }
.arc-link { font-family: var(--serif); font-size: 1.0625rem; font-weight: 700; color: var(--fg); text-decoration: none; }
.arc-link:hover { color: var(--ac); }
.arc-sub { margin-left: .45rem; font-family: var(--sans); font-size: .8125rem; color: var(--mu); }
.arc-badges { font-size: .75rem; color: var(--mu); }
.pod-badge { padding: 1px 6px; border-radius: 999px; border: 1px solid var(--al); background: var(--ab); color: var(--ac); font-weight: 600; font-size: .7rem; }
.arc-lead { margin: .3rem 0 0; font-size: .875rem; color: var(--f2); }

.mini-player { position: fixed; inset: auto 0 0 0; z-index: 36; background: var(--sf); border-top: 1px solid var(--ls); box-shadow: 0 -4px 20px rgb(0 0 0 / .12); padding: 4px 0 calc(6px + env(safe-area-inset-bottom, 0px)); }
.player-scrubber { display: block; width: 100%; height: 20px; margin: 0; accent-color: var(--as); cursor: pointer; }
.mini-row { display: flex; align-items: center; gap: .35rem; min-height: 44px; }
.p-btn { min-height: 44px; min-width: 44px; padding: 0 .4rem; border: 1px solid var(--ln); border-radius: 8px; background: var(--bg); color: var(--fg); font-size: .75rem; font-weight: 700; }
.p-btn.is-pri { background: var(--as); border-color: var(--as); color: var(--ai); }
.p-info { flex: 1; min-width: 0; padding-inline: .25rem; }
.p-chap { display: block; font-size: .8125rem; font-weight: 600; color: var(--fg); }
.p-time { display: block; font-size: .72rem; color: var(--mu); }

html[data-js="1"]:not([data-drawer-open="transcript"]) .transcript-drawer { display: none; }
html[data-js="1"][data-drawer-open="transcript"] .transcript-drawer { position: fixed; inset: auto 0 calc(4.5rem + env(safe-area-inset-bottom, 0px)) 0; z-index: 35; max-height: 70vh; padding-bottom: .5rem; display: flex; flex-direction: column; background: var(--sf); border-top: 2px solid var(--ls); box-shadow: 0 -12px 36px rgb(0 0 0 / .22); }
html:not([data-js="1"]) .transcript-drawer { margin-top: 1.75rem; padding-top: 1rem; border-top: 1px solid var(--ls); }
[data-audio-lang="en"] .t-pane[data-transcript-pane="zh"],
[data-audio-lang="zh"] .t-pane[data-transcript-pane="en"],
html:not([data-audio-lang])[data-lang="en"] .t-pane[data-transcript-pane="zh"],
html:not([data-audio-lang])[data-lang="zh"] .t-pane[data-transcript-pane="en"] { display: none; }
.d-hd, .m-hd { display: flex; align-items: center; justify-content: space-between; gap: .5rem; padding-bottom: .5rem; border-bottom: 1px solid var(--ln); }
.d-hd { padding-top: .45rem; }
.d-title { margin: 0; font-size: .875rem; font-weight: 700; }
.d-scroll { overflow-y: auto; padding-block: .7rem 1.2rem; }
.chap-list { margin-bottom: .9rem; display: flex; flex-wrap: wrap; gap: 6px; }
.chap-btn { display: inline-flex; align-items: baseline; gap: .35rem; min-height: 36px; padding: .35rem .65rem; border: 1px solid var(--ln); border-radius: 7px; background: var(--bg); font-size: .78125rem; text-align: left; }
.chap-btn[aria-current="true"], .transcript-turn[data-active="1"] .turn-btn { background: var(--ab); border-color: var(--al); }
.chap-t, .t-spk { color: var(--ac); font-weight: 600; }
.tr-list, .g-grid { display: grid; gap: 4px; }
.turn-btn { width: 100%; display: grid; gap: 2px; padding: .5rem .65rem; border: 1px solid transparent; border-radius: 8px; background: transparent; text-align: left; }
.t-meta { display: flex; align-items: baseline; justify-content: space-between; font-size: .75rem; }
.t-tm { color: var(--mu); }
.t-txt { font-size: .875rem; line-height: 1.55; color: var(--fg); }

.modal-dialog { width: min(36rem, calc(100vw - 24px)); max-height: 82vh; margin: auto; padding: 0; border: 1px solid var(--ls); border-radius: 12px; background: var(--sf); color: var(--fg); box-shadow: 0 18px 48px rgb(0 0 0 / .28); }
.modal-dialog::backdrop { background: rgb(0 0 0 / .48); }
.m-body { padding: 1rem 1.1rem 1.2rem; }
.m-hd { margin-bottom: .8rem; }
.m-hd h2 { margin: 0; font-family: var(--serif); font-size: 1.05rem; }
.feed-box { display: grid; gap: .5rem; margin-block: .7rem; }
.feed-in { width: 100%; min-height: 44px; padding: 0 .7rem; border: 1px solid var(--ls); border-radius: 8px; background: var(--bg); font-family: var(--mono); font-size: .8125rem; }
.feed-pre { display: block; padding: .55rem .7rem; border-radius: 8px; background: var(--sb); font-family: var(--mono); font-size: .75rem; word-break: break-all; }
.copy-btn[data-copied="1"] .c-idle, .copy-btn:not([data-copied="1"]) .c-done { display: none; }
`);

/**
 * Interactive reading & listening controller.
 * Strict Chrome CSP compliance: NEVER writes to element.style or wall clock.
 */
export const APP_JS_BODY = stripJsIndent(`
(() => {
  const root = document.documentElement;
  const $ = (s, p = document) => p.querySelector(s);
  const $$ = (s, p = document) => p.querySelectorAll(s);
  const byId = (id) => document.getElementById(id);
  const on = (el, ev, fn) => el?.addEventListener(ev, fn);
  const attr = (el, k, v) => el?.setAttribute(k, String(v));
  const save = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
  const load = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const fmt = (s) => {
    const t = Math.max(0, Math.round(Number(s) || 0));
    return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
  };

  const langTabs = $$('[data-lang-tab]');
  const setLang = (l, p) => {
    const n = l === 'zh' ? 'zh' : 'en';
    root.dataset.lang = n;
    root.lang = n === 'zh' ? 'zh-Hans' : 'en';
    for (const b of langTabs) attr(b, 'aria-selected', b.dataset.langTab === n);
    if (p) save('newsroom_lang', n);
  };
  setLang(root.dataset.lang || 'en', false);
  for (const b of langTabs) on(b, 'click', () => setLang(b.dataset.langTab, true));

  const themeBtn = byId('theme-toggle');
  const themeLbl = byId('theme-label');
  const themeMeta = $('meta[name="theme-color"]');
  const themes = ['auto', 'light', 'dark'];
  const tNames = { auto: 'Auto', light: 'Light', dark: 'Dark' };
  const setTheme = (t, p) => {
    const n = themes.includes(t) ? t : 'auto';
    root.dataset.theme = n;
    if (themeLbl) themeLbl.textContent = tNames[n];
    if (themeMeta) {
      const dark = n === 'dark' || (n === 'auto' && matchMedia?.('(prefers-color-scheme: dark)').matches);
      attr(themeMeta, 'content', dark ? '#111315' : '#faf7f2');
    }
    if (p) save('newsroom_theme', n);
  };
  setTheme(root.dataset.theme || 'auto', false);
  on(themeBtn, 'click', () => setTheme(themes[(themes.indexOf(root.dataset.theme || 'auto') + 1) % 3], true));

  const topicBtns = $$('[data-topic-btn]');
  const secs = $$('.story-section');
  for (const b of topicBtns) {
    on(b, 'click', () => {
      const tp = b.dataset.topicBtn || 'all';
      if (tp === 'all') delete root.dataset.topic; else root.dataset.topic = tp;
      for (const x of topicBtns) attr(x, 'aria-pressed', (x.dataset.topicBtn || 'all') === tp);
      for (const s of secs) s.hidden = tp !== 'all' && !s.querySelector('.story[data-topic="' + tp + '"]');
    });
  }

  on(document, 'click', (ev) => {
    const el = ev.target?.closest ? ev.target : null;
    if (!el) return;
    const exp = el.closest('[data-expand-story]');
    if (exp) {
      const c = exp.closest('.story');
      if (c) {
        const open = c.dataset.expanded === '1';
        if (open) delete c.dataset.expanded; else c.dataset.expanded = '1';
        attr(exp, 'aria-expanded', !open);
      }
      return;
    }
    const pk = el.closest('[data-peek]');
    if (pk) {
      const c = pk.closest('.story');
      if (c) {
        const open = c.dataset.peek === '1';
        if (open) delete c.dataset.peek; else c.dataset.peek = '1';
        attr(pk, 'aria-pressed', !open);
      }
    }
  });

  const openDlg = (d) => { if (d) typeof d.showModal === 'function' ? d.showModal() : attr(d, 'open', ''); };
  const closeDlg = (d) => { if (d) typeof d.close === 'function' && d.open ? d.close() : d.removeAttribute('open'); };
  const gDlg = byId('glossary-drawer');
  const gList = byId('glossary-list');
  on(byId('glossary-btn'), 'click', () => {
    if (gList && !gList.childElementCount) {
      const seen = new Set();
      $$('.story').forEach((st, i) => {
        for (const li of $$('.vl li', st)) {
          const k = ($('strong', li)?.textContent || '').trim().toLowerCase();
          if (!k || seen.has(k)) continue;
          seen.add(k);
          const cp = li.cloneNode(true);
          const sp = document.createElement('span');
          sp.className = 'sn num';
          sp.textContent = '#' + (i + 1) + ' ';
          cp.insertBefore(sp, cp.firstChild);
          gList.appendChild(cp);
        }
      });
    }
    openDlg(gDlg);
  });

  const pDlg = byId('podcast-dialog');
  const tokIn = byId('podcast-token-input');
  const feedPre = byId('podcast-feed-url');
  const copyBtn = byId('copy-feed-btn');
  let fLang = 'en';
  const updFeed = () => {
    if (feedPre) feedPre.textContent = (location?.origin || '') + '/pub/' + (tokIn?.value.trim() || '<listener-token>') + '/feeds/podcast-' + fLang + '.xml';
  };
  if (tokIn) {
    const st = load('newsroom_podcast_token');
    if (st) tokIn.value = st;
    on(tokIn, 'input', () => { save('newsroom_podcast_token', tokIn.value.trim()); updFeed(); });
  }
  for (const b of $$('[data-podcast-help]')) {
    on(b, 'click', () => { fLang = b.dataset.podcastHelp === 'zh' ? 'zh' : 'en'; updFeed(); openDlg(pDlg); });
  }
  on(copyBtn, 'click', () => {
    navigator.clipboard?.writeText?.(feedPre?.textContent || '').then(() => {
      copyBtn.dataset.copied = '1';
      setTimeout(() => { delete copyBtn.dataset.copied; }, 1800);
    }).catch(() => {});
  });
  for (const b of $$('[data-close-dialog]')) on(b, 'click', () => closeDlg(b.closest('dialog')));
  for (const d of $$('dialog.modal-dialog')) on(d, 'click', (ev) => { if (ev.target === d) closeDlg(d); });

  const audio = byId('newsroom-audio');
  const mini = byId('mini-player');
  if (!audio || !mini) return;

  const scrub = byId('player-scrubber');
  const tog = byId('player-toggle');
  const rateB = byId('player-rate');
  const trB = byId('player-transcript-btn');
  const chapL = byId('player-chapter-label');
  const timeL = byId('player-time');
  const rates = [1, 1.25, 1.5];
  let aLang = null;
  let aTurn = null;
  let dragging = false;
  let lastSave = -99;

  const getP = (l) => $('.listen-card[data-episode-panel="' + l + '"][data-episode-status="ready"]');
  const pKey = (p, l) => 'newsroom_pos_' + (p?.dataset.editionDate || 'ed') + '_' + l;

  const syncUi = () => {
    const playing = !audio.paused && !audio.ended;
    root.dataset.playerState = playing ? 'playing' : 'paused';
    if (tog) tog.textContent = playing ? '❚❚' : '▶';
    for (const b of $$('[data-play-episode]')) {
      if (playing && b.dataset.playEpisode === aLang) b.dataset.playing = '1'; else delete b.dataset.playing;
    }
  };
  const setRate = (r, p) => {
    const v = rates.includes(r) ? r : 1;
    audio.playbackRate = v;
    if (rateB) rateB.textContent = v + '×';
    if (p) save('newsroom_rate', String(v));
  };
  const ir = Number(load('newsroom_rate'));
  if (rates.includes(ir)) setRate(ir, false);

  const syncProg = () => {
    if (!aLang) return;
    const p = getP(aLang);
    const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : Number(p?.dataset.durationSec || 0);
    const cur = audio.currentTime || 0;
    if (timeL) timeL.textContent = fmt(cur) + ' / ' + fmt(dur);
    if (scrub && !dragging && dur > 0) scrub.value = String(Math.min(1000, Math.max(0, Math.round((cur / dur) * 1000))));

    const chs = $$('[data-chapter-btn="' + aLang + '"]');
    let cc = null;
    for (const c of chs) if (cur + 0.25 >= Number(c.dataset.startSec || 0)) cc = c;
    for (const c of chs) attr(c, 'aria-current', c === cc);
    if (chapL) chapL.textContent = (cc && $('.chap-ttl', cc)?.textContent) || p?.dataset.hosts || 'AI News';

    let ct = null;
    for (const li of $$('[data-turn="' + aLang + '"]')) if (cur + 0.2 >= Number(li.dataset.startSec || 0)) ct = li;
    if (ct !== aTurn) {
      if (aTurn) delete aTurn.dataset.active;
      aTurn = ct;
      if (aTurn) {
        aTurn.dataset.active = '1';
        if (root.dataset.drawerOpen === 'transcript') aTurn.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
      }
    }
  };

  const setMedia = (p, l) => {
    if (!('mediaSession' in navigator) || typeof MediaMetadata !== 'function') return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: (l === 'zh' ? 'AI 新闻播客 · ' : 'AI News Briefing · ') + (p?.dataset.editionDate || ''),
      artist: p?.dataset.hosts || 'AI News',
      album: 'AI News · AI 新闻',
      artwork: [{ src: '/pub/static/icon-512.svg', sizes: '512x512', type: 'image/svg+xml' }],
    });
    const acts = {
      play: () => audio.play()?.catch(() => {}),
      pause: () => audio.pause(),
      seekbackward: () => { audio.currentTime = Math.max(0, audio.currentTime - 15); },
      seekforward: () => { audio.currentTime = Math.min(audio.duration || 9999, audio.currentTime + 15); },
    };
    for (const [k, fn] of Object.entries(acts)) { try { navigator.mediaSession.setActionHandler(k, fn); } catch {} }
  };

  const loadEp = (l, play, sec) => {
    const p = getP(l);
    const src = p?.dataset.audioSrc;
    if (!p || !src) return;
    const sw = aLang !== l || audio.getAttribute('src') !== src;
    aLang = l;
    root.dataset.audioLang = l;
    mini.hidden = false;
    if (sw) {
      attr(audio, 'src', src);
      const sr = Number(load('newsroom_rate'));
      if (rates.includes(sr)) audio.playbackRate = sr;
      setMedia(p, l);
    }
    const seek = () => {
      if (typeof sec === 'number' && !Number.isNaN(sec)) audio.currentTime = Math.max(0, sec);
      else if (sw) {
        const sp = parseFloat(load(pKey(p, l)) || '');
        if (sp > 3 && (!Number.isFinite(audio.duration) || sp < audio.duration - 3)) audio.currentTime = sp;
      }
      syncProg();
    };
    if (audio.readyState >= 1) seek(); else audio.addEventListener('loadedmetadata', seek, { once: true });
    if (play) audio.play()?.catch(() => {});
    syncUi();
    syncProg();
  };

  for (const b of $$('[data-play-episode]')) {
    on(b, 'click', () => {
      const l = b.dataset.playEpisode === 'zh' ? 'zh' : 'en';
      if (aLang === l && !audio.paused) audio.pause(); else loadEp(l, true);
    });
  }
  on(document, 'click', (ev) => {
    const el = ev.target?.closest ? ev.target : null;
    if (!el) return;
    const sk = el.closest('[data-seek-lang]');
    if (sk) { loadEp(sk.dataset.seekLang === 'zh' ? 'zh' : 'en', true, Number(sk.dataset.seekSec || 0)); return; }
    const ch = el.closest('[data-chapter-btn]');
    if (ch) loadEp(ch.dataset.chapterBtn === 'zh' ? 'zh' : 'en', true, Number(ch.dataset.startSec || 0));
  });

  on(tog, 'click', () => {
    if (!aLang) loadEp(root.dataset.lang === 'zh' && getP('zh') ? 'zh' : (getP('en') ? 'en' : 'zh'), true);
    else if (audio.paused) audio.play()?.catch(() => {}); else audio.pause();
  });
  on(byId('player-back'), 'click', () => { audio.currentTime = Math.max(0, (audio.currentTime || 0) - 15); });
  on(byId('player-fwd'), 'click', () => { audio.currentTime = Math.min(audio.duration || 9999, (audio.currentTime || 0) + 15); });
  on(rateB, 'click', () => setRate(rates[(rates.indexOf(audio.playbackRate) + 1) % 3], true));

  on(scrub, 'pointerdown', () => { dragging = true; });
  on(scrub, 'input', () => {
    const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : Number(getP(aLang)?.dataset.durationSec || 0);
    if (dur > 0 && timeL) timeL.textContent = fmt((Number(scrub.value) / 1000) * dur) + ' / ' + fmt(dur);
  });
  on(scrub, 'change', () => {
    dragging = false;
    if (Number.isFinite(audio.duration) && audio.duration > 0) audio.currentTime = (Number(scrub.value) / 1000) * audio.duration;
  });

  const setDrw = (open, l) => {
    if (l) { root.dataset.audioLang = l; if (!aLang && getP(l)) loadEp(l, false); }
    if (open) root.dataset.drawerOpen = 'transcript'; else delete root.dataset.drawerOpen;
    attr(trB, 'aria-expanded', open);
  };
  for (const b of $$('[data-open-drawer="transcript"]')) {
    on(b, 'click', () => {
      const l = b.dataset.drawerLang === 'zh' ? 'zh' : 'en';
      setDrw(!(root.dataset.drawerOpen === 'transcript' && root.dataset.audioLang === l), l);
    });
  }
  on(trB, 'click', () => setDrw(root.dataset.drawerOpen !== 'transcript', aLang || (root.dataset.lang === 'zh' ? 'zh' : 'en')));
  for (const b of $$('[data-close-drawer]')) on(b, 'click', () => setDrw(false));
  on(document, 'keydown', (ev) => { if (ev.key === 'Escape' && root.dataset.drawerOpen) setDrw(false); });

  on(audio, 'play', syncUi);
  on(audio, 'pause', () => {
    syncUi();
    if (aLang) save(pKey(getP(aLang), aLang), String(Math.floor(audio.currentTime || 0)));
  });
  on(audio, 'ended', syncUi);
  on(audio, 'timeupdate', () => {
    syncProg();
    if (aLang && Math.abs((audio.currentTime || 0) - lastSave) >= 3) {
      lastSave = audio.currentTime || 0;
      save(pKey(getP(aLang), aLang), String(Math.floor(lastSave)));
    }
  });
})();
`);

export const MANIFEST_WEBMANIFEST_BODY = `${JSON.stringify(
  {
    name: 'AI News · AI 新闻',
    short_name: 'AI News',
    description: 'Daily bilingual AI news briefing and two-host podcast.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#faf7f2',
    theme_color: '#faf7f2',
    icons: [
      { src: '/pub/static/icon-192.svg', sizes: '192x192', type: 'image/svg+xml', purpose: 'any' },
      { src: '/pub/static/icon-512.svg', sizes: '512x512', type: 'image/svg+xml', purpose: 'any maskable' },
    ],
  },
  null,
  2,
)}\n`;

function renderEditorialIconSvg(size: number, variant: 'dark' | 'paper'): string {
  const bg = variant === 'paper' ? '#faf7f2' : '#1c1917';
  const fg = variant === 'paper' ? '#1c1917' : '#faf7f2';
  const accent = variant === 'paper' ? '#b83a1b' : '#f08c5b';
  const rx = Math.round(size * 0.2);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">`,
    `<rect width="512" height="512" rx="${rx}" fill="${bg}"/>`,
    `<rect x="64" y="84" width="384" height="16" rx="8" fill="${accent}"/>`,
    `<text x="256" y="268" font-family="Georgia,serif" font-size="168" font-weight="700" fill="${fg}" text-anchor="middle">AI</text>`,
    `<text x="256" y="404" font-family="PingFang SC,Noto Sans CJK SC,sans-serif" font-size="104" font-weight="700" fill="${accent}" text-anchor="middle">新闻</text>`,
    '</svg>\n',
  ].join('');
}

export const ICON_192_SVG = renderEditorialIconSvg(192, 'dark');
export const ICON_512_SVG = renderEditorialIconSvg(512, 'dark');
export const APPLE_TOUCH_ICON_SVG = renderEditorialIconSvg(180, 'paper');

export const PUBLISHED_ASSET_PATHS = {
  bootJs: `assets/boot.${fnv1aHex(BOOT_JS_BODY)}.js`,
  appCss: `assets/app.${fnv1aHex(APP_CSS_BODY)}.css`,
  appJs: `assets/app.${fnv1aHex(APP_JS_BODY)}.js`,
  manifest: 'pub/static/manifest.webmanifest',
  icon192: 'pub/static/icon-192.svg',
  icon512: 'pub/static/icon-512.svg',
  appleTouchIcon: 'pub/static/apple-touch-icon.svg',
} as const;

export function getPublishedStaticAssets(): PublishedAsset[] {
  return [
    { key: PUBLISHED_ASSET_PATHS.bootJs, body: BOOT_JS_BODY, contentType: 'text/javascript; charset=utf-8' },
    { key: PUBLISHED_ASSET_PATHS.appCss, body: APP_CSS_BODY, contentType: 'text/css; charset=utf-8' },
    { key: PUBLISHED_ASSET_PATHS.appJs, body: APP_JS_BODY, contentType: 'text/javascript; charset=utf-8' },
    { key: PUBLISHED_ASSET_PATHS.manifest, body: MANIFEST_WEBMANIFEST_BODY, contentType: 'application/manifest+json' },
    { key: PUBLISHED_ASSET_PATHS.icon192, body: ICON_192_SVG, contentType: 'image/svg+xml' },
    { key: PUBLISHED_ASSET_PATHS.icon512, body: ICON_512_SVG, contentType: 'image/svg+xml' },
    { key: PUBLISHED_ASSET_PATHS.appleTouchIcon, body: APPLE_TOUCH_ICON_SVG, contentType: 'image/svg+xml' },
  ];
}
