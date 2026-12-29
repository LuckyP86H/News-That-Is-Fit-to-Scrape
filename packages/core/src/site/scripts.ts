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
  var root = document.documentElement;
  function store(key, value) {
    try { localStorage.setItem(key, value); } catch (e) {}
  }
  function check(id) {
    var input = document.getElementById(id);
    if (input) input.checked = true;
  }
  check('l-' + root.getAttribute('data-lang'));
  check('th-' + root.getAttribute('data-theme'));

  // The tab icon sits on the shown theme's background. An installed home-screen
  // icon is fixed by the operating system and does not follow.
  var icon = document.querySelector('link[rel=icon]');
  var prefersDark = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function tabIcon() {
    var theme = root.getAttribute('data-theme');
    if (theme !== 'light' && theme !== 'paper' && theme !== 'dark') {
      theme = prefersDark && prefersDark.matches ? 'dark' : 'light';
    }
    if (icon) icon.setAttribute('href', '/pub/static/tab-' + theme + '.png');
  }
  tabIcon();
  if (prefersDark && prefersDark.addEventListener) prefersDark.addEventListener('change', tabIcon);

  document.addEventListener('change', function (event) {
    var input = event.target;
    if (input.name === 'lang') {
      var lang = input.id.slice(2);
      root.setAttribute('data-lang', lang);
      store('lang', lang);
      [].forEach.call(document.querySelectorAll('.alt input'), function (box) { box.checked = false; });
    }
    if (input.name === 'theme') {
      var theme = input.id.slice(3);
      root.setAttribute('data-theme', theme);
      store('theme', theme);
      tabIcon();
      var metas = document.querySelectorAll('meta[name=theme-color]');
      for (var i = 0; i < metas.length; i++) {
        var shown = theme !== 'auto' ? theme : /dark/.test(metas[i].media) ? 'dark' : 'light';
        metas[i].content = shown === 'dark' ? '#0b101d' : shown === 'paper' ? '#f1e8d6' : '#f8f5ef';
      }
    }
  });

  var menu = document.querySelector('.menu');
  document.addEventListener('click', function (event) {
    if (!menu || !menu.open) return;
    if (!menu.contains(event.target)) { menu.open = false; return; }
    if (event.target.closest('label')) {
      setTimeout(function () { menu.open = false; menu.querySelector('summary').focus(); }, 0);
    }
  });
  if (menu) menu.addEventListener('focusout', function (event) {
    if (!menu.contains(event.relatedTarget || menu)) menu.open = false;
  });
  document.addEventListener('keydown', function (event) {
    if (!menu || !menu.open) return;
    if (event.key === 'Enter' && event.target.name === 'theme') event.preventDefault();
    else if (event.key !== 'Escape') return;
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
  function countRead(day) {
    var box = day.querySelector('[data-read]');
    if (!box) return;
    var n = day.querySelectorAll('.s.read').length;
    var spans = box.querySelectorAll('span');
    box.classList.toggle('on', n > 0);
    if (spans.length < 2) return;
    spans[0].textContent = n + ' read';
    spans[1].textContent = '已读 ' + n;
  }
  function restoreRead(day) {
    readList(day).forEach(function (id) {
      var story = document.getElementById(id);
      if (story && day.contains(story)) story.classList.add('read');
    });
    countRead(day);
  }
  [].forEach.call(document.querySelectorAll('.day[data-date]'), restoreRead);
  var last = null;
  function mark(story) {
    var day = story && story.closest('.day[data-date]');
    if (!day || story.classList.contains('read')) return;
    story.classList.add('read');
    var list = readList(day);
    list.push(story.id);
    store(readKey(day), JSON.stringify(list));
    countRead(day);
  }
  // "toggle" does not bubble, so listen on the way down.
  document.addEventListener('toggle', function (event) {
    var story = event.target.parentNode;
    if (!story || !story.classList || !story.classList.contains('s')) return;
    if (!event.target.open) return mark(story);
    if (last && last !== story) mark(last);
    last = story;
  }, true);

  // The feed: "Load previous day" appends the day before, taken from that
  // day's own page. One request at a time, and a day already shown is never
  // added twice. A request that hangs fails after LOAD_TIMEOUT_MS, so the
  // control never stays busy. After two failures in a row the control is
  // followed as a plain link, so a lapsed sign-in goes through the login page;
  // a page that answers but is not a feed day (a sign-in page, or a day
  // exported before the feed existed) is opened as that day's own page.
  var feed = document.querySelector('.feed');
  var status = document.getElementById('feed-status');
  var busy = false;
  var failures = 0;
  var LOAD_TIMEOUT_MS = 15000;
  // Every request has a deadline (the player has the same helper): one that
  // never answers ends in the fail state instead of leaving the control busy.
  function inTime(promise, ms, onLate) {
    var timer;
    var late = new Promise(function (resolve, reject) {
      timer = setTimeout(function () {
        if (onLate) onLate();
        reject(new Error('timeout'));
      }, ms);
    });
    return Promise.race([promise, late]).then(
      function (value) { clearTimeout(timer); return value; },
      function (error) { clearTimeout(timer); throw error; }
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
    var controller = window.AbortController ? new AbortController() : null;
    // The deadline covers the body too: headers can arrive and the page
    // itself stall, which would leave the control busy just the same.
    inTime(
      fetch('/editions/' + date + '/', {
        credentials: 'same-origin',
        headers: { Accept: 'text/html' },
        signal: controller ? controller.signal : undefined,
      }).then(function (response) {
        if (!response.ok) throw new Error('http ' + response.status);
        return response.text();
      }),
      LOAD_TIMEOUT_MS,
      function () { if (controller) controller.abort(); }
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
        var shownDay = document.getElementById(day.id);
        if (!shownDay) {
          shownDay = document.importNode(day, true);
          shownDay.classList.add('fresh');
          feed.insertBefore(shownDay, nav);
          restoreRead(shownDay);
          document.dispatchEvent(new CustomEvent('cicada:day', { detail: shownDay }));
        }
        if (after) nav.replaceWith(document.importNode(after, true));
        else nav.remove();
        busy = false;
        failures = 0;
        var heading = shownDay.querySelector('h2');
        if (heading) heading.focus({ preventScroll: true });
        say((zh() ? '已加载：' : 'Loaded ') + label);
      })
      .catch(function () {
        busy = false;
        failures++;
        link.setAttribute('data-state', 'fail');
        link.removeAttribute('aria-disabled');
        nav.removeAttribute('aria-busy');
        say((zh() ? '没能加载：' : 'Could not load ') + label);
      });
  }
  // Opening a day as its own page leaves this page busy; coming back can
  // restore it exactly as it was (bfcache), so the control must not stay busy.
  addEventListener('pageshow', function (event) {
    if (!event.persisted || !busy) return;
    busy = false;
    failures = 0;
    var link = document.querySelector('.load');
    if (link) {
      link.removeAttribute('data-state');
      link.removeAttribute('aria-disabled');
      var nav = link.closest('.older');
      if (nav) nav.removeAttribute('aria-busy');
    }
    say('');
  });
  document.addEventListener('click', function (event) {
    var link = event.target.closest ? event.target.closest('.load') : null;
    if (!link || !feed || !window.DOMParser || !window.fetch) return;
    // A new tab, or a third try after two failures, follows the link itself.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button > 0 || failures >= 2) return;
    event.preventDefault();
    loadDay(link);
  });

  // The day bar: once the reader is past a day's heading, the bar under the
  // masthead names that day. Its "back up" link scrolls to the newer day when
  // that day is already on the page.
  var below = null;
  var stack = 0;
  function watchDays(scope) {
    if (!below) return;
    scope.querySelectorAll('.day .dh').forEach(function (head) { below.observe(head); });
  }
  function observeDays() {
    if (!window.IntersectionObserver) return;
    var mast = document.querySelector('.mast');
    var bar = document.querySelector('.dbar');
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
    watchDays(document);
  }
  observeDays();
  addEventListener('resize', observeDays);
  document.addEventListener('cicada:day', function (event) { watchDays(event.detail); });
  document.addEventListener('click', function (event) {
    var up = event.target.closest ? event.target.closest('.up') : null;
    if (!up || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    var newer = document.getElementById('d-' + up.getAttribute('data-up'));
    if (!newer) return;
    event.preventDefault();
    var still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    newer.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
    var heading = newer.querySelector('h2');
    if (heading) heading.focus({ preventScroll: true });
  });

  function openLinked() {
    var target = location.hash.length > 1 && document.getElementById(location.hash.slice(1));
    if (!target || !target.classList.contains('s')) return;
    var details = target.querySelector('details');
    if (details) details.open = true;
    target.scrollIntoView();
  }
  addEventListener('hashchange', openLinked);
  openLinked();
})();
`;
