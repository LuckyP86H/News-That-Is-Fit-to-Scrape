// The site's one stylesheet (design Section 6). Served as a content-hashed file
// under assets/: the CSP allows no inline style, and no webfont is loaded.
//
// Two switches work without JavaScript, through radios and :has(): the language
// tabs and the theme. With JavaScript, boot.js mirrors the remembered choice to
// <html data-lang> / <html data-theme> before first paint, and those win.

import { STORY_CATEGORIES } from '../summary.ts';
import { CATEGORY_LABELS } from './labels.ts';

/** One rule per topic: choosing a chip hides every story filed elsewhere. */
const TOPIC_FILTERS = STORY_CATEGORIES.map(
  (c) => `:root:has(#c-${c}:checked) .s:not([data-c=${c}]){display:none}`,
).join('\n');

/** The topic name on each story, in the chosen language. */
const topicNames = (language: 'en' | 'zh'): string =>
  STORY_CATEGORIES.map((c) => `[data-c=${c}] .k b::before{content:"${CATEGORY_LABELS[c][language]}"}`).join('\n');

/** Matches <html> when the reading theme is chosen, with or without JavaScript. */
const PAPER = ':is(:root[data-theme=paper],:root:where(:not([data-theme]):has(#th-paper:checked)))';

/** Matches <html> when both languages are asked for side by side. */
const BOTH = ':is(:root[data-lang=both],:root:where(:not([data-lang]):has(#l-both:checked)))';

/** Matches <html> when the Chinese tab is chosen, with or without JavaScript. */
const ZH = ':is(:root[data-lang=zh],:root:where(:not([data-lang]):has(#l-zh:checked)))';

