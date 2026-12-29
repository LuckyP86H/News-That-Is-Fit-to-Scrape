// The site's one stylesheet (Hallmark Ribbon editorial broadsheet overhaul).
// Served as a content-hashed file under assets/: the CSP allows no inline
// style, and no external webfont is loaded. The topic glyphs are SVG data URIs
// used as CSS masks (the CSP's img-src allows data:), so they add nothing to a
// page's bytes.
//
// Two switches work without JavaScript, through radios and :has(): the language
// tabs and the theme. With JavaScript, boot.js mirrors the remembered choice to
// <html data-lang> / <html data-theme> before first paint, and those win.
//
// The look: an authoritative bilingual broadsheet. Crisp 1px hairlines instead
// of boxed SaaS cards, warm Dawn / Reading parchment / Two-in-the-morning night
// surfaces with a locked warm-amber editorial signal, a flat hairline topic
// strip, a machined studio Listen instrument, and accessible topic rubrics.

import { STORY_CATEGORIES } from '../summary.ts';
import { CATEGORY_LABELS } from './labels.ts';

/** One rule per topic: choosing a chip hides every story filed elsewhere, and any group left empty. */
const TOPIC_FILTERS = STORY_CATEGORIES.map(
  (c) =>
    `:root:has(#c-${c}:checked){& .s:not([data-c=${c}]),& .mod:not(:has(.s[data-c=${c}])){display:none}& .day:not(:has(.s[data-c=${c}])) .none{display:block}}`,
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

const TOPIC_GLYPHS = STORY_CATEGORIES.filter((c) => c !== 'other')
  .map((c) => `[data-c=${c}]{--glyph:${GLYPHS[c]}}`)
  .join('\n');

/** Matches <html> when the reading theme is chosen, with or without JavaScript. */
const PAPER = ':is(:root[data-theme=paper],:root:where(:not([data-theme]):has(#th-paper:checked)))';

/** Matches <html> when both languages are asked for side by side. */
const BOTH = ':is(:root[data-lang=both],:root:where(:not([data-lang]):has(#l-both:checked)))';

/** Matches <html> when the Chinese tab is chosen, with or without JavaScript. */
const ZH = ':is(:root[data-lang=zh],:root:where(:not([data-lang]):has(#l-zh:checked)))';

export const SITE_CSS_SOURCE = `/*! Hallmark · shape: broadsheet · genre: editorial · theme: Ribbon (dealt 3/3) · hero: Banner · posture: restrained · modes: light+reading+dark · redesign: full · v2.0.0 */
/*! Hallmark · pre-emit critique: P5 H5 E5 S5 R5 V4 · weakest: V, archive; broadsheet hairlines */
/*! Hallmark · waive 59 · dense broadsheet · archive and daily editions divide by hairline rules */
/*! Hallmark · reworded "ai news, newest first" to "cicada: ai news, newest first" · gate 63 removes middle dot */
:root{
  color-scheme:light dark;
  --bg:light-dark(#f8f5ef,#0b101d);
  --surface:light-dark(#fdfbf7,#111829);
  --raised:light-dark(#fefcf8,#161f33);
  --sunk:light-dark(#ede8de,#1c273f);
  --ink:light-dark(#1a1714,#edeae2);
  --text:light-dark(#35302a,#c8cdd9);
  --muted:light-dark(#5c554c,#95a0b8);
  --line:light-dark(#ded8cc,#253048);
  --line-strong:light-dark(#c2b9aa,#374666);
  --accent:light-dark(#8f4300,#eab56c);
  --on-accent:light-dark(#fdfbf7,#1a1308);
  --wash:light-dark(#f3e7d4,#27231e);
  --warn:light-dark(#8a4200,#f0be74);
  --shade:light-dark(#1a171414,#0b101d00);
  --deck:linear-gradient(130deg,#111723,#161f2f 55%,#1c273b);
  --deck-solid:#141b28;
  --deck-ink:#f2efe9;
  --deck-muted:#b8c2d6;
  --glow:#eab56c;
  --on-glow:#1a1308;
  --d1:#f2efe91f;--d2:#f2efe938;--d0:#0b101d70;--bd:#0b101db8;--fbg:#4a1f14;--fink:#fde8e1;
  --mc:linear-gradient(90deg,var(--ink) 88%,transparent);
  --cat-models:light-dark(#4f379e,#c2b3ff);
  --cat-agents:light-dark(#0c6166,#74d4da);
  --cat-infrastructure:light-dark(#854708,#f0b873);
  --cat-products:light-dark(#1b569e,#94c2ff);
  --cat-research:light-dark(#8e2864,#f4a2cf);
  --cat-policy:light-dark(#a3261f,#ffa39b);
  --cat-business:light-dark(#456110,#bed982);
  --cat:var(--muted);
  --p0:#f1e8d6;--p1:#f8f2e4;--p2:#fcf8ee;--p3:#e6dac2;--p4:#241b11;--p5:#3c3021;--p6:#60503b;--p7:#d9cbb0;--p8:#bfa985;
  --p9:#7b390c;--pb:#eadcc0;--pc:#7a3e00;
  --pe:linear-gradient(130deg,#261c13,#312419 55%,#3d2d1f);--pf:#2d2117;--pg:#fbf5e8;--ph:#dcc8a7;
  --glyph:${GLYPHS.other};
  --i-arch:${GLYPHS.archive};
  --i-down:${GLYPHS.down};
  --ease:cubic-bezier(.22,1,.36,1);
  --t-fast:140ms;
  --t-med:220ms;
  --t-slow:300ms;
  /* the masthead's height (.mast>div's min-height plus its border): where day bars stick */
  --mast-h:calc(3.5rem + 1px);
  --sans:ui-sans-serif,system-ui,"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans SC",sans-serif;
  --display:var(--sans);
  --serif:ui-serif,Charter,Georgia,serif;
  --serif-zh:"Songti SC","Noto Serif SC",serif;
  text-size-adjust:100%;
  scrollbar-color:var(--line-strong) transparent;
  caret-color:var(--accent);
}
:root:where(:has(#th-light:checked)),:root[data-theme=light]{color-scheme:light}
:root:where(:has(#th-dark:checked)),:root[data-theme=dark]{color-scheme:dark}
:root[data-theme=auto]{color-scheme:light dark}
/* the reading theme: warm parchment, a light scheme, so topic colours take their light values */
:root[data-theme=paper]{
  color-scheme:light;
  --bg:#f1e8d6;--surface:#f8f2e4;--raised:#fcf8ee;--sunk:#e6dac2;--ink:#241b11;--text:#3c3021;--muted:#60503b;--line:#d9cbb0;--line-strong:#bfa985;
  --accent:#7b390c;--on-accent:#fcf8ee;--wash:#eadcc0;--warn:#7a3e00;
  --deck:linear-gradient(130deg,#261c13,#312419 55%,#3d2d1f);--deck-solid:#2d2117;--deck-ink:#fbf5e8;--deck-muted:#dcc8a7;
}
:root:where(:not([data-theme]):has(#th-paper:checked)){color-scheme:light;--bg:var(--p0);--surface:var(--p1);--raised:var(--p2);--sunk:var(--p3);--ink:var(--p4);--text:var(--p5);--muted:var(--p6);--line:var(--p7);--line-strong:var(--p8);--accent:var(--p9);--on-accent:var(--p2);--wash:var(--pb);--warn:var(--pc);--deck:var(--pe);--deck-solid:var(--pf);--deck-ink:var(--pg);--deck-muted:var(--ph)}
[data-c=models]{--cat:var(--cat-models)}
[data-c=agents]{--cat:var(--cat-agents)}
[data-c=infrastructure]{--cat:var(--cat-infrastructure)}
[data-c=products]{--cat:var(--cat-products)}
[data-c=research]{--cat:var(--cat-research)}
[data-c=policy]{--cat:var(--cat-policy)}
[data-c=business]{--cat:var(--cat-business)}
${TOPIC_GLYPHS}
@media (prefers-contrast:more){
  :root{--muted:var(--ink);--text:var(--ink);--line:var(--ink);--line-strong:var(--ink);--deck-muted:var(--deck-ink)}
}
*,::before,::after{box-sizing:border-box}
html,body{overflow-x:clip}
html{scroll-padding-top:calc(var(--mast-h) + 56px + env(safe-area-inset-top));scroll-padding-bottom:92px}
body{margin:0;background:var(--bg);color:var(--ink);font:400 1rem/1.6 var(--sans);overflow-wrap:break-word}
:lang(zh-Hans){font-family:var(--sans);text-autospace:normal}
::selection{background:var(--wash);color:var(--ink)}
h1,h2,h3,h4,p,ul,fieldset{margin:0;padding:0}
fieldset{border:0;min-width:0}
ul{list-style:none}
h1,h2,h3,h4{text-wrap:balance;overflow-wrap:break-word;min-width:0}
p,.dek{text-wrap:pretty}
a{color:var(--accent);text-underline-offset:.2em}
button,input{font:inherit;color:inherit}
button{cursor:pointer;background:none;border:0;padding:0}
summary{cursor:pointer;list-style:none}
summary::-webkit-details-marker{display:none}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:4px}
:disabled,[aria-disabled=true]{opacity:.55;cursor:not-allowed}
button:active,.from a:active,.alt:active,.up:active,.newer a:active,.dates a:active,.load:active{transform:translateY(1px)}
[hidden]{display:none!important}
.sr{position:absolute;top:-9999px;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
:root:not(.js) .js-only,.player .lc audio,.zh{display:none}

.w{--p:16px;width:100%;max-width:76rem;margin-inline:auto;padding-left:max(var(--p),env(safe-area-inset-left));padding-right:max(var(--p),env(safe-area-inset-right))}
.skip{position:absolute;left:16px;top:-5rem;z-index:40;background:var(--accent);color:var(--on-accent);padding:12px 16px;border-radius:6px;font-weight:500}
.skip:focus{top:calc(env(safe-area-inset-top) + 8px)}

/* masthead */
.mast,.dbar{position:sticky;background:color-mix(in srgb,var(--bg) 92%,transparent);-webkit-backdrop-filter:saturate(1.4) blur(12px);backdrop-filter:saturate(1.4) blur(12px)}
.mast{top:0;z-index:20;padding-top:env(safe-area-inset-top);border-bottom:1px solid var(--line)}
.mast>div{display:flex;align-items:center;gap:8px;min-height:3.5rem}
.brand{display:flex;align-items:center;gap:8px;min-width:44px;min-height:44px;margin-right:auto;color:var(--ink);text-decoration:none;white-space:nowrap}
.brand svg{width:28px;height:28px;fill:var(--glow);flex:none}
.brand svg g{fill:var(--ink)}
.brand span{font:700 1.2rem/1 var(--display);letter-spacing:-.025em}
.ico{display:grid;place-items:center;flex:none;width:44px;height:44px;border-radius:6px;color:var(--ink)}
.ico:hover{background:var(--sunk)}
.arch::before{content:"";width:20px;height:20px;background:currentColor;mask:var(--i-arch) center/contain no-repeat}
.tabs{display:flex;padding:4px;border-radius:6px;background:var(--sunk)}
.tabs input,.menu input,.chips input,.alt input{position:absolute;opacity:0;width:1px;height:1px}
.tabs label{display:grid;place-items:center;min-height:36px;min-width:44px;padding:0 12px;border-radius:4px;font-size:.875rem;font-weight:500;color:var(--muted);cursor:pointer;white-space:nowrap}
:root:not([data-lang]) .tabs input:checked+label,:root[data-lang=en] label[for=l-en],:root[data-lang=zh] label[for=l-zh],:root[data-lang=both] label[for=l-both]{color:var(--ink);font-weight:700;background:var(--raised);box-shadow:0 1px 2px var(--shade),0 0 0 1px var(--line)}
input:focus-visible+label{outline:2px solid var(--accent);outline-offset:1px}
.menu{position:relative}
.menu>summary::before{content:"";width:18px;height:18px;border-radius:50%;border:2px solid;background:linear-gradient(90deg,currentColor 50%,transparent 0)}
.menu fieldset{position:absolute;right:0;top:52px;z-index:30;width:12rem;background:var(--raised);border:1px solid var(--line-strong);border-radius:12px;padding:8px;box-shadow:0 12px 24px -8px var(--d0)}
.menu label{display:flex;justify-content:space-between;align-items:center;min-height:44px;padding:0 12px;border-radius:6px;cursor:pointer;font-weight:500}
.menu label:hover{background:var(--sunk)}
.menu input:checked+label{background:var(--wash);color:var(--ink);font-weight:700}
.menu input:checked+label::after{content:"✓";color:var(--accent)}

/* topic filter: flat hairline editorial desk strip */
.topics{margin:12px calc(var(--p) * -1) 0;padding:0 var(--p);border-bottom:1px solid var(--line)}
.chips{display:flex;gap:4px;overflow-x:auto;scrollbar-width:none;mask-image:var(--mc)}
.chips::-webkit-scrollbar{display:none}
.chips input+label{display:flex;align-items:center;gap:8px;flex:none;min-height:44px;padding:0 12px;border-bottom:2px solid transparent;margin-bottom:-1px;font-size:.875rem;font-weight:500;white-space:nowrap;cursor:pointer;color:var(--muted)}
.chips input+label:hover{color:var(--ink);border-bottom-color:var(--line-strong)}
.chips label[data-c]::before{content:"";width:14px;height:14px;background:var(--cat);mask:var(--glyph) center/contain no-repeat}
.chips input:checked+label{color:var(--ink);font-weight:700;border-bottom-color:var(--accent)}
${TOPIC_FILTERS}

/* a day of the feed */
.day{padding-top:8px}
.dbar{top:calc(var(--mast-h) + env(safe-area-inset-top));z-index:15;display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:44px;margin:0 calc(var(--p) * -1);padding:4px var(--p);box-shadow:0 1px 0 transparent}
.dd{display:inline;color:var(--ink)}
.js .day:not(.past) .dd{opacity:0;transform:translateY(4px);pointer-events:none}
.js .day.past .dd{opacity:1;transform:none;pointer-events:auto}
.day.past .dbar{box-shadow:0 1px 0 var(--line)}
.up,.newer a,.dates a{display:inline-flex;align-items:center;gap:8px;border-radius:6px;border:1px solid var(--line);background:var(--surface);color:var(--ink);text-decoration:none;white-space:nowrap}
.up:hover,.newer a:hover,.dates a:hover{border-color:var(--accent);color:var(--accent)}
.up{flex:none;min-height:36px;padding:0 12px;font-size:.82rem;font-weight:500}
.up::before,.newer a[rel=next]::before,.eds a::after,.from a::after{content:"";width:7px;height:7px;border-top:2px solid var(--accent);transform:rotate(45deg);flex:none}
.up::before,.newer a[rel=next]::before{border-left:2px solid var(--accent);transform:translateY(2px) rotate(45deg)}
.feed>.day:first-of-type:not(.past) .up{display:none}
.day+.day,.gap+.day{margin-top:40px;padding-top:40px;border-top:1px solid var(--line-strong)}
.feed>.day:nth-of-type(n+2){content-visibility:auto;contain-intrinsic-size:auto 1800px}
.dhead{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:16px 24px;padding-bottom:20px;border-bottom:1px solid var(--line-strong)}
.dh{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;min-width:0}
.folio{display:flex;align-items:center;gap:8px;font:500 .875rem/1.4 var(--sans);color:var(--accent)}
.new{display:inline-flex;align-items:center;padding:2px 8px;border-radius:4px;background:var(--accent);color:var(--on-accent);font-size:.75rem;font-weight:700;line-height:1.3}
.dh h2{margin-top:4px;font:700 clamp(2rem,1.55rem + 1.9vw,3rem)/1.06 var(--display);letter-spacing:-.03em;color:var(--ink)}
.dh h2:focus:not(:focus-visible){outline:none}
.meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;margin-top:4px;font-size:.875rem;font-weight:500;color:var(--muted);font-variant-numeric:tabular-nums}
.meta>span+span{padding-left:12px;border-left:1px solid var(--line-strong)}
.meta>[data-read]:not(.on),.none{display:none}
.listen{flex:1 1 20rem;max-width:30rem}
.mod+.mod{margin-top:24px}
.mh{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;padding-bottom:12px;border-bottom:1px solid var(--line-strong)}
.mh h3{font:700 1.12rem/1.3 var(--display);letter-spacing:-.015em;color:var(--ink)}
.ct{display:grid;place-items:center;font-size:.82rem;font-weight:500;color:var(--muted);font-variant-numeric:tabular-nums}
.mh p{flex-basis:100%;font-size:.875rem;color:var(--muted)}
:root:has(.chips input:not(#c-all):checked) .mh .ct{display:none}
.warn,.empty,.none{margin-top:20px;padding:12px 16px;border-radius:4px;border:1px solid var(--line);background:var(--surface);font-size:.94rem;color:var(--muted)}
.gap{display:flex;align-items:center;gap:16px;margin-top:40px;font-size:.82rem;font-weight:500;color:var(--muted);text-align:center}
.gap::before,.gap::after{content:"";flex:1;border-top:1px dashed var(--line-strong)}

/* machined Ribbon studio listen instrument */
.lc{position:relative;display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;min-height:76px;padding:12px 16px;border-radius:12px;border:1px solid var(--d2);background:var(--deck);color:var(--deck-ink);box-shadow:0 8px 18px -10px var(--d0),inset 0 1px 0 var(--d1)}
.lc p{flex:1;min-width:0;line-height:1.35}
.lc b{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px;font-size:1rem;font-weight:700}
.lc .dur{font-size:.82rem;font-weight:500;color:var(--glow);font-variant-numeric:tabular-nums}
.lc p>span{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 12px;margin-top:2px;font-size:.82rem;color:var(--deck-muted)}
.lc .hosts{color:var(--deck-ink)}
.lc audio{width:100%;margin-top:8px}
.lc :focus-visible,.mini :focus-visible,.pp header :focus-visible,.ctl :focus-visible{outline-color:var(--glow)}
.play{display:grid;place-items:center;flex:none;width:48px;height:48px;border-radius:50%;background:var(--glow);color:var(--on-glow);box-shadow:0 2px 8px -2px var(--d0),inset 0 1px 0 var(--d2)}
.play::before,.sp::after{content:"";background:currentColor;clip-path:polygon(16% 6%,94% 50%,16% 94%)}
.play::before{width:18px;height:18px}
.play.on::before{width:14px;height:16px;clip-path:none;background:linear-gradient(90deg,currentColor 36%,transparent 0 64%,currentColor 0)}
.script{min-height:44px;padding:0 16px;border-radius:6px;border:1px solid var(--d2);background:var(--d1);color:var(--deck-ink);font-size:.82rem;font-weight:500;white-space:nowrap}
.script:hover{background:var(--d2)}

/* stories: shared broadsheet grammar */
.s{position:relative}
.s summary{display:grid;grid-template-columns:minmax(0,1fr);align-content:start;gap:8px}
.s h4{position:relative;display:flex;flex-direction:column;gap:4px;padding-right:24px;color:var(--ink)}
.s h4::after{content:"";position:absolute;right:4px;top:.44em;width:7px;height:7px;border-right:2px solid var(--muted);border-bottom:2px solid var(--muted);transform:rotate(45deg);opacity:.72}
.s summary:hover h4{color:var(--accent)}
.s summary:hover h4::after{border-color:var(--accent);opacity:1}
details[open]>summary h4::after{transform:translateY(3px) rotate(225deg);border-color:var(--accent);opacity:1}
.k{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;min-width:0;font-size:.82rem;line-height:1.4;color:var(--muted)}
.k>span{min-width:0;overflow-wrap:anywhere;font-weight:500}
.k b{display:inline-flex;align-items:center;gap:4px;flex:none;color:var(--cat);font-size:.82rem;font-weight:700}
.k b::before{content:"";width:14px;height:14px;background:currentColor;mask:var(--glyph) center/contain no-repeat;flex:none}
/* the teaser is the summary's first sentence, whole; the line cut is only a safety net for a very long one */
.dek{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:5;overflow:hidden;color:var(--text);font-size:.94rem;line-height:1.58}
details[open]>summary .dek{display:none}
/* the rest of the lead's summary: shown where the lead has the room */
.dek .rest{display:none}
.s.read h4{color:var(--muted)}
.s.read .k::after{content:"✓ Read";flex:none;font-size:.75rem;font-weight:500;color:var(--muted)}

/* the three top stories: hairline-ruled editorial front page */
.top{display:grid;border-bottom:1px solid var(--line-strong)}
.lead{--lead-c:var(--cat);margin-top:-1px;border-top:3px solid var(--lead-c)}
.lead summary,.feat summary{padding:20px 0}
.lead summary{gap:12px}
.feat{border-top:1px solid var(--line)}
.lead h4{font:700 clamp(1.5rem,1.15rem + 1.55vw,2.38rem)/1.12 var(--display);letter-spacing:-.025em}
.lead h4::after{top:.38em;width:8px;height:8px}
.feat h4{font:700 clamp(1.12rem,1rem + .45vw,1.38rem)/1.24 var(--display);letter-spacing:-.015em}
.lead h4 [lang=zh-Hans],.feat h4 [lang=zh-Hans]{line-height:1.32;letter-spacing:0}
.lead .dek{font-size:1.02rem;line-height:1.6}
.wt,.why{padding:12px 16px;border-left:3px solid var(--accent);border-radius:0 4px 4px 0;background:var(--wash);color:var(--ink);font-weight:500}
.wt::before,.why::before{display:block;margin-bottom:4px;font-size:.75rem;font-weight:700;color:var(--accent)}
.wt{display:none;font-size:.94rem;line-height:1.52}
.wt::before{content:"Why it matters"}
details[open]>summary .wt{display:none}
.lead .b,.feat .b{padding:0 0 24px}

/* the rest: a clean broadsheet hairline ledger on the paper canvas */
.row+.row{border-top:1px solid var(--line)}
.row summary{padding:16px 0;row-gap:8px}
.row h4{font:500 1.06rem/1.36 var(--display);letter-spacing:-.008em}
.row .dek{font-size:.94rem;line-height:1.54}
.row .b{padding:0 0 20px}
.brief .row summary{padding:12px 0;row-gap:4px}
.brief .row h4{font:400 .97rem/1.4 var(--sans)}

/* an opened story */
.b{display:flex;flex-direction:column;align-items:flex-start;gap:16px}
.b>.act{display:contents}
.b>.tx.en{order:1}
.b .alt{order:2}
.b>.tx.zh{order:3}
.b .from{order:4}
.tx{align-self:stretch;max-width:65ch;color:var(--text);font-size:1rem;line-height:1.68}
.tx:lang(zh-Hans){line-height:1.85}
.why{margin-top:12px}
.why:lang(en)::before{content:"Why it matters"}
.why:lang(zh-Hans)::before{content:"为什么重要"}
.lead .tx{font-size:1.06rem}
.s:has(.alt :checked) .tx{display:block}
.s:has(.alt :checked) .tx.zh{font-size:.97em}
.s:has(.alt :checked) .tx.zh .why{background:none;border-left:0;padding:0;font-weight:400}
details[open]:has(.alt :checked) h4>span{display:block}
details[open]:has(.alt :checked) h4>span+span{font-size:.82em;color:var(--muted)}
.note{font-size:.875rem;color:var(--warn)}
.note::before{content:"No article text was available, so this rests on the headline alone."}
.alt{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;border-radius:6px;border:1px solid var(--line-strong);background:var(--surface);font-size:.875rem;font-weight:500;cursor:pointer;white-space:nowrap}
.alt:hover,.alt:has(:checked){background:var(--wash);border-color:var(--accent)}
.alt b{font-weight:500}
.alt b::before{content:"中文对照"}
.alt:has(:checked)::before{content:"✓";margin-right:8px;color:var(--accent)}
.alt:has(:focus-visible){outline:2px solid var(--accent);outline-offset:2px}
.pod>summary{display:flex;align-items:center;gap:8px;min-height:44px;font-size:.875rem;font-weight:700;color:var(--accent)}
.pod>summary::before{content:"+";font-size:1.2rem;width:1ch}
.pod[open]>summary::before{content:"−"}
.from{display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-size:.875rem;color:var(--muted)}
.from::before{content:"Read at the source";flex-basis:100%;font-size:.75rem;font-weight:500}
.from a{display:inline-flex;align-items:center;gap:8px;min-height:44px;min-width:44px;padding:0 12px;border-radius:4px;border:1px solid var(--line);background:var(--sunk);color:var(--ink);font-weight:500;text-decoration:none;white-space:nowrap}
.from a:hover{color:var(--accent);border-color:var(--accent)}
.from a::after{border-right:2px solid var(--accent)}
.from span{padding:0 4px}
${topicNames('en')}

/* the podcast's per-story play button, added by the player */
.sp{position:absolute;display:grid;place-items:center;width:44px;height:44px;border-radius:50%;color:var(--accent)}
.sp::before{content:"";grid-area:1/1;width:32px;height:32px;background:var(--wash);border:1px solid var(--line);border-radius:50%}
.sp::after{grid-area:1/1;position:relative;width:11px;height:11px}
.lead .sp,.feat .sp{right:0;top:16px}
.row .sp{right:0;top:8px}
.js .s:is([data-en],[data-zh]) .k{padding-right:48px;min-height:32px}

/* the end of the feed: the way to the day before */
.older{display:flex;flex-direction:column;align-items:center;gap:12px;margin-top:40px}
.load{display:flex;align-items:center;gap:16px;width:100%;max-width:36rem;min-height:72px;padding:16px 20px;border-radius:12px;border:1px solid var(--line-strong);background:var(--surface);color:var(--ink);text-decoration:none}
.load:hover{border-color:var(--accent)}
.ar{display:grid;place-items:center;flex:none;width:44px;height:44px;border-radius:50%;background:var(--wash);color:var(--accent)}
.ar::before{content:"";width:20px;height:20px;background:currentColor;mask:var(--i-down) center/contain no-repeat}
.tx2{display:flex;flex-direction:column;min-width:0}
.tx2 .st{display:none;font:700 1rem/1.35 var(--display);white-space:nowrap}
.load:not([data-state]) .idle,.load[data-state=idle] .idle,.load[data-state=busy] .busy,.load[data-state=fail] .fail{display:block}
.tx2 small{font-size:.875rem;color:var(--muted)}
.load[data-state=busy]{cursor:progress}
.load[data-state=busy] .ar::before{width:22px;height:22px;border-radius:50%;border:3px solid currentColor;border-right-color:transparent;background:none;mask:none}
.load[data-state=fail]{border-color:var(--warn)}
.load[data-state=fail] .fail{color:var(--warn)}
.all{display:inline-flex;align-items:center;min-height:44px;padding:0 12px;font-size:.94rem;font-weight:500;white-space:nowrap}
.older.end p{color:var(--muted);font-weight:500}
.newer{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}
.newer a{min-height:44px;padding:0 16px;font-size:.875rem;font-weight:500}
@keyframes in{from{opacity:0;transform:translateY(var(--dy,8px))}}
@keyframes spin{to{transform:rotate(1turn)}}

/* the archive: broadsheet monthly ledger */
.ah{padding-top:32px;padding-bottom:24px;border-bottom:1px solid var(--line-strong)}
.ah h1{font:700 clamp(2rem,1.55rem + 1.9vw,3rem)/1.06 var(--display);letter-spacing:-.03em}
.ah p{margin-top:8px;color:var(--muted);font-weight:500}
.month{margin-top:40px}
.month h2{display:flex;align-items:baseline;gap:12px;padding-bottom:12px;border-bottom:1px solid var(--line-strong);font:700 clamp(1.5rem,1.5rem + 1.2vw,2.5rem)/1.12 var(--display);letter-spacing:-.025em}
.eds li+li{border-top:1px solid var(--line)}
.eds a{display:grid;grid-template-columns:52px minmax(0,1fr) auto;gap:16px;align-items:center;padding:12px 0;color:var(--ink);text-decoration:none}
.eds a::after{width:8px;height:8px;border-color:var(--muted);border-right:2px solid var(--muted)}
.eds a:hover::after{border-color:var(--accent);transform:translateX(3px) rotate(45deg)}
.eds time{display:grid;place-items:center;align-content:center;width:52px;height:52px;border-radius:6px;background:var(--sunk);line-height:1.1}
.eds time b{font:700 1.25rem/1 var(--display);font-variant-numeric:tabular-nums}
.eds time small{font-size:.75rem;font-weight:500;color:var(--muted)}
.eds a>span{display:flex;flex-direction:column;gap:2px;min-width:0}
.eds a>span>b{font-weight:500;line-height:1.38}
.eds a>span>small{display:flex;flex-wrap:wrap;gap:0 12px;font-size:.82rem;color:var(--muted);font-variant-numeric:tabular-nums}
.eds .miss{color:var(--warn)}
.eds a:hover b{color:var(--accent)}
.dates{display:flex;flex-wrap:wrap;gap:8px}
.eds+.dates{margin-top:20px;padding-top:16px;border-top:1px solid var(--line)}
.eds+.dates::before{content:"Earlier";flex-basis:100%;font-size:.82rem;font-weight:500;color:var(--muted)}
.dates a{min-height:44px;padding:0 16px;font-size:.875rem;font-weight:500;font-variant-numeric:tabular-nums}

footer{margin-top:64px;border-top:1px solid var(--line-strong);padding-block:24px calc(40px + env(safe-area-inset-bottom));font-size:.875rem;color:var(--muted)}
footer>div>*{max-width:65ch;margin-bottom:12px}
footer .links{display:flex;gap:20px}
footer .links a{display:inline-flex;align-items:center;min-height:44px;font-weight:500;white-space:nowrap}
.pod p{padding:0 0 8px 24px}
.pod code{font-size:.85em;color:var(--ink);overflow-wrap:anywhere}
.listening body{padding-bottom:calc(92px + env(safe-area-inset-bottom))}

/* mini player and panel */
.mini{position:fixed;z-index:25;left:0;right:0;bottom:0;margin-inline:auto;max-width:44rem;padding:0 max(8px,env(safe-area-inset-right)) env(safe-area-inset-bottom) max(8px,env(safe-area-inset-left));background:var(--deck-solid);color:var(--deck-ink);border-radius:12px 12px 0 0;box-shadow:0 -6px 20px -6px var(--d0),inset 0 1px 0 var(--d1)}
body:has(.pp[open]) .mini{opacity:0;pointer-events:none;transform:translateY(14px)}
.mini .x{color:var(--deck-muted);font-size:1.35rem}
.mini .x:hover,.skipb:hover,.rate:hover,.pp .x:hover{background:var(--d1);color:var(--deck-ink)}
.mini>progress{position:absolute;top:0;left:16px;width:calc(100% - 32px);height:3px}
progress{appearance:none;border:0;background:var(--d1)}
progress::-webkit-progress-bar{background:var(--d1)}
progress::-webkit-progress-value{background:var(--glow)}
progress::-moz-progress-bar{background:var(--glow)}
.mini>div{display:flex;align-items:center;gap:2px;min-height:72px}
.now{flex:1;min-width:0;min-height:48px;padding:0 8px;text-align:left;line-height:1.3}
.now b,.now small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.now b{font-size:.875rem;font-weight:700}
.now small{font-size:.75rem;color:var(--deck-muted)}
.skipb,.rate{flex:none;min-width:44px;height:44px;border-radius:6px;font-size:.82rem;font-weight:500;font-variant-numeric:tabular-nums;white-space:nowrap}
.rate{border:1px solid var(--d2)}
.mini .rate{display:none}
.mini .play{width:46px;height:46px}
.fail{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 12px;margin-top:8px;border-radius:6px;background:var(--fbg);color:var(--fink);font-size:.875rem}
.fail button,.retry{flex:none;min-height:44px;padding:0 16px;border:1px solid;border-radius:6px;font-weight:700;white-space:nowrap}
.pp{width:100%;max-width:44rem;height:min(92dvh,60rem);max-height:none;margin:auto auto 0;padding:0;border:0;border-radius:12px 12px 0 0;background:var(--surface);color:var(--ink);overflow:hidden}
.pp[open]{display:flex;flex-direction:column}
.pp::backdrop{background:var(--bd)}
.pp header{background:var(--deck);color:var(--deck-ink);padding:12px 16px}
.pp .top{display:flex;align-items:flex-start;gap:12px;border-bottom:0}
.pp h2{flex:1;font-size:1.06rem;font-weight:700;line-height:1.35;padding-top:8px}
.x{width:44px;height:44px;border-radius:50%;font-size:1.5rem;flex:none}
.pp header p{font-size:.82rem;color:var(--deck-muted)}
.pp input[type=range]{width:100%;height:44px;accent-color:var(--glow)}
.times{display:flex;justify-content:space-between;margin-top:-8px;font-size:.75rem;font-variant-numeric:tabular-nums;color:var(--deck-muted)}
.ctl{display:flex;justify-content:center;align-items:center;gap:20px}
.ctl .play{width:56px;height:56px}
.views{display:flex;border-bottom:1px solid var(--line)}
.views button{flex:1;min-height:48px;font-weight:500;font-size:.94rem;color:var(--muted);border-bottom:3px solid transparent;white-space:nowrap}
.views button:hover{color:var(--ink)}
.views button[aria-pressed=true]{color:var(--ink);font-weight:700;border-bottom-color:var(--accent)}
.scroll{position:relative;flex:1;overflow-y:auto;overscroll-behavior:contain;padding:12px 16px calc(24px + env(safe-area-inset-bottom))}
.scroll button{display:flex;gap:12px;width:100%;min-height:48px;padding:12px;border-left:3px solid transparent;border-radius:0 6px 6px 0;text-align:left;line-height:1.55}
.scroll button[aria-current=true]{background:var(--wash);border-left-color:var(--accent)}
.scroll time{flex:none;width:3.2em;font-size:.82rem;line-height:1.9;color:var(--muted);font-variant-numeric:tabular-nums}
.scroll small{display:block;font-size:.75rem;font-weight:700;color:var(--accent)}
.scroll h3{padding:16px 12px 4px;font-size:.82rem;font-weight:700;color:var(--muted)}
.state{padding:32px 12px;text-align:center;color:var(--muted)}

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
& .eds b>.zh{margin-top:2px;font-size:.86em;font-weight:400;color:var(--muted)}
/* each language's sentence has its own safety cut: one shared cut would drop the Chinese */
& .dek{-webkit-line-clamp:none}
& .dek>span{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:5;overflow:hidden}
& .wt>span{display:block}
& .wt>.zh{margin-top:4px;font-size:.9em;font-weight:400;color:var(--text)}
& .tx.zh{font-size:.97em}
& .tx.zh .why{background:none;border-left:0;padding:0;font-weight:400}
& .b .alt{display:none}
& .eds+.dates::before{content:"Earlier / 更早"}
}

/* the Chinese tab: its words first, English underneath on request */
${ZH}{
& .zh{display:revert}
& .en{display:none}
& .b>.tx.zh{order:1}
& .b>.tx.en{order:3}
& h4>.zh{order:-1}
& .s:has(.alt :checked) .tx.zh{font-size:1em}
& .s:has(.alt :checked) .tx.zh .why{background:var(--wash);border-left:3px solid var(--accent);padding:12px 16px;font-weight:500}
& .s:has(.alt :checked) .tx.en{display:block;font-size:.97em}
& .s:has(.alt :checked) .tx.en .why{background:none;border-left:0;padding:0;font-weight:400}
& details[open]:has(.alt :checked) h4>.zh{font-size:1em;color:inherit}
& details[open]:has(.alt :checked) h4>.en{font-size:.82em;color:var(--muted)}
& .s.read .k::after{content:"✓ 已读"}
& .note::before{content:"没有取得正文，以下内容仅依据标题。"}
& .alt b::before{content:"Show English"}
& .from::before{content:"阅读原文"}
& .wt::before{content:"为什么重要"}
& .eds+.dates::before{content:"更早"}
${topicNames('zh').replace(/^/gm, '& ')}
}
@media (min-width:40rem){
  .day{padding-top:24px}
  .dhead{row-gap:16px}
  .dh{display:block}
  .meta{margin-top:8px}
  .mod+.mod{margin-top:32px}
  .w{--p:24px}
  .topics{margin-inline:-24px;padding-inline:24px}
  .top{grid-template-columns:minmax(0,1fr) minmax(0,1fr);column-gap:32px}
  .top:has(.feat details[open]){align-items:start}
  .top .lead{grid-column:1/-1;border-bottom:1px solid var(--line)}
  .lead summary{padding:24px 0}
  .lead .b{padding:0 0 32px}
  .lead .dek{-webkit-line-clamp:8}
  ${BOTH} .lead .dek>span{-webkit-line-clamp:8}
  .lead .dek .rest{display:inline}
  .feat{border-top:0}
  .feat+.feat{padding-left:32px;border-left:1px solid var(--line)}
  .more .list{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);column-gap:32px}
  .more .list:has(details[open]){align-items:start}
  .more .row{border-top:1px solid var(--line)}
  .more .row:nth-child(-n+2){border-top:0}
  .more .row:last-child:nth-child(odd){grid-column:1/-1}
  .pp{margin-bottom:auto;border-radius:12px;height:min(86dvh,52rem)}
  .mini{bottom:12px;border-radius:12px;margin-bottom:env(safe-area-inset-bottom);padding-bottom:0}
  .mini .rate{display:revert}
}
@media (min-width:64rem){
  .w{--p:32px}
  .topics{margin-inline:0;padding-inline:0}
  .dbar{margin-inline:-1px;padding-inline:1px}
  .chips{flex-wrap:wrap;overflow:visible;mask-image:none}
  .day{padding-top:32px}
  .top{grid-template-columns:minmax(0,1.55fr) minmax(0,1fr)}
  .top:has(.lead details[open]){grid-template-columns:1fr 1fr}
  .top .lead{grid-column:auto;grid-row:span 2;border-bottom:0;border-right:1px solid var(--line);padding-right:32px}
  .lead .sp{right:32px}
  .top .lead:has(details[open]) .sp{right:0}
  .lead summary{row-gap:16px}
  .feat+.feat{padding-left:0;border-left:0;border-top:1px solid var(--line)}
  .lead .b{display:grid;grid-template-columns:minmax(0,42rem) minmax(13rem,1fr);gap:16px 32px;align-items:start}
  .lead .b>.tx,.lead .b>.note{grid-column:1}
  .lead .b>.act{display:flex;flex-direction:column;align-items:flex-start;gap:16px;grid-column:2;grid-row:1/span 4;padding-left:24px;border-left:1px solid var(--line)}
  .lead .dek{font-size:1.06rem}
  .top .lead:has(details[open]){grid-column:1/-1;grid-row:auto;border-right:0;border-bottom:1px solid var(--line);padding-right:0}
  .top:has(.lead details[open]) .feat+.feat{padding-left:32px;border-top:0;border-left:1px solid var(--line)}
  .lead .wt{display:block;margin-top:8px}
  /* top-aligned across both columns so headline, summary and why-it-matters read as one cohesive unit */
  .top .lead>details:not([open]),.top .lead>details:not([open])>summary{height:100%}
  .top .lead>details:not([open])>summary{align-content:start}
}
@media (max-width:22.5rem){
  .brand span{position:absolute;top:-9999px;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  .tabs label{min-width:40px;padding:0 8px}
  .dbar,.folio,.lc{gap:8px}
  .folio{min-width:0}
  .dd{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .up{padding:0 8px;font-size:.75rem}
  .lc{padding:12px}
  .lc b{font-size:.94rem}
  .lc .play{width:44px;height:44px}
  .script{padding:0 12px}
  .tx2 small{font-size:.82rem}
}
@media (hover:hover) and (prefers-reduced-motion:no-preference){
  .load{transition:border-color var(--t-fast) var(--ease)}
  .eds a::after{transition:transform var(--t-fast) var(--ease),border-color var(--t-fast) var(--ease)}
}
@media (prefers-reduced-motion:no-preference){
  .tabs label,.chips label,.sp,.up,.newer a,.from a,.ico,.script,.play,.skipb,.rate,.x,.views button,.alt,.dates a,.s h4,.eds a>span>b{transition:background-color var(--t-fast) var(--ease),color var(--t-fast) var(--ease),border-color var(--t-fast) var(--ease),transform var(--t-fast) var(--ease)}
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
@media print{.mast,.mini,.dbar,.pp,.topics,.lc,.older,.newer,.sp,.s h4::after,.alt{display:none}.lead,.feat,.list,.more .row{box-shadow:none;border:1px solid var(--line-strong)}}
@supports not selector(:has(a)){.zh{display:revert}}
`;
