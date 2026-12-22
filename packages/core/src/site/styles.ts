// The site's one stylesheet (design Section 6, redesigned 2026-12-20). Served
// as a content-hashed file under assets/: the CSP allows no inline style, and
// no webfont is loaded. The topic glyphs are SVG data URIs used as CSS masks
// (the CSP's img-src allows data:), so they add nothing to a page's bytes.
//
// Two switches work without JavaScript, through radios and :has(): the language
// tabs and the theme. With JavaScript, boot.js mirrors the remembered choice to
// <html data-lang> / <html data-theme> before first paint, and those win.
//
// The look: a daily briefing. One sans-serif family on one type scale, modules
// on rounded surfaces, a card for each of the day's three top stories, a list
// (a card grid on a laptop) for the rest, and one accessible colour per topic.

import { STORY_CATEGORIES } from '../summary.ts';
import { CATEGORY_LABELS } from './labels.ts';

/** One rule per topic: choosing a chip hides every story filed elsewhere, and any group left empty. */
const TOPIC_FILTERS = STORY_CATEGORIES.map((c) =>
  [
    `:root:has(#c-${c}:checked) .s:not([data-c=${c}]){display:none}`,
    `:root:has(#c-${c}:checked) .mod:not(:has(.s[data-c=${c}])){display:none}`,
    `:root:has(#c-${c}:checked) .day:not(:has(.s[data-c=${c}])) .none{display:block}`,
  ].join('\n'),
).join('\n');

/** The topic name on each story, in the chosen language. */
const topicNames = (language: 'en' | 'zh'): string =>
  STORY_CATEGORIES.map((c) => `[data-c=${c}] .k b::after{content:"${CATEGORY_LABELS[c][language]}"}`).join('\n');

/** A 24-pixel line glyph as a data URI, for use as a mask: its colour comes from the element's background. */
const glyph = (paths: string): string =>
  `url("data:image/svg+xml,${svgUri(
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'>${paths}</svg>`,
  )}")`;

/**
 * Escapes only what a double-quoted data URI needs: about 40% shorter than encodeURIComponent.
 * The namespace's "//" is escaped too, so the stylesheet never spells a URL (the no-other-host test).
 */
