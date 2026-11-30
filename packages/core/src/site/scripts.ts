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
    for (var i = 0; i < metas.length; i++) metas[i].content = theme === 'dark' ? '#0d1224' : theme === 'paper' ? '#f2e8d3' : '#f4f6fb';
  }
})();
`;

/** Every page: remembers the tab and theme, marks stories as read, opens a linked story. */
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
    }
    if (input.name === 'theme') {
      var theme = input.id.slice(3);
      root.setAttribute('data-theme', theme);
      store('theme', theme);
      tabIcon();
      var metas = document.querySelectorAll('meta[name=theme-color]');
      for (var i = 0; i < metas.length; i++) {
        var shown = theme !== 'auto' ? theme : /dark/.test(metas[i].media) ? 'dark' : 'light';
        metas[i].content = shown === 'dark' ? '#0d1224' : shown === 'paper' ? '#f2e8d3' : '#f4f6fb';
      }
    }
  });

  var menu = document.querySelector('.menu');
  document.addEventListener('click', function (event) {
    if (menu && menu.open && !menu.contains(event.target)) menu.open = false;
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && menu && menu.open) {
      menu.open = false;
      menu.querySelector('summary').focus();
    }
  });

  var date = document.body.getAttribute('data-date');
  if (date) {
    var key = 'read:' + date;
    var read = [];
    try { read = JSON.parse(localStorage.getItem(key)) || []; } catch (e) {}
    if (!Array.isArray(read)) read = [];
    var count = function () {
      var n = document.querySelectorAll('.s.read').length;
      var spans = document.querySelectorAll('[data-read] span');
      if (spans.length < 2) return;
      spans[0].textContent = n ? ' · ' + n + ' read' : '';
      spans[1].textContent = n ? ' · 已读 ' + n : '';
    };
    read.forEach(function (id) {
      var story = document.getElementById(id);
      if (story) story.classList.add('read');
    });
    count();
    // "toggle" does not bubble, so listen on the way down. A story counts as
    // read once it has been opened and closed again, or another one opened.
    var last = null;
    var mark = function (story) {
      if (!story || story.classList.contains('read')) return;
      story.classList.add('read');
      read.push(story.id);
      store(key, JSON.stringify(read));
      count();
    };
    document.addEventListener('toggle', function (event) {
      var story = event.target.parentNode;
      if (!story || !story.classList || !story.classList.contains('s')) return;
      if (!event.target.open) return mark(story);
      if (last && last !== story) mark(last);
      last = story;
    }, true);
  }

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