export const SITE_CSS_SOURCE = `
:root{
  color-scheme:light dark;
  --bg:light-dark(#f4f6fb,#0d1224);
  --surface:light-dark(#fff,#171e36);
  --ink:light-dark(#131a2e,#eef1fa);
  --text:light-dark(#2f3852,#c6cde2);
  --muted:light-dark(#515b75,#a3adca);
  --line:light-dark(#d8ddea,#2a3356);
  --accent:light-dark(#8f4400,#ffb866);
  --on-accent:light-dark(#fff,#1b1204);
  --wash:light-dark(#fbebd9,#2a2237);
  --warn:light-dark(#854a00,#efb765);
  --deck:light-dark(#1b2444,#222b4d);
  --deck-ink:#f4f6fb;
  --deck-muted:#b9c2df;
  --glow:#ffb866;
  --cat:var(--muted);
  --serif:ui-serif,"New York",Charter,"Iowan Old Style",Georgia,serif;
  --serif-zh:"Songti SC","Noto Serif CJK SC","Noto Serif SC",SimSun,serif;
  --sans:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC","Noto Sans SC",sans-serif;
  -webkit-text-size-adjust:100%;
  text-size-adjust:100%;
}
:root:where(:has(#th-light:checked)),:root[data-theme=light]{color-scheme:light}
:root:where(:has(#th-dark:checked)),:root[data-theme=dark]{color-scheme:dark}
:root[data-theme=auto]{color-scheme:light dark}
/* the reading theme: warm paper, a light scheme, so topic colours take their light values */
${PAPER}{
  color-scheme:light;
  --bg:#f2e8d3;--surface:#faf3e3;--ink:#2b2116;--text:#3f3324;--muted:#66553d;--line:#d9c8a5;
  --accent:#7c3a12;--on-accent:#fff8ea;--wash:#e8d6b0;--warn:#7a4300;
  --deck:#3a2c1b;--deck-ink:#fff8ea;--deck-muted:#dcc9a6;
}
[data-c=models]{--cat:light-dark(#5a3db5,#bba9ff)}
[data-c=agents]{--cat:light-dark(#086a72,#6ed3db)}
[data-c=infrastructure]{--cat:light-dark(#8a4a06,#f0b46c)}
[data-c=products]{--cat:light-dark(#1a59a8,#8fc0ff)}
[data-c=research]{--cat:light-dark(#9c2670,#f59dcb)}
[data-c=policy]{--cat:light-dark(#ad231c,#ff9f96)}
[data-c=business]{--cat:light-dark(#49650d,#bcd87c)}
@media (prefers-contrast:more){
  :root{--muted:var(--ink);--text:var(--ink);--line:var(--ink);--deck-muted:var(--deck-ink)}
}
*,::before,::after{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:1.0625rem/1.55 var(--sans);overflow-wrap:break-word}
:lang(zh-Hans){font-family:var(--sans);text-autospace:normal}
h1,h2,h3,p,dl,dd,ul,fieldset{margin:0;padding:0}
fieldset{border:0;min-width:0}
ul{list-style:none}
h1,h2,.lead h3{text-wrap:balance}
h3{text-wrap:pretty}
a{color:var(--accent);text-underline-offset:.2em}
button,input{font:inherit;color:inherit}
button{cursor:pointer;background:none;border:0;padding:0}
summary{cursor:pointer;list-style:none}
summary::-webkit-details-marker{display:none}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px;border-radius:6px}
[hidden]{display:none!important}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
:root:not(.js) .js-only{display:none}
.js .lc audio{display:none}
.zh{display:none}

.w{width:100%;max-width:72rem;margin-inline:auto;padding-left:max(16px,env(safe-area-inset-left));padding-right:max(16px,env(safe-area-inset-right))}
.skip{position:absolute;left:16px;top:-5rem;z-index:30;background:var(--accent);color:var(--on-accent);padding:.7rem 1rem;border-radius:8px}
.skip:focus{top:calc(env(safe-area-inset-top) + 8px)}

/* masthead: brand, language tabs, display menu. It scrolls away. */
.mast{padding-top:env(safe-area-inset-top);border-bottom:1px solid var(--line)}
.mast>div{display:flex;flex-wrap:wrap;align-items:center;gap:0 8px;min-height:3.5rem}
.brand{display:flex;align-items:center;gap:8px;min-width:44px;min-height:44px;margin-right:auto;color:var(--ink);text-decoration:none;font-weight:800;letter-spacing:-.02em;white-space:nowrap}
.brand svg{width:30px;height:30px;fill:var(--accent);flex:none}
.brand svg g{fill:var(--ink)}
.brand span{font:700 1.3rem/1.2 var(--serif)}
.tabs{display:flex}
.tabs input,.menu input,.chips input,.alt input{position:absolute;opacity:0;width:1px;height:1px}
.tabs label{display:grid;place-items:center;min-height:3.5rem;min-width:2.75rem;padding:0 .45rem;font-size:.95rem;font-weight:600;color:var(--muted);border-bottom:3px solid transparent;border-top:3px solid transparent;cursor:pointer}
:root:not([data-lang]) .tabs input:checked+label,:root[data-lang=en] label[for=l-en],:root[data-lang=zh] label[for=l-zh],:root[data-lang=both] label[for=l-both]{color:var(--ink);border-bottom-color:var(--accent)}
input:focus-visible+label{outline:3px solid var(--accent);outline-offset:-3px;border-radius:8px}
.menu{position:relative}
.menu>summary{display:grid;place-items:center;width:44px;height:44px;border-radius:50%}
.menu>summary::before{content:"";width:18px;height:18px;border-radius:50%;border:2px solid;background:linear-gradient(90deg,currentColor 50%,transparent 0)}
.menu fieldset{position:absolute;right:0;top:48px;z-index:20;width:11rem;background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:6px;box-shadow:0 12px 32px #0003}
.menu label{display:flex;justify-content:space-between;align-items:center;min-height:44px;padding:0 12px;border-radius:8px;cursor:pointer}
.menu input:checked+label{background:var(--wash);font-weight:700}
.menu input:checked+label::after{content:"✓"}

/* edition heading */
.eh{display:flex;align-items:center;gap:4px;padding-block:2px 4px}
.eh h1{margin-right:auto;font-family:var(--serif);font-size:clamp(1.35rem,1rem + 1.8vw,2.5rem);line-height:1.15;letter-spacing:-.015em}
.eh h1 small{display:block;font:600 .8rem/1.4 var(--sans);color:var(--muted);letter-spacing:.01em;font-variant-numeric:tabular-nums}
.strip{display:flex;gap:8px;padding:6px 0 8px}
.strip a{display:grid;place-items:center;flex:1;max-width:9rem;min-height:44px;border:1px solid var(--line);border-radius:12px;font-size:.82rem;font-weight:600;color:var(--muted);text-decoration:none;font-variant-numeric:tabular-nums}
.strip a[aria-current]{background:var(--ink);border-color:var(--ink);color:var(--bg)}
.solo{max-width:48rem}

/* listen card */
.lc{position:relative;display:flex;flex-wrap:wrap;align-items:center;gap:0 12px;min-height:72px;padding:10px 12px;border-radius:16px;background:var(--deck);color:var(--deck-ink)}
.lc p{flex:1;min-width:0;line-height:1.35}
.lc b{display:block;font-size:1rem}
.lc p>span{display:block;font-size:.8rem;color:var(--deck-muted)}
.lc audio{width:100%;margin-top:8px}
.lc :focus-visible,.mini :focus-visible,.pp header :focus-visible,.ctl :focus-visible{outline-color:var(--glow)}
.play{display:grid;place-items:center;flex:none;width:48px;height:48px;border-radius:50%;background:var(--glow);color:#1b1204}
.play::before{content:"";margin-left:4px;border-block:9px solid transparent;border-left:15px solid}
.play.on::before{margin:0;width:14px;height:17px;border:0;border-inline:5px solid}
.script{min-height:44px;padding:0 12px;border:1px solid #ffffff40;border-radius:22px;font-size:.8rem;font-weight:600}

/* topic filter */
.chips{position:relative;display:flex;gap:6px;overflow-x:auto;padding:8px 2px 2px;scrollbar-width:none}
.chips input+label{display:flex;align-items:center;gap:6px;flex:none;min-height:44px;padding:0 14px;border:1px solid var(--line);border-radius:22px;font-size:.875rem;font-weight:600;white-space:nowrap;cursor:pointer}
.chips label[data-c]::before{content:"";width:8px;height:8px;border-radius:50%;background:var(--cat)}
.chips input:checked+label{background:var(--ink);border-color:var(--ink);color:var(--bg)}
${TOPIC_FILTERS}

/* stories */
.s{position:relative;border-bottom:1px solid var(--line);scroll-margin-top:12px}
.s summary{display:grid;grid-template-columns:minmax(0,1fr);align-content:start;gap:6px;padding:14px 0}
.s h3{display:flex;flex-direction:column;gap:4px;font-size:1.0625rem;font-weight:650;line-height:1.35}
.s summary:hover h3{color:var(--accent)}
.k{display:flex;align-items:center;gap:10px;min-width:0;font-size:.78rem;line-height:1.4;color:var(--muted)}
.k>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.k b{color:var(--cat);text-transform:uppercase;letter-spacing:.07em;font-size:.72rem}
.k i{flex:none;white-space:nowrap;font-style:normal;font-weight:700;color:var(--warn);border:1px dashed;border-radius:4px;padding:0 5px;font-size:.7rem}
.k:has(i){flex-wrap:wrap}
.k i::before{content:"Headline only"}
.note::before{content:"No article text was available, so this rests on the headline alone."}
.alt b::before{content:"中文对照"}
.v>summary::after{content:"Vocabulary (" attr(data-n) ")"}
.from::before{content:"Read at the source";display:block;font-size:.7rem;font-weight:700;letter-spacing:.09em;text-transform:uppercase}
.from a::after{content:" ↗";white-space:pre}
${topicNames('en')}
.k::after{content:"";flex:none;width:6px;height:6px;margin:-3px 2px 0 0;border:solid var(--muted);border-width:0 2px 2px 0;transform:rotate(45deg)}
details[open]>summary .k::after{transform:rotate(225deg);margin-top:3px}
.lead summary{padding:10px 0 12px;gap:6px}
.lead h3{font-family:var(--serif);font-size:clamp(1.35rem,.95rem + 1.9vw,2.35rem);line-height:1.16;letter-spacing:-.018em}
.feat h3{font-family:var(--serif);font-size:clamp(1.0625rem,.8rem + 1.2vw,1.4rem);line-height:1.26;letter-spacing:-.008em}
.lead h3 [lang=zh-Hans],.feat h3 [lang=zh-Hans]{line-height:1.4;letter-spacing:0}
.dek{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden;color:var(--text);font-size:.95rem;line-height:1.55}
.lead .dek{-webkit-line-clamp:2}
.feat .dek{display:none;-webkit-line-clamp:2}
.why::before{display:block;font-size:.7rem;font-weight:800;letter-spacing:.09em;text-transform:uppercase;color:var(--accent)}
.why:lang(en)::before{content:"Why it matters"}
.why:lang(zh-Hans)::before{content:"为什么重要"}
.feat summary{padding:8px 0 10px;gap:4px}
details[open]>summary .dek{display:none}
.row summary{grid-template-columns:2rem minmax(0,1fr);column-gap:8px}
.row .n{grid-row:span 2;font:600 1.15rem/1.3 var(--serif);color:var(--muted);font-variant-numeric:tabular-nums}
.row h3{grid-column:2;grid-row:1}
.row .k{grid-column:2}
.s.read h3{color:var(--muted);font-weight:500}
.row.read .n{font-size:0}
.row.read .n::before{content:"✓";font-size:1rem;color:var(--accent)}
.s:has(.alt :checked) h3>span{display:block}
.s:has(.alt :checked) h3>span+span{font-size:.82em;color:var(--muted)}

.b{display:flex;flex-direction:column;align-items:flex-start;gap:14px;padding:0 0 20px}
.b>.tx.en{order:1}
.b>.alt{order:2}
.b>.tx.zh{order:3}
.b>.v,.b>.from{order:4}
.row .b{padding-left:2.5rem}
.tx{align-self:stretch;max-width:40rem;color:var(--text);line-height:1.68}
.tx:lang(zh-Hans){line-height:1.85}
.why{margin-top:12px;padding:10px 14px 11px;background:var(--wash);border-left:3px solid var(--accent);border-radius:0 10px 10px 0;color:var(--ink);font-weight:500}
.why::before{display:block;margin-bottom:2px}
.lead .tx{font-size:1.05rem}
.s:has(.alt :checked) .tx{display:block}
.s:has(.alt :checked) .tx.zh{font-size:.97em}
.s:has(.alt :checked) .tx.zh .why{background:none;font-weight:400}
.note{font-size:.85rem;color:var(--warn)}
.alt{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;border:1px solid var(--line);border-radius:22px;background:var(--surface);font-size:.875rem;font-weight:600;cursor:pointer}
.alt b{font-weight:600}
.alt:has(:checked){background:var(--wash);border-color:var(--accent)}
.alt:has(:checked)::before{content:"✓";margin-right:6px}
.alt:has(:focus-visible){outline:3px solid var(--accent);outline-offset:2px}
.v{align-self:stretch;max-width:40rem}
.v>summary,.pod>summary{display:flex;align-items:center;gap:8px;min-height:44px;font-size:.875rem;font-weight:700;color:var(--accent)}
.v>summary::before,.pod>summary::before{content:"+";font-size:1.2rem;width:1ch}
.v[open]>summary::before,.pod[open]>summary::before{content:"−"}
.v dl{font-size:.92rem;line-height:1.5}
.v dt{display:flex;flex-wrap:wrap;justify-content:space-between;gap:0 16px;padding-top:9px;border-top:1px solid var(--line);font-weight:700}
.v dt i{font-style:normal;font-weight:500;color:var(--accent)}
.v dd{padding-bottom:9px;color:var(--muted)}
.from{font-size:.85rem;color:var(--muted)}
.from a{display:inline-flex;align-items:center;min-height:44px;min-width:44px;margin-right:12px;font-weight:600}
.from span{margin-right:12px}
.sp{position:absolute;display:grid;place-items:center;width:44px;height:44px;border-radius:50%;color:var(--accent)}
.sp::before{content:"";grid-area:1/1;width:28px;height:28px;background:var(--wash);border-radius:50%}
.sp::after{content:"";grid-area:1/1;position:relative;margin-left:3px;border-block:5px solid transparent;border-left:8px solid}
.row .sp{left:-10px;top:40px}
.js .row:is([data-en],[data-zh]) summary{min-height:94px}
.lead .sp,.feat .sp{right:-6px;top:4px}
.js .s:not(.row):is([data-en],[data-zh]) .k{padding-right:44px;min-height:30px}
.lead .sp{top:10px}

.bar{display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding:16px 0 6px;border-bottom:2px solid var(--ink)}
.bar h2{font-size:.8rem;letter-spacing:.1em;text-transform:uppercase}
.bar span{font-size:.8rem;color:var(--muted);font-variant-numeric:tabular-nums}
.warn,.empty{margin-top:20px;padding:12px 14px;border-radius:10px;background:var(--surface);border:1px solid var(--line);font-size:.9rem;color:var(--muted)}
.days{display:flex;flex-wrap:wrap;justify-content:space-between;gap:10px;margin-top:24px}
.days a,.cta{display:inline-flex;align-items:center;min-height:48px;padding:0 18px;border:1px solid var(--line);border-radius:24px;background:var(--surface);text-decoration:none;font-weight:600;font-size:.9rem}
.days a:last-child{margin-left:auto}
.cta{gap:.35em;margin-top:18px;background:var(--accent);border-color:var(--accent);color:var(--on-accent)}

/* front page */
.front a.hit{display:grid;gap:8px;padding:14px 0;color:var(--ink);text-decoration:none}
.front .row a.hit{grid-template-columns:2rem minmax(0,1fr);column-gap:8px}
.front .lead a.hit{padding:18px 0}
.front a.hit:hover h3{color:var(--accent)}
.front .k::after{display:none}
.past li{border-bottom:1px solid var(--line)}
.past a{display:grid;grid-template-columns:6.75rem minmax(0,1fr);gap:2px 12px;padding:14px 0;color:var(--ink);text-decoration:none}
.past time{grid-row:span 2;white-space:nowrap;font:600 1rem/1.35 var(--serif);font-variant-numeric:tabular-nums}
.past b{font-weight:600;font-size:1rem;line-height:1.4}
.past small{font-size:.78rem;color:var(--muted)}
.past a:hover b{color:var(--accent)}
.older{display:flex;flex-wrap:wrap;gap:8px;padding-top:12px}
.older a{display:inline-flex;align-items:center;min-height:44px;padding:0 12px;border:1px solid var(--line);border-radius:22px;font-size:.85rem;text-decoration:none;font-variant-numeric:tabular-nums}

footer{margin-top:40px;border-top:1px solid var(--line);padding-block:20px calc(32px + env(safe-area-inset-bottom));font-size:.875rem;color:var(--muted)}
footer>div>*{max-width:40rem;margin-bottom:8px}
.pod p{padding:0 0 8px 1.6rem}
.pod code{font-size:.85em;color:var(--ink);overflow-wrap:anywhere}
.listening body{padding-bottom:calc(88px + env(safe-area-inset-bottom))}

/* mini player and panel */
.mini{position:fixed;z-index:15;left:0;right:0;bottom:0;margin-inline:auto;max-width:44rem;padding:0 max(8px,env(safe-area-inset-right)) env(safe-area-inset-bottom) max(8px,env(safe-area-inset-left));background:var(--deck);color:var(--deck-ink);border-radius:16px 16px 0 0;box-shadow:0 -6px 24px #0005}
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
.mini .play{width:46px;height:46px}
.fail{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 12px;margin-top:6px;border-radius:10px;background:#4a1f14;color:#ffe3da;font-size:.85rem}
.fail button,.retry{flex:none;min-height:44px;padding:0 16px;border:1px solid;border-radius:22px;font-weight:700}

.pp{width:100%;max-width:44rem;height:min(92dvh,60rem);max-height:none;margin:auto auto 0;padding:0;border:0;border-radius:20px 20px 0 0;background:var(--surface);color:var(--ink);overflow:hidden}
.pp[open]{display:flex;flex-direction:column}
.pp::backdrop{background:#000a}
.pp header{background:var(--deck);color:var(--deck-ink);padding:12px 16px calc(10px)}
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
.views button[aria-pressed=true]{color:var(--ink);border-bottom-color:var(--accent)}
.scroll{position:relative;flex:1;overflow-y:auto;overscroll-behavior:contain;padding:6px 10px calc(20px + env(safe-area-inset-bottom))}
.scroll button{display:flex;gap:12px;width:100%;min-height:48px;padding:10px;border-radius:10px;text-align:left;line-height:1.55}
.scroll button[aria-current=true]{background:var(--wash);box-shadow:inset 3px 0 var(--accent)}
.scroll time{flex:none;width:3.2em;font-size:.8rem;line-height:1.9;color:var(--muted);font-variant-numeric:tabular-nums}
.scroll small{display:block;font-size:.72rem;font-weight:800;color:var(--accent)}
.scroll h3{padding:16px 10px 4px;font-size:.75rem;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.state{padding:28px 12px;text-align:center;color:var(--muted)}

/* the reading theme sets story text like a page: serif, larger, more air */
${PAPER}{
& .tx{font-family:var(--serif);font-size:1.15rem;line-height:1.75}
& .dek{font-family:var(--serif);font-size:1.05rem;line-height:1.65}
& .tx:lang(zh-Hans),& .dek:lang(zh-Hans){font-family:var(--serif-zh);line-height:1.9}
}

/* both languages: English first, Chinese under it, nothing to open per story */
${BOTH}{
& h3>span,& .tx{display:block}
& h3>.zh,& .dek>.zh{font-size:.82em;color:var(--muted)}
/* each language's teaser is cut to its own two lines: one shared cut would drop the Chinese */
& .dek{-webkit-line-clamp:none}
& .dek>span{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
& .tx.zh{font-size:.97em}
& .tx.zh .why{background:none;font-weight:400}
& .b>.alt{display:none}
}

/* the Chinese tab: its words first, English underneath on request */
${ZH}{
& .zh{display:revert}
& .en{display:none}
& .b>.tx.zh{order:1}
& .b>.tx.en{order:3}
& h3>.zh{order:-1}
& .s:has(.alt :checked) .tx.zh{font-size:1em}
& .s:has(.alt :checked) .tx.zh .why{background:var(--wash);font-weight:500}
& .s:has(.alt :checked) .tx.en{display:block;font-size:.97em}
& .s:has(.alt :checked) .tx.en .why{background:none;font-weight:400}
& .s:has(.alt :checked) h3>.zh{font-size:1em;color:inherit}
& .s:has(.alt :checked) h3>.en{font-size:.82em;color:var(--muted)}
& .k i::before{content:"仅标题"}
& .note::before{content:"没有取得正文，以下内容仅依据标题。"}
& .alt b::before{content:"Show English"}
& .v>summary::after{content:"生词（" attr(data-n) "）"}
& .from::before{content:"阅读原文"}
${topicNames('zh').replace(/^/gm, '& ')}
}
@media (min-width:40rem){
  .feat .dek{display:-webkit-box}
  .lead summary{padding:20px 0 18px;gap:12px}
  .lead .dek{-webkit-line-clamp:3;font-size:1.02rem}
  .top-stories{display:grid;grid-template-columns:1fr 1fr;column-gap:32px;align-items:start}
  .top-stories .lead{grid-column:1/-1}
  .pp{margin-bottom:auto;border-radius:20px;height:min(86dvh,52rem)}
  .mini{bottom:12px;border-radius:16px;margin-bottom:env(safe-area-inset-bottom);padding-bottom:0}
}
@media (min-width:62rem){
  .grid{display:grid;grid-template-columns:minmax(0,1fr) 21rem;grid-template-rows:auto 1fr;column-gap:56px}
  .grid>.eh{grid-area:1/1}
  .grid>aside{grid-area:1/2/3/3;align-self:start;position:sticky;top:16px;padding-top:18px}
  .grid>.col{grid-area:2/1}
  .chips{flex-wrap:wrap;overflow:visible}
}
@media (max-width:22rem){
  .eh h1{font-size:1.15rem}
  .brand span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  .script{padding:0 8px}
  .mini .skipb{min-width:44px}
  .mini .rate{display:none}
}
@media (prefers-reduced-motion:no-preference){
  .tabs label,.chips label,.sp,.days a,.strip a{transition:background-color .15s,color .15s,border-color .15s}
}
@media print{.mast,.mini,.chips,.lc{display:none}}
@supports not selector(:has(a)){.zh{display:revert}}
`;
