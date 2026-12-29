// The browser scripts, served as content-hashed files under assets/ (the CSP
// allows no inline script). Plain ES2020, no framework, no build step. Each is
// a progressive enhancement: the page is complete without any of them.
//
// Written as template-literal sources, so they must not contain a backtick,
// a backslash or "${".

/**
 * Blocking, in <head>: applies the language and theme before first paint.
 * Language: ?lang= for this visit, else the remembered tab, else the browser's.
 */
export const BOOT_JS_SOURCE = `
(function () {
  var root = document.documentElement;
  function stored(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  var asked = /[?&]lang=(en|zh|both)(&|$)/.exec(location.search);
  var lang = asked ? asked[1] : stored('lang');
  if (lang !== 'en' && lang !== 'zh' && lang !== 'both') {
    var preferred = (navigator.languages && navigator.languages[0]) || navigator.language || '';
    lang = /^zh/i.test(preferred) ? 'zh' : 'en';
  }
  var theme = stored('theme');
  if (theme !== 'light' && theme !== 'paper' && theme !== 'dark') theme = 'auto';
  root.setAttribute('data-lang', lang);
  root.setAttribute('data-theme', theme);
  root.className = 'js';
  if (theme !== 'auto') {
    var metas = document.querySelectorAll('meta[name=theme-color]');
    for (var i = 0; i < metas.length; i++) metas[i].content = theme === 'dark' ? '#0b101d' : theme === 'paper' ? '#f1e8d6' : '#f8f5ef';
  }
})();
`;