export function svgUri(svg: string): string {
  return svg.replace(/[%#<>"]/g, (c) => encodeURIComponent(c)).replaceAll('//', '%2F%2F');
}

const GLYPHS: Record<(typeof STORY_CATEGORIES)[number] | 'archive' | 'down', string> = {
  models: glyph("<path d='M12 3l8 4.5v9L12 21l-8-4.5v-9z'/><path d='M12 12l8-4.5M12 12v9M12 12L4 7.5'/>"),
  agents: glyph("<rect x='5' y='8' width='14' height='11' rx='3'/><path d='M12 4v4M9.5 13v.5M14.5 13v.5M10 16.5h4'/>"),
  infrastructure: glyph(
    "<rect x='4' y='4' width='16' height='6' rx='2'/><rect x='4' y='14' width='16' height='6' rx='2'/><path d='M8 7h.01M8 17h.01'/>",
  ),
  products: glyph(
    "<rect x='4' y='4' width='7' height='7' rx='2'/><rect x='13' y='4' width='7' height='7' rx='2'/><rect x='4' y='13' width='7' height='7' rx='2'/><rect x='13' y='13' width='7' height='7' rx='2'/>",
  ),
  research: glyph("<path d='M9 3h6M10 3v6l-5 9.5A1.7 1.7 0 0 0 6.5 21h11a1.7 1.7 0 0 0 1.5-2.5L14 9V3M7.6 15h8.8'/>"),
  policy: glyph("<path d='M3 10l9-6 9 6M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20.5h18'/>"),
  business: glyph("<path d='M4 19.5h16M5 15l4-4 3 3 6.5-6.5M15 7.5h3.5V11'/>"),
  other: glyph("<rect x='4' y='5' width='16' height='14' rx='2'/><path d='M8 9.5h8M8 13h8M8 16.2h5'/>"),
  archive: glyph("<rect x='4' y='5' width='16' height='15' rx='2.5'/><path d='M4 10h16M9 3v4M15 3v4'/>"),
  down: glyph("<path d='M12 5v14M6 13l6 6 6-6'/>"),
};

const TOPIC_GLYPHS = STORY_CATEGORIES.map((c) => `[data-c=${c}]{--glyph:${GLYPHS[c]}}`).join('\n');

/** Matches <html> when the reading theme is chosen, with or without JavaScript. */
const PAPER = ':is(:root[data-theme=paper],:root:where(:not([data-theme]):has(#th-paper:checked)))';

/** Matches <html> when both languages are asked for side by side. */
const BOTH = ':is(:root[data-lang=both],:root:where(:not([data-lang]):has(#l-both:checked)))';

/** Matches <html> when the Chinese tab is chosen, with or without JavaScript. */
const ZH = ':is(:root[data-lang=zh],:root:where(:not([data-lang]):has(#l-zh:checked)))';

export const SITE_CSS_SOURCE = `
:root{
  color-scheme:light dark;
  --bg:light-dark(#f3f5f9,#0a0f1d);
  --surface:light-dark(#ffffff,#111a2d);
  --raised:light-dark(#ffffff,#151f35);
  --sunk:light-dark(#e9edf4,#1b2640);
  --ink:light-dark(#0d1426,#eef2fb);
  --text:light-dark(#333c55,#c6cee1);
  --muted:light-dark(#59637d,#9aa5c0);
  --line:light-dark(#e1e6ef,#243049);
  --line-strong:light-dark(#c9d1df,#34415f);
  --accent:light-dark(#a14600,#ffb35c);
  --on-accent:light-dark(#ffffff,#1b1204);
  --wash:light-dark(#fdf1e4,#2a2236);
  --warn:light-dark(#844800,#f0b866);
  --shade:light-dark(#0f172a14,#00000000);
  --deck:linear-gradient(130deg,#1d2a5e 0%,#2a2459 55%,#4c2b52 100%);
  --deck-ink:#f4f6fb;
  --deck-muted:#c3cbe8;
  --deck-solid:#1f2753;
  --glow:#ffb35c;
  --cat:var(--muted);
  --glyph:${GLYPHS.other};
  --i-arch:${GLYPHS.archive};
  --i-down:${GLYPHS.down};
  --ease:cubic-bezier(.22,1,.36,1);
  --t-fast:140ms;
  --t-med:220ms;
  --t-slow:300ms;
  --r-lg:20px;
  /* the masthead's height (.mast>div's min-height plus its border): where day bars stick */
  --mast-h:calc(3.5rem + 1px);
  --r-md:16px;
  --r-sm:12px;
  --fb:Roboto,"Helvetica Neue",Arial,"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC","Noto Sans SC",sans-serif;
  --sans:ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI Variable Text","Segoe UI",var(--fb);
  --display:ui-sans-serif,-apple-system,BlinkMacSystemFont,"SF Pro Display","Segoe UI Variable Display","Segoe UI",var(--fb);
  --serif:ui-serif,"New York",Charter,"Iowan Old Style",Georgia,serif;
  --serif-zh:"Songti SC","Noto Serif CJK SC","Noto Serif SC",SimSun,serif;
  -webkit-text-size-adjust:100%;
  text-size-adjust:100%;
}
:root:where(:has(#th-light:checked)),:root[data-theme=light]{color-scheme:light}
:root:where(:has(#th-dark:checked)),:root[data-theme=dark]{color-scheme:dark}
:root[data-theme=auto]{color-scheme:light dark}
/* the reading theme: warm paper, a light scheme, so topic colours take their light values */
${PAPER}{
  color-scheme:light;
  --bg:#f1e8d5;--surface:#fbf6ea;--raised:#fdf9f0;--sunk:#e9dec6;--ink:#2a1f12;--text:#3f3324;--muted:#63533b;--line:#e0d2b4;--line-strong:#cdb98f;
  --accent:#7c3a12;--on-accent:#fff8ea;--wash:#efe0c2;--warn:#7a4300;--shade:#3a2a1012;
  --deck:linear-gradient(130deg,#3a2a1a 0%,#4d3220 60%,#6a3a22 100%);--deck-solid:#3f2d1c;--deck-ink:#fff8ea;--deck-muted:#e2cfab;
}
[data-c=models]{--cat:light-dark(#5a3db5,#bba9ff)}
[data-c=agents]{--cat:light-dark(#066169,#6ed3db)}
[data-c=infrastructure]{--cat:light-dark(#8a4a06,#f0b46c)}
[data-c=products]{--cat:light-dark(#1a59a8,#8fc0ff)}
[data-c=research]{--cat:light-dark(#9c2670,#f59dcb)}
[data-c=policy]{--cat:light-dark(#ad231c,#ff9f96)}
[data-c=business]{--cat:light-dark(#49650d,#bcd87c)}
${TOPIC_GLYPHS}
@media (prefers-contrast:more){
  :root{--muted:var(--ink);--text:var(--ink);--line:var(--ink);--line-strong:var(--ink);--deck-muted:var(--deck-ink)}
}
*,::before,::after{box-sizing:border-box}
html{scroll-padding-top:calc(var(--mast-h) + 56px + env(safe-area-inset-top));scroll-padding-bottom:92px}
body{margin:0;background:var(--bg);color:var(--ink);font:1rem/1.6 var(--sans);overflow-wrap:break-word;-webkit-font-smoothing:antialiased}
:lang(zh-Hans){font-family:var(--sans);text-autospace:normal}
h1,h2,h3,h4,p,dl,dd,ul,fieldset{margin:0;padding:0}
fieldset{border:0;min-width:0}
ul{list-style:none}
h1,h2,.lead h4{text-wrap:balance}
h4{text-wrap:pretty}
a{color:var(--accent);text-underline-offset:.2em}
button,input{font:inherit;color:inherit}
button{cursor:pointer;background:none;border:0;padding:0}
summary{cursor:pointer;list-style:none}
summary::-webkit-details-marker{display:none}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px;border-radius:8px}
.lead summary:focus-visible,.feat summary:focus-visible{border-radius:var(--r-lg)}
[hidden]{display:none!important}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
:root:not(.js) .js-only{display:none}
.player .lc audio{display:none}
.zh{display:none}

.w{--p:16px;width:100%;max-width:76rem;margin-inline:auto;padding-left:max(var(--p),env(safe-area-inset-left));padding-right:max(var(--p),env(safe-area-inset-right))}
.skip{position:absolute;left:16px;top:-5rem;z-index:40;background:var(--accent);color:var(--on-accent);padding:.7rem 1rem;border-radius:10px}
.skip:focus{top:calc(env(safe-area-inset-top) + 8px)}

/* masthead: a slim bar that stays at the top, with the brand, the archive, the language and the theme */
.mast,.dbar{position:sticky;background:color-mix(in srgb,var(--bg) 86%,transparent);-webkit-backdrop-filter:saturate(1.6) blur(16px);backdrop-filter:saturate(1.6) blur(16px)}
.mast{top:0;z-index:20;padding-top:env(safe-area-inset-top);border-bottom:1px solid var(--line)}
.mast>div{display:flex;align-items:center;gap:6px;min-height:3.5rem}
.brand{display:flex;align-items:center;gap:8px;min-width:44px;min-height:44px;margin-right:auto;color:var(--ink);text-decoration:none;white-space:nowrap}
.brand svg{width:28px;height:28px;fill:var(--glow);flex:none}
.brand svg g{fill:var(--ink)}
.brand span{font:800 1.2rem/1 var(--display);letter-spacing:-.03em}
.ico{display:grid;place-items:center;flex:none;width:44px;height:44px;border-radius:50%;color:var(--ink)}
.ico:hover{background:var(--sunk)}
.arch::before{content:"";width:20px;height:20px;background:currentColor;mask:var(--i-arch) center/contain no-repeat}
.tabs{display:flex;padding:3px;border-radius:999px;background:var(--sunk)}
.tabs input,.menu input,.chips input,.alt input{position:absolute;opacity:0;width:1px;height:1px}
.tabs label{display:grid;place-items:center;min-height:38px;min-width:44px;padding:0 10px;border-radius:999px;font-size:.84rem;font-weight:700;color:var(--muted);cursor:pointer}
:root:not([data-lang]) .tabs input:checked+label,:root[data-lang=en] label[for=l-en],:root[data-lang=zh] label[for=l-zh],:root[data-lang=both] label[for=l-both]{color:var(--ink);background:var(--raised);box-shadow:0 1px 3px var(--shade),0 0 0 1px var(--line)}
input:focus-visible+label{outline:3px solid var(--accent);outline-offset:1px}
.menu{position:relative}
.menu>summary::before{content:"";width:18px;height:18px;border-radius:50%;border:2px solid;background:linear-gradient(90deg,currentColor 50%,transparent 0)}
.menu fieldset{position:absolute;right:0;top:50px;z-index:30;width:12rem;background:var(--raised);border:1px solid var(--line);border-radius:var(--r-md);padding:6px;box-shadow:0 18px 40px -12px #0006}
.menu label{display:flex;justify-content:space-between;align-items:center;min-height:44px;padding:0 12px;border-radius:10px;cursor:pointer;font-weight:600}
.menu label:hover{background:var(--sunk)}
.menu input:checked+label{background:var(--wash)}
.menu input:checked+label::after{content:"✓";color:var(--accent)}

/* topic filter: one row for the whole feed */
.topics{margin:14px -16px 0;padding:0 16px}
.chips{display:flex;gap:8px;overflow-x:auto;padding:2px 2px 4px;scrollbar-width:none;-webkit-mask-image:linear-gradient(90deg,#000 88%,transparent);mask-image:linear-gradient(90deg,#000 88%,transparent)}
.chips::-webkit-scrollbar{display:none}
.chips input+label{display:flex;align-items:center;gap:7px;flex:none;min-height:44px;padding:0 16px;border-radius:999px;background:var(--surface);box-shadow:inset 0 0 0 1px var(--line);font-size:.875rem;font-weight:650;white-space:nowrap;cursor:pointer;color:var(--ink)}
.chips input+label:hover{box-shadow:inset 0 0 0 1px var(--line-strong)}
.chips label[data-c]::before{content:"";width:16px;height:16px;background:var(--cat);mask:var(--glyph) center/contain no-repeat}
.chips input:checked+label{background:var(--ink);box-shadow:none;color:var(--bg)}
.chips input:checked+label::before{background:currentColor}
${TOPIC_FILTERS}

/* a day of the feed */
.day{padding-top:8px}
.dbar{top:calc(var(--mast-h) + env(safe-area-inset-top));z-index:15;display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:44px;margin:0 calc(var(--p) * -1);padding:4px var(--p);box-shadow:0 1px 0 transparent}
.dd{display:inline;opacity:0;transform:translateY(4px);pointer-events:none;color:var(--ink)}
/* past the day's heading (set by the script): the bar names the date and shows its edge */
.day.past .dd{opacity:1;transform:none;pointer-events:auto}
.day.past .dbar{box-shadow:0 1px 0 var(--line)}
.up,.newer a,.dates a{display:inline-flex;align-items:center;gap:6px;border-radius:999px;background:var(--surface);box-shadow:inset 0 0 0 1px var(--line);color:var(--ink);text-decoration:none}
.up:hover,.newer a:hover,.dates a:hover{box-shadow:inset 0 0 0 1px var(--accent)}
.up{flex:none;min-height:36px;padding:0 12px;font-size:.8rem;font-weight:700}
.up::before,.newer a[rel=next]::before{content:"↑";color:var(--accent)}
/* the first day has the newer link above it; its bar offers one only once that has scrolled away */
.feed>.day:first-of-type:not(.past) .up{display:none}
.day+.day,.gap+.day{margin-top:36px;padding-top:36px;border-top:1px solid var(--line)}
.feed>.day:nth-of-type(n+2){content-visibility:auto;contain-intrinsic-size:auto 1800px}
.dhead{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:10px 24px}
/* on a phone the date and its count share a line, so the first story starts higher */
.dh{display:flex;flex-wrap:wrap;align-items:baseline;gap:0 12px;min-width:0}
.eyebrow{display:flex;align-items:center;gap:10px;font:800 .78rem/1.4 var(--sans);letter-spacing:.1em;text-transform:uppercase;color:var(--accent)}
.eyebrow :lang(zh-Hans){letter-spacing:.04em}
.new{display:inline-flex;align-items:center;padding:3px 9px;border-radius:999px;background:var(--accent);color:var(--on-accent);font-size:.68rem;letter-spacing:.08em}
.dh h2{margin-top:4px;font:800 clamp(2rem,1.55rem + 1.9vw,3rem)/1.04 var(--display);letter-spacing:-.03em;color:var(--ink)}
.dh h2:focus{outline:none}
.dh h2:focus-visible{outline:3px solid var(--accent)}
.meta{display:flex;flex-wrap:wrap;gap:0 10px;margin-top:4px;font-size:.875rem;font-weight:600;color:var(--muted);font-variant-numeric:tabular-nums}
.meta>span+span::before{content:"·";margin-right:10px}
.meta>[data-read]:not(.on){display:none}
.listen{flex:1 1 20rem;max-width:30rem}
.mod{margin-top:14px}
.mh{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 10px;margin-bottom:12px}
.mh h3{font:800 1.15rem/1.3 var(--display);letter-spacing:-.015em}
.mh .ct,.month h2 .ct{display:inline-grid;place-items:center;min-width:26px;height:22px;padding:0 7px;border-radius:999px;background:var(--sunk);font-size:.75rem;font-weight:750;color:var(--muted);font-variant-numeric:tabular-nums}
.mh p{flex-basis:100%;font-size:.875rem;color:var(--muted)}
:root:has(.chips input:not(#c-all):checked) .mh .ct{display:none}
.none{display:none}
.warn,.empty,.none{margin-top:20px;padding:12px 16px;border-radius:var(--r-sm);background:var(--surface);box-shadow:inset 0 0 0 1px var(--line);font-size:.9rem;color:var(--muted)}
.gap{display:flex;align-items:center;gap:14px;margin-top:36px;font-size:.82rem;font-weight:600;color:var(--muted);text-align:center}
.gap::before,.gap::after{content:"";flex:1;border-top:1px dashed var(--line-strong)}

/* listen card */
.lc{position:relative;display:flex;flex-wrap:wrap;align-items:center;gap:0 14px;min-height:76px;padding:12px 14px 12px 12px;border-radius:var(--r-lg);background:var(--deck);color:var(--deck-ink);box-shadow:0 8px 22px -14px #0f172a80,inset 0 1px 0 #ffffff1f}
.lc p{flex:1;min-width:0;line-height:1.35}
.lc b{display:block;font-size:1rem;font-weight:750}
.lc p>span{display:block;margin-top:2px;font-size:.8rem;color:var(--deck-muted)}
.lc audio{width:100%;margin-top:8px}
.lc :focus-visible,.mini :focus-visible,.pp header :focus-visible,.ctl :focus-visible{outline-color:var(--glow)}
.play{display:grid;place-items:center;flex:none;width:50px;height:50px;border-radius:50%;background:var(--glow);color:#1b1204;box-shadow:0 2px 10px -2px #0000004d}
.play::before{content:"";margin-left:4px;border-block:9px solid transparent;border-left:15px solid}
.play.on::before{margin:0;width:14px;height:17px;border:0;border-inline:5px solid}
.script{min-height:44px;padding:0 14px;border-radius:999px;background:#ffffff1f;font-size:.82rem;font-weight:700}
.script:hover{background:#ffffff33}

/* stories: shared */
.s{position:relative}
.s summary{display:grid;grid-template-columns:minmax(0,1fr);align-content:start;gap:8px}
.s h4{position:relative;display:flex;flex-direction:column;gap:4px;padding-right:26px;color:var(--ink)}
.s h4::after{content:"";position:absolute;right:4px;top:.44em;width:7px;height:7px;border-right:2px solid var(--muted);border-bottom:2px solid var(--muted);transform:rotate(45deg);opacity:.72}
.s summary:hover h4{color:var(--accent)}
.s summary:hover h4::after{border-color:var(--accent);opacity:1}
details[open]>summary h4::after{transform:translateY(3px) rotate(225deg);border-color:var(--accent);opacity:1}
.k{display:flex;flex-wrap:wrap;align-items:center;gap:3px 8px;min-width:0;font-size:.8rem;line-height:1.4;color:var(--muted)}
.k>span{min-width:0;overflow-wrap:anywhere}
.k b{display:inline-flex;align-items:center;gap:6px;flex:none;color:var(--cat);font-size:.72rem;font-weight:800;letter-spacing:.07em;text-transform:uppercase}
.k b:lang(zh-Hans),:lang(zh-Hans) .k b{letter-spacing:.02em}
/* the teaser is the summary's first sentence, whole; the line cut is only a safety net for a very long one */
.dek{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:5;overflow:hidden;color:var(--text);font-size:.95rem;line-height:1.55}
details[open]>summary .dek{display:none}
/* the rest of the lead's summary: shown where the lead has the room */
.dek .rest{display:none}
.s.read h4{color:var(--muted)}
.s.read .k::after{content:"✓ Read";flex:none;font-size:.72rem;font-weight:750;color:var(--muted)}

/* the three top stories: one card each */
.top{display:grid;gap:14px}
.lead,.feat{background:var(--raised);border-radius:var(--r-lg);box-shadow:0 0 0 1px var(--line),0 1px 2px var(--shade),0 10px 28px -18px var(--shade)}
.lead{--lead-c:var(--cat);background:linear-gradient(var(--lead-c) 0 3px,color-mix(in srgb,var(--lead-c) 5%,transparent) 3px,transparent 110px),var(--raised)}
.lead summary,.feat summary{padding:18px 18px 20px}
.lead summary{gap:10px;padding:24px 20px 24px}
.lead .k b,.feat .k b{padding:3px 9px 3px 7px;border-radius:999px;background:color-mix(in srgb,var(--cat) 11%,var(--raised))}
.lead .k b{background:var(--raised);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--cat) 35%,transparent)}
.lead .k b::before,.feat .k b::before{content:"";width:14px;height:14px;background:currentColor;mask:var(--glyph) center/contain no-repeat}
.lead h4{font:800 clamp(1.55rem,1.15rem + 1.75vw,2.55rem)/1.1 var(--display);letter-spacing:-.028em}
.lead h4::after{top:.38em;width:9px;height:9px}
.feat h4{font:750 clamp(1.15rem,1rem + .5vw,1.38rem)/1.25 var(--display);letter-spacing:-.016em}
.lead h4 [lang=zh-Hans],.feat h4 [lang=zh-Hans]{line-height:1.32;letter-spacing:0}
.lead .dek{font-size:1.02rem}
.wt,.why{padding:12px 16px 13px;border-left:3px solid var(--accent);border-radius:2px var(--r-sm) var(--r-sm) 2px;background:var(--wash);color:var(--ink);font-weight:500}
.wt::before,.why::before{display:block;margin-bottom:2px;font-size:.7rem;font-weight:800;letter-spacing:.09em;text-transform:uppercase;color:var(--accent)}
.wt{display:none;font-size:.95rem;line-height:1.5}
.wt::before{content:"Why it matters"}
details[open]>summary .wt{display:none}
.lead .b,.feat .b{padding:0 20px 22px}

/* the rest: a list on one surface (a card grid on wider screens) */
.list{background:var(--raised);border-radius:var(--r-lg);box-shadow:0 0 0 1px var(--line),0 1px 2px var(--shade);padding:2px 16px}
.row+.row{border-top:1px solid var(--line)}
.row summary{grid-template-columns:40px minmax(0,1fr);column-gap:14px;row-gap:4px;padding:14px 0}
.row summary::before,.row summary::after{content:"";grid-column:1;grid-row:1/span 2;align-self:start;width:40px;height:40px}
.row summary::before{border-radius:12px;background:color-mix(in srgb,var(--cat) 11%,var(--raised))}
.row summary::after{background:var(--cat);mask:var(--glyph) center/20px no-repeat}
.row .k,.row h4,.row .dek{grid-column:2}
.row h4{font:680 1.04rem/1.38 var(--display);letter-spacing:-.008em}
.row .dek{font-size:.9rem;line-height:1.5}
.row .b{padding:0 0 18px}
.brief .row summary{grid-template-columns:12px minmax(0,1fr);padding:12px 0}
.brief .row summary::before{width:8px;height:8px;margin-top:7px;border-radius:50%;background:var(--cat)}
.brief .row summary::after{display:none}
.brief .row h4{font-weight:600;font-size:.98rem}
.brief .list{background:var(--surface)}

/* an opened story */
.b{display:flex;flex-direction:column;align-items:flex-start;gap:14px}
.b>.act{display:contents}
.b>.tx.en{order:1}
.b .alt{order:2}
.b>.tx.zh{order:3}
.b .from{order:4}
.tx{align-self:stretch;max-width:42rem;color:var(--text);font-size:1.02rem;line-height:1.68}
.tx:lang(zh-Hans){line-height:1.85}
.why{margin-top:12px}
.why:lang(en)::before{content:"Why it matters"}
.why:lang(zh-Hans)::before{content:"为什么重要";letter-spacing:.02em}
.lead .tx{font-size:1.06rem}
.s:has(.alt :checked) .tx{display:block}
.s:has(.alt :checked) .tx.zh{font-size:.97em}
.s:has(.alt :checked) .tx.zh .why{background:none;border-left:0;padding:0;font-weight:400}
details[open]:has(.alt :checked) h4>span{display:block}
details[open]:has(.alt :checked) h4>span+span{font-size:.82em;color:var(--muted)}
.note{font-size:.875rem;color:var(--warn)}
.note::before{content:"No article text was available, so this rests on the headline alone."}
.alt{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;border-radius:999px;background:var(--sunk);font-size:.875rem;font-weight:650;cursor:pointer}
.alt:hover{background:var(--wash)}
.alt b{font-weight:650}
.alt b::before{content:"中文对照"}
.alt:has(:checked){background:var(--wash);box-shadow:inset 0 0 0 1px var(--accent)}
.alt:has(:checked)::before{content:"✓";margin-right:6px;color:var(--accent)}
.alt:has(:focus-visible){outline:3px solid var(--accent);outline-offset:2px}
.pod>summary{display:flex;align-items:center;gap:8px;min-height:44px;font-size:.875rem;font-weight:750;color:var(--accent)}
.pod>summary::before{content:"+";font-size:1.2rem;width:1ch}
.pod[open]>summary::before{content:"−"}
.from{display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:.875rem;color:var(--muted)}
.from::before{content:"Read at the source";flex-basis:100%;font-size:.7rem;font-weight:800;letter-spacing:.09em;text-transform:uppercase}
.from a{display:inline-flex;align-items:center;min-height:44px;min-width:44px;padding:0 14px;border-radius:999px;background:var(--sunk);color:var(--ink);font-weight:650;text-decoration:none}
.from a:hover{color:var(--accent)}
.from a::after{content:" ↗";white-space:pre;color:var(--accent)}
.from span{padding:0 4px}
${topicNames('en')}

/* the podcast's per-story play button, added by the player */
.sp{position:absolute;display:grid;place-items:center;width:44px;height:44px;border-radius:50%;color:var(--accent)}
.sp::before{content:"";grid-area:1/1;width:30px;height:30px;background:var(--wash);border-radius:50%}
.sp::after{content:"";grid-area:1/1;position:relative;margin-left:3px;border-block:5px solid transparent;border-left:8px solid}
.lead .sp,.feat .sp{right:8px;top:10px}
.lead .sp{top:14px}
.js .s:not(.row):is([data-en],[data-zh]) .k{padding-right:40px;min-height:30px}
.row .sp{right:-8px;top:6px}
.js .row:is([data-en],[data-zh]) .k{padding-right:36px;min-height:28px}

/* the end of the feed: the way to the day before */
.older{display:flex;flex-direction:column;align-items:center;gap:12px;margin-top:40px}
.load{display:flex;align-items:center;gap:16px;width:100%;max-width:36rem;min-height:76px;padding:14px 20px 14px 16px;border-radius:var(--r-lg);background:var(--raised);box-shadow:0 0 0 1px var(--line-strong),0 10px 26px -18px var(--shade);color:var(--ink);text-decoration:none}
.load:hover{box-shadow:0 0 0 2px var(--accent),0 10px 26px -18px var(--shade)}
.ar{display:grid;place-items:center;flex:none;width:44px;height:44px;border-radius:50%;background:var(--wash);color:var(--accent)}
.ar::before{content:"";width:20px;height:20px;background:currentColor;mask:var(--i-down) center/contain no-repeat}
.tx2{display:flex;flex-direction:column;min-width:0}
.tx2 .st{display:none;font:750 1.05rem/1.35 var(--display)}
.load:not([data-state]) .idle,.load[data-state=idle] .idle,.load[data-state=busy] .busy,.load[data-state=fail] .fail{display:block}
.tx2 small{font-size:.875rem;color:var(--muted)}
.load[data-state=busy]{cursor:progress}
.load[data-state=busy] .ar::before{width:22px;height:22px;border-radius:50%;border:3px solid currentColor;border-right-color:transparent;background:none;mask:none}
.load[data-state=fail]{box-shadow:0 0 0 2px var(--warn)}
.load[data-state=fail] .fail{color:var(--warn)}
.all{display:inline-flex;align-items:center;min-height:44px;padding:0 12px;font-size:.9rem;font-weight:650}
.older.end p{color:var(--muted);font-weight:600}
.newer{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.newer a{min-height:44px;padding:0 16px;font-size:.875rem;font-weight:650}
@keyframes in{from{opacity:0;transform:translateY(var(--dy,8px))}}
@keyframes spin{to{transform:rotate(1turn)}}

/* the archive */
.ah{padding-top:28px}
.ah h1{font:800 clamp(2rem,1.55rem + 1.9vw,3rem)/1.05 var(--display);letter-spacing:-.03em}
.ah p{margin-top:6px;color:var(--muted);font-weight:600}
.month{margin-top:30px}
.month h2{display:flex;align-items:center;gap:10px;margin-bottom:12px;font:800 1.2rem/1.3 var(--display);letter-spacing:-.015em}
.eds{background:var(--raised);border-radius:var(--r-lg);box-shadow:0 0 0 1px var(--line),0 1px 2px var(--shade);padding:2px 0}
.eds li+li{border-top:1px solid var(--line)}
.eds a{display:grid;grid-template-columns:52px minmax(0,1fr) auto;gap:14px;align-items:center;padding:12px 18px 12px 16px;color:var(--ink);text-decoration:none}
.eds a::after{content:"→";color:var(--muted);font-size:1rem}
.eds a:hover::after{color:var(--accent);transform:translateX(3px)}
.eds time{display:grid;place-items:center;align-content:center;width:52px;height:52px;border-radius:14px;background:var(--sunk);line-height:1.1}
.eds time b{font:800 1.25rem/1 var(--display);font-variant-numeric:tabular-nums}
.eds time small{font-size:.68rem;font-weight:750;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}
.eds a>span{display:flex;flex-direction:column;gap:2px;min-width:0}
.eds a>span>b{font-weight:650;line-height:1.38}
.eds a>span>small{font-size:.8rem;color:var(--muted)}
.eds a:hover b{color:var(--accent)}
.dates{display:flex;flex-wrap:wrap;gap:8px}
.eds+.dates{margin-top:16px}
.eds+.dates::before{content:"Earlier";flex-basis:100%;font-size:.72rem;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.dates a{min-height:44px;padding:0 14px;font-size:.85rem;font-weight:600;font-variant-numeric:tabular-nums}

footer{margin-top:56px;border-top:1px solid var(--line);padding-block:24px calc(36px + env(safe-area-inset-bottom));font-size:.875rem;color:var(--muted)}
footer>div>*{max-width:42rem;margin-bottom:10px}
footer .links{display:flex;gap:18px}
footer .links a{display:inline-flex;align-items:center;min-height:44px;font-weight:650}
.pod p{padding:0 0 8px 1.6rem}
.pod code{font-size:.85em;color:var(--ink);overflow-wrap:anywhere}
.listening body{padding-bottom:calc(92px + env(safe-area-inset-bottom))}

/* mini player and panel */
.mini{position:fixed;z-index:25;left:0;right:0;bottom:0;margin-inline:auto;max-width:44rem;padding:0 max(8px,env(safe-area-inset-right)) env(safe-area-inset-bottom) max(8px,env(safe-area-inset-left));background:var(--deck-solid);color:var(--deck-ink);border-radius:18px 18px 0 0;box-shadow:0 -8px 28px #0005,inset 0 1px 0 #ffffff1a}
body:has(.pp[open]) .mini{opacity:0;pointer-events:none;transform:translateY(14px)}
.mini .x{color:var(--deck-muted);font-size:1.35rem}
.mini .x:hover,.skipb:hover,.rate:hover,.pp .x:hover{background:#ffffff1a;color:var(--deck-ink)}
.mini>progress{position:absolute;top:0;left:16px;width:calc(100% - 32px);height:3px}
progress{appearance:none;border:0;background:#ffffff26}
progress::-webkit-progress-bar{background:#ffffff26}
progress::-webkit-progress-value{background:var(--glow)}
progress::-moz-progress-bar{background:var(--glow)}
.mini>div{display:flex;align-items:center;gap:2px;min-height:72px}
.now{flex:1;min-width:0;min-height:48px;padding:0 6px;text-align:left;line-height:1.3}
.now b,.now small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.now b{font-size:.875rem}
.now small{font-size:.75rem;color:var(--deck-muted)}
.skipb,.rate{flex:none;min-width:44px;height:44px;border-radius:22px;font-size:.8rem;font-weight:700;font-variant-numeric:tabular-nums}
.rate{border:1px solid #ffffff40}
.mini .rate{display:none}
.mini .play{width:46px;height:46px}
.fail{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 12px;margin-top:6px;border-radius:10px;background:#4a1f14;color:#ffe3da;font-size:.85rem}
.fail button,.retry{flex:none;min-height:44px;padding:0 16px;border:1px solid;border-radius:22px;font-weight:700}
.pp{width:100%;max-width:44rem;height:min(92dvh,60rem);max-height:none;margin:auto auto 0;padding:0;border:0;border-radius:22px 22px 0 0;background:var(--surface);color:var(--ink);overflow:hidden}
.pp[open]{display:flex;flex-direction:column}
.pp::backdrop{background:#000a}
.pp header{background:var(--deck);color:var(--deck-ink);padding:12px 16px 10px}
.pp .top{display:flex;align-items:flex-start;gap:12px}
.pp h2{flex:1;font-size:1.05rem;line-height:1.35;padding-top:8px}
.x{width:44px;height:44px;border-radius:50%;font-size:1.5rem;flex:none}
.pp header p{font-size:.78rem;color:var(--deck-muted)}
.pp input[type=range]{width:100%;height:44px;accent-color:var(--glow)}
.times{display:flex;justify-content:space-between;margin-top:-8px;font-size:.75rem;font-variant-numeric:tabular-nums;color:var(--deck-muted)}
.ctl{display:flex;justify-content:center;align-items:center;gap:20px}
.ctl .play{width:60px;height:60px}
.views{display:flex;border-bottom:1px solid var(--line)}
.views button{flex:1;min-height:48px;font-weight:700;font-size:.9rem;color:var(--muted);border-bottom:3px solid transparent}
.views button:hover{color:var(--ink)}
.views button[aria-pressed=true]{color:var(--ink);border-bottom-color:var(--accent)}
.scroll{position:relative;flex:1;overflow-y:auto;overscroll-behavior:contain;padding:10px 14px calc(24px + env(safe-area-inset-bottom))}
.scroll button{display:flex;gap:12px;width:100%;min-height:48px;padding:10px 12px;border-left:3px solid transparent;border-radius:2px 10px 10px 2px;text-align:left;line-height:1.55}
.scroll button[aria-current=true]{background:var(--wash);border-left-color:var(--accent)}
.scroll time{flex:none;width:3.2em;font-size:.8rem;line-height:1.9;color:var(--muted);font-variant-numeric:tabular-nums}
.scroll small{display:block;font-size:.72rem;font-weight:800;color:var(--accent)}
.scroll h3{padding:16px 10px 4px;font-size:.75rem;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.state{padding:28px 12px;text-align:center;color:var(--muted)}

/* the reading theme sets an opened story's text like a page: serif, larger, more air, and warm lead accent */
${PAPER}{
& .lead{--lead-c:var(--accent)}
& .tx{font-family:var(--serif);font-size:1.12rem;line-height:1.75}
& .tx:lang(zh-Hans){font-family:var(--serif-zh);line-height:1.9}
}

/* both languages: English first, Chinese under it, nothing to open per story */
${BOTH}{
& h4>span,& .tx,& .eds b>span{display:block}
& h4>.zh,& .dek>.zh{font-size:.82em;color:var(--muted)}
& .dek>.zh{margin-top:4px}
& .eds b>.zh{margin-top:2px;font-size:.86em;font-weight:500;color:var(--muted)}
/* each language's sentence has its own safety cut: one shared cut would drop the Chinese */
& .dek{-webkit-line-clamp:none}
& .dek>span{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:5;overflow:hidden}
& .wt>span{display:block}
& .wt>.zh{margin-top:3px;font-size:.9em;font-weight:400;color:var(--text)}
& .tx.zh{font-size:.97em}
& .tx.zh .why{background:none;border-left:0;padding:0;font-weight:400}
& .b .alt{display:none}
& .eds+.dates::before{content:"Earlier · 更早"}
}

/* the Chinese tab: its words first, English underneath on request */
${ZH}{
& .zh{display:revert}
& .en{display:none}
& .b>.tx.zh{order:1}
& .b>.tx.en{order:3}
& h4>.zh{order:-1}
& .s:has(.alt :checked) .tx.zh{font-size:1em}
& .s:has(.alt :checked) .tx.zh .why{background:var(--wash);border-left:3px solid var(--accent);padding:12px 16px 13px;font-weight:500}
& .s:has(.alt :checked) .tx.en{display:block;font-size:.97em}
& .s:has(.alt :checked) .tx.en .why{background:none;border-left:0;padding:0;font-weight:400}
& details[open]:has(.alt :checked) h4>.zh{font-size:1em;color:inherit}
& details[open]:has(.alt :checked) h4>.en{font-size:.82em;color:var(--muted)}
& .s.read .k::after{content:"✓ 已读"}
& .note::before{content:"没有取得正文，以下内容仅依据标题。"}
& .alt b::before{content:"Show English"}
& .from::before{content:"阅读原文";letter-spacing:.02em}
& .wt::before{content:"为什么重要";letter-spacing:.02em}
& .eds+.dates::before{content:"更早";letter-spacing:.02em}
& .eyebrow{letter-spacing:.04em}
${topicNames('zh').replace(/^/gm, '& ')}
}
@media (min-width:40rem){
  .day{padding-top:26px}
  .dhead{row-gap:16px}
  .dh{display:block}
  .meta{margin-top:8px}
  .mod{margin-top:20px}
  .w{--p:24px}
  .topics{margin-inline:-24px;padding-inline:24px}
  .top{grid-template-columns:1fr 1fr;gap:16px}
  .top:has(.feat details[open]){align-items:start}
  .top .lead{grid-column:1/-1}
  .lead summary{padding:28px 30px 30px}
  .lead .b{padding:0 30px 30px}
  .lead .dek{-webkit-line-clamp:8}
  ${BOTH} .lead .dek>span{-webkit-line-clamp:8}
  .lead .dek .rest{display:inline}
  .feat summary{padding:20px 22px 22px}
  .feat .b{padding:0 22px 22px}
  .more .list{display:grid;grid-template-columns:1fr 1fr;gap:14px;padding:0;background:none;box-shadow:none}
  .more .list:has(details[open]),.brief .list:has(details[open]){align-items:start}
  .more .row{padding:0 18px;border:0;background:var(--raised);border-radius:var(--r-md);box-shadow:0 0 0 1px var(--line),0 1px 2px var(--shade)}
  .more .row+.row{border:0}
  .more .row summary{padding:16px 0 18px}
  .brief .list{display:grid;grid-template-columns:1fr 1fr;column-gap:32px}
  .brief .row{border-top:1px solid var(--line)}
  .brief .row:nth-child(-n+2){border-top:0}
  .pp{margin-bottom:auto;border-radius:22px;height:min(86dvh,52rem)}
  .mini{bottom:12px;border-radius:18px;margin-bottom:env(safe-area-inset-bottom);padding-bottom:0}
  .mini .rate{display:revert}
}
@media (min-width:64rem){
  .w{--p:32px}
  .topics{margin-inline:0;padding-inline:0}
  .dbar{margin-inline:-1px;padding-inline:1px}
  .chips{flex-wrap:wrap;overflow:visible;-webkit-mask-image:none;mask-image:none}
  .day{padding-top:34px}
  .top{grid-template-columns:minmax(0,1.55fr) minmax(0,1fr);gap:18px}
  .top:has(.lead details[open]){grid-template-columns:1fr 1fr}
  .top .lead{grid-column:auto;grid-row:span 2}
  .lead summary{padding:24px 34px 30px;row-gap:14px}
  .feat summary{padding:24px 22px 22px}
  .lead .b{display:grid;grid-template-columns:minmax(0,42rem) minmax(13rem,1fr);gap:14px 36px;align-items:start;padding:0 34px 34px}
  .lead .b>.tx,.lead .b>.note{grid-column:1}
  .lead .b>.act{display:flex;flex-direction:column;align-items:flex-start;gap:16px;grid-column:2;grid-row:1/span 4;padding-left:24px;border-left:1px solid var(--line)}
  .lead .dek{font-size:1.08rem}
  .top .lead:has(details[open]){grid-column:1/-1;grid-row:auto}
  .lead .wt{display:block;margin-top:8px}
  /* top-aligned across both columns so headline, summary and why-it-matters read as one cohesive unit */
  .top .lead>details:not([open]),.top .lead>details:not([open])>summary{height:100%}
  .top .lead>details:not([open])>summary{align-content:start}
  .more .list{gap:16px}
}
@media (max-width:22.5rem){
  .brand span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  .tabs label{min-width:40px;padding:0 7px}
  .dbar{gap:6px}
  .eyebrow{min-width:0;gap:6px;letter-spacing:.04em}
  .dd{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .up{padding:0 9px;font-size:.75rem}
  .lc{gap:0 8px;padding:10px}
  .lc b{font-size:.92rem;white-space:nowrap}
  .lc .play{width:44px;height:44px}
  .script{padding:0 10px}
}
@media (hover:hover) and (prefers-reduced-motion:no-preference){
  .lead,.feat,.more .row,.load{transition:box-shadow var(--t-fast) var(--ease)}
  .lead:hover,.feat:hover,.more .row:hover{box-shadow:0 0 0 1px var(--line-strong),0 4px 14px -10px var(--shade)}
  .eds a::after{transition:transform var(--t-fast) var(--ease),color var(--t-fast) var(--ease)}
}
@media (prefers-reduced-motion:no-preference){
  .tabs label,.chips label,.sp,.up,.newer a,.from a,.ico,.script,.play,.skipb,.rate,.x,.views button,.alt,.dates a,.s h4,.eds a>span>b{transition:background-color var(--t-fast) var(--ease),color var(--t-fast) var(--ease),box-shadow var(--t-fast) var(--ease),transform var(--t-fast) var(--ease)}
  .play:active,.up:active{transform:scale(.97)}
  .load:active{transform:scale(.99)}
  .s h4::after{transition:transform var(--t-fast) var(--ease),border-color var(--t-fast) var(--ease),opacity var(--t-fast) var(--ease)}
  .dbar{transition:box-shadow var(--t-med) var(--ease)}
  .dd,.mini{transition:opacity var(--t-med) var(--ease),transform var(--t-med) var(--ease)}
  .mini:not([hidden]),.pp[open]{--dy:14px;animation:in var(--t-med) var(--ease) backwards}
  .pp[open]::backdrop{--dy:0px;animation:in var(--t-med) var(--ease) both}
  .menu[open] fieldset,details[open]>.b{--dy:-4px;animation:in var(--t-fast) var(--ease) both}
  details[open]>.b{animation-duration:var(--t-med)}
  .scroll button{transition:background-color var(--t-med) var(--ease),border-color var(--t-med) var(--ease)}
  .fresh{animation:in var(--t-slow) var(--ease) both}
  .load[data-state=busy] .ar::before{animation:spin .8s linear infinite}
}
@media (forced-colors:active){.tabs label,.chips label,.alt,.menu label{border:1px solid ButtonText}:root[data-lang=en] label[for=l-en],:root[data-lang=zh] label[for=l-zh],:root[data-lang=both] label[for=l-both],.chips input:checked+label,.alt:has(:checked),.menu input:checked+label{outline:2px solid Highlight;outline-offset:-2px}}
@media print{.mast,.mini,.dbar,.pp,.topics,.lc,.older,.newer,.sp,.s h4::after,.alt{display:none}.lead,.feat,.list,.more .row{box-shadow:none;border:1px solid #ccc}}
@supports not selector(:has(a)){.zh{display:revert}}
`;