/** Every page: remembers the tab and theme, marks stories as read, loads earlier days, opens a linked story. */
export const APP_JS_SOURCE = `
(function () {
  var d = document, root = d.documentElement;
  function store(key, value) {
    try { localStorage.setItem(key, value); } catch (e) {}
  }
  function check(id) {
    var input = d.getElementById(id);
    if (input) input.checked = true;
  }
  check('l-' + root.getAttribute('data-lang'));
  check('th-' + root.getAttribute('data-theme'));

  // The tab icon sits on the shown theme's background. An installed home-screen
  // icon is fixed by the operating system and does not follow.
  var icon = d.querySelector('link[rel=icon]');
  var dark = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function tabIcon() {
    var theme = root.getAttribute('data-theme');
    if (theme !== 'light' && theme !== 'paper' && theme !== 'dark') {
      theme = dark && dark.matches ? 'dark' : 'light';
    }
    if (icon) icon.setAttribute('href', '/pub/static/tab-' + theme + '.png');
  }
  tabIcon();
  if (dark && dark.addEventListener) dark.addEventListener('change', tabIcon);

  d.addEventListener('change', function (e) {
    var input = e.target;
    if (input.name === 'lang') {
      var lang = input.id.slice(2);
      root.setAttribute('data-lang', lang);
      store('lang', lang);
      [].forEach.call(d.querySelectorAll('.alt input'), function (box) { box.checked = false; });
    }
    if (input.name === 'theme') {
      var theme = input.id.slice(3);
      root.setAttribute('data-theme', theme);
      store('theme', theme);
      tabIcon();
      var metas = d.querySelectorAll('meta[name=theme-color]');
      for (var i = 0; i < metas.length; i++) {
        var shown = theme !== 'auto' ? theme : /dark/.test(metas[i].media) ? 'dark' : 'light';
        metas[i].content = shown === 'dark' ? '#0b101d' : shown === 'paper' ? '#f1e8d6' : '#f8f5ef';
      }
    }
  });

  var menu = d.querySelector('.menu');
  d.addEventListener('click', function (e) {
    if (!menu || !menu.open) return;
    if (!menu.contains(e.target)) { menu.open = false; return; }
    if (e.target.closest('label')) {
      setTimeout(function () { menu.open = false; menu.querySelector('summary').focus(); }, 0);
    }
  });
  if (menu) menu.addEventListener('focusout', function (e) {
    if (!menu.contains(e.relatedTarget || menu)) menu.open = false;
  });
  d.addEventListener('keydown', function (e) {
    if (!menu || !menu.open) return;
    if (e.key === 'Enter' && e.target.name === 'theme') e.preventDefault();
    else if (e.key !== 'Escape') return;
    menu.open = false;
    menu.querySelector('summary').focus();
  });

  // Read marks, kept per day: a story counts as read once it has been opened
  // and closed again, or another one opened.
  function readKey(day) { return 'read:' + day.getAttribute('data-date'); }
  function readList(day) {
    var list = [];
    try { list = JSON.parse(localStorage.getItem(readKey(day))) || []; } catch (e) {}
    return Array.isArray(list) ? list : [];
  }
  function tally(day) {
    var box = day.querySelector('[data-read]');
    if (!box) return;
    var n = day.querySelectorAll('.s.read').length;
    var spans = box.querySelectorAll('span');
    box.classList.toggle('on', n > 0);
    if (spans.length < 2) return;
    spans[0].textContent = n + ' read';
    spans[1].textContent = '已读 ' + n;
  }
  function restore(day) {
    readList(day).forEach(function (id) {
      var story = d.getElementById(id);
      if (story && day.contains(story)) story.classList.add('read');
    });
    tally(day);
  }
  [].forEach.call(d.querySelectorAll('.day[data-date]'), restore);
  var last = null;
  function mark(story) {
    var day = story && story.closest('.day[data-date]');
    if (!day || story.classList.contains('read')) return;
    story.classList.add('read');
    var list = readList(day);
    list.push(story.id);
    store(readKey(day), JSON.stringify(list));
    tally(day);
  }
  // "toggle" does not bubble, so listen on the way down.
  d.addEventListener('toggle', function (e) {
    var story = e.target.parentNode;
    if (!story || !story.classList || !story.classList.contains('s')) return;
    if (!e.target.open) return mark(story);
    if (last && last !== story) mark(last);
    last = story;
  }, true);

  // The feed: "Load previous day" appends the day before, taken from that
  // day's own page. One request at a time, and a day already shown is never
  // added twice. A request that hangs fails after TIMEOUT, so the
  // control never stays busy. After two failures in a row the control is
  // followed as a plain link, so a lapsed sign-in goes through the login page;
  // a page that answers but is not a feed day (a sign-in page, or a day
  // exported before the feed existed) is opened as that day's own page.
  var feed = d.querySelector('.feed');
  var status = d.getElementById('feed-status');
  var busy = false;
  var fails = 0;
  var TIMEOUT = 15000;
  // Every request has a deadline (the player has the same helper): one that
  // never answers ends in the fail state instead of leaving the control busy.
  function inTime(p, ms, onLate) {
    var timer;
    var late = new Promise(function (ok, no) {
      timer = setTimeout(function () {
        if (onLate) onLate();
        no(new Error('timeout'));
      }, ms);
    });
    return Promise.race([p, late]).then(
      function (v) { clearTimeout(timer); return v; },
      function (err) { clearTimeout(timer); throw err; }
    );
  }
  function zh() { return root.getAttribute('data-lang') === 'zh'; }
  function visible(el) {
    if (!el) return '';
    var part = el.querySelector(zh() ? '.zh' : '.en');
    return (part || el).textContent;
  }
  function say(text) {
    if (status) status.textContent = text;
  }
  function loadDay(link) {
    var date = link.getAttribute('data-next');
    var nav = link.closest('.older');
    if (busy || !date || !nav) return;
    busy = true;
    var label = visible(link.querySelector('small'));
    link.setAttribute('data-state', 'busy');
    link.setAttribute('aria-disabled', 'true');
    nav.setAttribute('aria-busy', 'true');
    say((zh() ? '正在加载：' : 'Loading ') + label);
    var ac = window.AbortController ? new AbortController() : null;
    // The deadline covers the body too: headers can arrive and the page
    // itself stall, which would leave the control busy just the same.
    inTime(
      fetch('/editions/' + date + '/', {
        credentials: 'same-origin',
        headers: { Accept: 'text/html' },
        signal: ac ? ac.signal : undefined,
      }).then(function (res) {
        if (!res.ok) throw new Error('http ' + res.status);
        return res.text();
      }),
      TIMEOUT,
      function () { if (ac) ac.abort(); }
    )
      .then(function (html) {
        var page = new DOMParser().parseFromString(html, 'text/html');
        var day = page.querySelector('.day[data-date="' + date + '"]');
        if (!day) {
          say((zh() ? '正在打开：' : 'Opening ') + label);
          location.assign(link.href);
          return;
        }
        var after = page.querySelector('.older');
        var shown = d.getElementById(day.id);
        if (!shown) {
          shown = d.importNode(day, true);
          shown.classList.add('fresh');
          feed.insertBefore(shown, nav);
          restore(shown);
          d.dispatchEvent(new CustomEvent('cicada:day', { detail: shown }));
        }
        if (after) nav.replaceWith(d.importNode(after, true));
        else nav.remove();
        busy = false;
        fails = 0;
        var h2 = shown.querySelector('h2');
        if (h2) h2.focus({ preventScroll: true });
        say((zh() ? '已加载：' : 'Loaded ') + label);
      })
      .catch(function () {
        busy = false;
        fails++;
        link.setAttribute('data-state', 'fail');
        link.removeAttribute('aria-disabled');
        nav.removeAttribute('aria-busy');
        say((zh() ? '没能加载：' : 'Could not load ') + label);
      });
  }
  // Opening a day as its own page leaves this page busy; coming back can
  // restore it exactly as it was (bfcache), so the control must not stay busy.
  addEventListener('pageshow', function (e) {
    if (!e.persisted || !busy) return;
    busy = false;
    fails = 0;
    var link = d.querySelector('.load');
    if (link) {
      link.removeAttribute('data-state');
      link.removeAttribute('aria-disabled');
      var nav = link.closest('.older');
      if (nav) nav.removeAttribute('aria-busy');
    }
    say('');
  });
  d.addEventListener('click', function (e) {
    var link = e.target.closest ? e.target.closest('.load') : null;
    if (!link || !feed || !window.DOMParser || !window.fetch) return;
    // A new tab, or a third try after two failures, follows the link itself.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button > 0 || fails >= 2) return;
    e.preventDefault();
    loadDay(link);
  });

  // The day bar: once the reader is past a day's heading, the bar under the
  // masthead names that day. Its "back up" link scrolls to the newer day when
  // that day is already on the page.
  var below = null;
  var stack = 0;
  function watch(scope) {
    if (!below) return;
    scope.querySelectorAll('.day .dh').forEach(function (head) { below.observe(head); });
  }
  function observe() {
    if (!window.IntersectionObserver) return;
    var mast = d.querySelector('.mast');
    var bar = d.querySelector('.dbar');
    var next = (mast ? mast.offsetHeight : 57) + (bar ? bar.offsetHeight : 45);
    if (below && next === stack) return;
    stack = next;
    if (below) below.disconnect();
    below = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        var top = entry.rootBounds ? entry.rootBounds.top : 0;
        var past = !entry.isIntersecting && entry.boundingClientRect.top < top;
        entry.target.closest('.day').classList.toggle('past', past);
      });
    }, { rootMargin: '-' + stack + 'px 0px 0px 0px' });
    watch(d);
  }
  observe();
  addEventListener('resize', observe);
  d.addEventListener('cicada:day', function (e) { watch(e.detail); });
  d.addEventListener('click', function (e) {
    var up = e.target.closest ? e.target.closest('.up') : null;
    if (!up || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var newer = d.getElementById('d-' + up.getAttribute('data-up'));
    if (!newer) return;
    e.preventDefault();
    var still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    newer.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
    var h2 = newer.querySelector('h2');
    if (h2) h2.focus({ preventScroll: true });
  });

  function openHash() {
    var target = location.hash.length > 1 && d.getElementById(location.hash.slice(1));
    if (!target || !target.classList.contains('s')) return;
    var details = target.querySelector('details');
    if (details) details.open = true;
    target.scrollIntoView();
  }
  addEventListener('hashchange', openHash);
  openHash();
})();
`;
