// The web player (design Section 6.3): one native <audio> per Listen card, a
// sticky mini-player, a panel with chapters and the read-along transcript,
// lock-screen controls and a remembered position. Cards of days the feed
// appends later are adopted when they arrive. Same source rules as
// scripts.ts: no backtick, no backslash and no "${" inside.

export const PLAYER_JS_SOURCE = `
(function () {
  var root = document.documentElement;
  var mini = document.getElementById('mini');
  var panel = document.getElementById('panel');
  if (!mini || !panel || !panel.showModal) {
    // No panel support: leave the browser's own audio controls in place.
    root.classList.remove('js');
    return;
  }
  var SKIP = 15;
  var RATES = [1, 1.25, 1.5];
  var current = null;
  var view = 'transcript';
  var scrolledAt = 0;
  var list = panel.querySelector('[data-ui=list]');
  root.classList.add('player');

  function all(selector, scope) {
    return [].slice.call((scope || document).querySelectorAll(selector));
  }
  function ui(name) { return all('[data-ui=' + name + ']'); }
  function setText(name, value) {
    ui(name).forEach(function (el) { if (el.textContent !== value) el.textContent = value; });
  }
  function stored(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function store(key, value) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch (e) {}
  }
  function clock(seconds) {
    var s = Math.max(0, Math.floor(seconds || 0));
    return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2);
  }
  function make(tag, text, attributes) {
    var el = document.createElement(tag);
    if (text) el.textContent = text;
    for (var name in attributes) el.setAttribute(name, attributes[name]);
    return el;
  }

  // One entry per Listen card, keyed by its transcript's address: a feed can
  // hold several days, each with its own episodes.
  var episodes = {};
  function adopt(scope) {
    all('.lc[data-pod]', scope).forEach(function (card) {
      var key = card.getAttribute('data-json');
      if (episodes[key]) return;
      var episode = {
        language: card.getAttribute('data-pod'),
        card: card,
        audio: card.querySelector('audio'),
        meta: null,
        metaState: 'idle',
        pending: null,
        started: false,
        waiting: false,
        failed: false,
        reason: '',
        saved: 0,
        chapter: -2,
        line: -2
      };
      episodes[key] = episode;
      wire(episode);
    });
    // A small play button on every story an episode of its own day talks about.
    all('.s[data-en],.s[data-zh]', scope).forEach(function (story) {
      if (story.querySelector('.sp')) return;
      var day = story.closest('.day') || document;
      ['en', 'zh'].forEach(function (language) {
        var at = story.getAttribute('data-' + language);
        var card = day.querySelector('.lc[data-pod=' + language + ']');
        if (at === null || !card) return;
        var wrap = make('span', '', { class: language });
        var label = language === 'zh' ? '从播客中播放这条' : 'Play this story in the podcast';
        wrap.appendChild(make('button', '', {
          type: 'button', class: 'sp', 'data-story': card.getAttribute('data-json'), 'data-t': at, 'aria-label': label, lang: language === 'zh' ? 'zh-Hans' : 'en'
        }));
        story.appendChild(wrap);
      });
    });
  }

  function position(episode) {
    return episode.pending !== null ? episode.pending : episode.audio.currentTime;
  }
  function length(episode) {
    var d = episode.audio.duration;
    if (isFinite(d) && d > 0) return d;
    return Number(episode.card.getAttribute('data-duration')) || 0;
  }
  function positionKey(episode) { return 'pos:' + episode.audio.getAttribute('src'); }
  function remember(episode) {
    if (!episode.started || episode.pending !== null || episode.audio.ended) return;
    episode.saved = episode.audio.currentTime;
    store(positionKey(episode), String(Math.round(episode.saved)));
  }

  function wire(episode) {
    var audio = episode.audio;
    function on(name, handler) {
      audio.addEventListener(name, function () {
        handler();
        if (episode === current) update();
      });
    }
    on('loadedmetadata', function () {
      if (episode.pending !== null) {
        if (episode.pending < audio.duration - 1) audio.currentTime = episode.pending;
        episode.pending = null;
      }
    });
    on('play', function () { episode.started = true; });
    on('pause', function () { episode.waiting = false; remember(episode); });
    on('waiting', function () { episode.waiting = true; });
    on('playing', function () { episode.waiting = false; episode.failed = false; });
    on('canplay', function () { episode.waiting = false; });
    on('seeked', function () { remember(episode); });
    on('ratechange', function () {});
    on('durationchange', function () {});
    on('timeupdate', function () {
      if (Math.abs(audio.currentTime - episode.saved) >= 5) remember(episode);
    });
    on('ended', function () { store(positionKey(episode), null); });
    on('error', function () { episode.failed = true; episode.waiting = false; diagnose(episode); });
  }

  function activate(episode) {
    if (current === episode) return;
    if (current) current.audio.pause();
    current = episode;
    mini.hidden = false;
    root.classList.add('listening');
    if (!episode.started && episode.pending === null) {
      var saved = Number(stored(positionKey(episode)));
      if (saved > 3 && saved < length(episode) - 5) episode.pending = saved;
    }
    var rate = Number(stored('rate'));
    if (RATES.indexOf(rate) >= 0) episode.audio.defaultPlaybackRate = episode.audio.playbackRate = rate;
    episode.chapter = episode.line = -2;
    load(episode);
    render();
    session();
    update();
  }

  function seek(seconds) {
    if (!current) return;
    var to = Math.max(0, Math.min(seconds, length(current) || seconds));
    if (current.audio.readyState > 0) current.audio.currentTime = to;
    else current.pending = to;
    scrolledAt = 0;
    update();
  }

  function play(episode, at) {
    activate(episode);
    if (episode.failed) {
      var back = at === undefined ? position(episode) : at;
      episode.failed = false;
      episode.pending = back;
      episode.audio.load();
    } else if (at !== undefined) {
      seek(at);
    }
    episode.waiting = episode.audio.readyState < 3;
    var promise = episode.audio.play();
    if (promise) {
      promise.catch(function (error) {
        episode.waiting = false;
        if (error && error.name === 'NotSupportedError') {
          episode.failed = true;
          diagnose(episode);
        }
        if (episode === current) update();
      });
    }
    update();
  }

  function toggle(episode) {
    if (!episode.audio.paused && !episode.failed) episode.audio.pause();
    else play(episode);
  }

  // Every request has a deadline: one that never answers must end in the
  // error state (with its Retry), not leave "Loading" up for good.
  var META_TIMEOUT_MS = 15000;
  var PROBE_TIMEOUT_MS = 8000;
  function inTime(promise, ms) {
    var timer;
    var late = new Promise(function (resolve, reject) {
      timer = setTimeout(function () { reject(new Error('timeout')); }, ms);
    });
    return Promise.race([promise, late]).then(
      function (value) { clearTimeout(timer); return value; },
      function (error) { clearTimeout(timer); throw error; }
    );
  }

  // Why the audio failed. A media error never says what the server answered,
  // so ask it; Cloudflare Access answers a lapsed sign-in with a redirect.
  function diagnose(episode) {
    var code = episode.audio.error ? episode.audio.error.code : 0;
    episode.reason = '';
    inTime(fetch(episode.audio.src, { method: 'HEAD', redirect: 'manual', cache: 'no-store' }), PROBE_TIMEOUT_MS)
      .then(function (r) {
        if (r.type === 'opaqueredirect' || r.status === 403) return 'signin';
        return r.status === 200 ? 'media ' + code : 'http ' + r.status;
      }, function () { return 'offline'; })
      .then(function (reason) {
        if (!episode.failed) return;
        episode.reason = reason;
        if (episode === current) update();
      });
  }
  // Shown after "The audio did not load."; # stands for the status or error code.
  var WHY = {
    signin: [' Sign-in expired: Retry reloads the page.', '登录已过期，重试将重新载入页面。'],
    offline: [' The site is unreachable.', '无法连接网站。'],
    http: [' Server answered #.', '服务器返回 #。'],
    media: [' Browser error #.', '浏览器错误 #。']
  };

  function load(episode) {
    if (episode.metaState === 'loading' || episode.metaState === 'ready') return;
    episode.metaState = 'loading';
    inTime(
      fetch(episode.card.getAttribute('data-json')).then(function (response) {
        if (!response.ok) throw new Error(response.status);
        return response.json();
      }),
      META_TIMEOUT_MS
    )
      .then(function (meta) {
        if (!meta || !Array.isArray(meta.chapters) || !Array.isArray(meta.transcript)) throw new Error('shape');
        episode.meta = meta;
        episode.metaState = 'ready';
      })
      .catch(function () { episode.metaState = 'error'; })
      .then(function () {
        if (episode !== current) return;
        episode.chapter = episode.line = -2;
        render();
        update();
      });
  }

  function render() {
    list.textContent = '';
    list.lang = current.language === 'zh' ? 'zh-Hans' : 'en';
    if (current.metaState !== 'ready') {
      var template = panel.querySelector('[data-ui=' + (current.metaState === 'error' ? 'error' : 'loading') + ']');
      list.appendChild(template.content.cloneNode(true));
      return;
    }
    var chapters = current.meta.chapters;
    if (view === 'chapters') {
      chapters.forEach(function (chapter, i) {
        var button = make('button', '', { type: 'button', 'data-t': chapter.startSeconds, 'data-chapter': i });
        button.appendChild(make('time', clock(chapter.startSeconds)));
        button.appendChild(make('span', chapter.title));
        list.appendChild(button);
      });
      return;
    }
    var next = 0;
    current.meta.transcript.forEach(function (line, i) {
      while (next < chapters.length && chapters[next].startSeconds <= line.startSeconds + 0.05) {
        list.appendChild(make('h3', chapters[next++].title));
      }
      var button = make('button', '', { type: 'button', 'data-t': line.startSeconds, 'data-line': i });
      var words = make('span');
      words.appendChild(make('small', line.speaker));
      words.appendChild(document.createTextNode(line.text));
      button.appendChild(words);
      list.appendChild(button);
    });
  }

  function indexAt(items, time) {
    var found = -1;
    for (var i = 0; i < items.length; i++) if (items[i].startSeconds <= time + 0.25) found = i;
    return found;
  }

  function mark(kind, index, follow) {
    all('[data-' + kind + ']', list).forEach(function (el) {
      if (Number(el.getAttribute('data-' + kind)) === index) {
        el.setAttribute('aria-current', 'true');
        if (follow && panel.open && Date.now() - scrolledAt > 5000) {
          var calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
          list.scrollTo({
            top: el.offsetTop - list.clientHeight / 3,
            behavior: calm ? 'auto' : 'smooth'
          });
        }
      } else el.removeAttribute('aria-current');
    });
  }

  function update() {
    var episode = current;
    if (!episode) return;
    var zh = episode.language === 'zh';
    var time = position(episode);
    var total = length(episode);
    var playing = !episode.audio.paused && !episode.failed;
    var meta = episode.meta;
    var chapter = meta ? indexAt(meta.chapters, time) : -1;
    var title = episode.card.getAttribute('data-title');
    var status = clock(time) + ' / ' + clock(total);
    if (episode.waiting && playing) status = zh ? '加载中…' : 'Loading…';
    setText('chapter', chapter >= 0 ? meta.chapters[chapter].title : title);
    setText('sub', status);
    setText('title', title);
    setText('time', clock(time));
    setText('length', clock(total));
    setText('rate', episode.audio.playbackRate + '×');
    mini.lang = panel.querySelector('h2').lang = zh ? 'zh-Hans' : 'en';
    ui('chapter')[0].lang = ui('sub')[0].lang = mini.lang;
    ui('progress').forEach(function (el) { el.value = total ? time / total : 0; });
    ui('seek').forEach(function (el) {
      el.max = Math.round(total) || 1;
      el.value = Math.round(time);
      el.setAttribute('aria-valuetext', clock(time) + ' / ' + clock(total));
    });
    all('[data-act=toggle]').forEach(function (button) {
      var card = button.closest('.lc');
      var on = playing && (!card || card === episode.card);
      button.classList.toggle('on', on);
      button.setAttribute('aria-pressed', String(on));
    });
    all('.fail').forEach(function (el) { el.hidden = !episode.failed; });
    var reason = episode.failed ? episode.reason : '';
    ui('why').forEach(function (el) {
      if (el.reason === reason) return;
      el.reason = reason;
      el.textContent = '';
      var part = reason.split(' ');
      var text = WHY[part[0]];
      if (!text) return;
      el.appendChild(make('span', text[0].replace('#', part[1]), { class: 'en' }));
      el.appendChild(make('span', text[1].replace('#', part[1]), { class: 'zh', lang: 'zh-Hans' }));
    });
    if (chapter !== episode.chapter) {
      episode.chapter = chapter;
      if (view === 'chapters') mark('chapter', chapter, true);
      session();
    }
    var line = meta ? indexAt(meta.transcript, time) : -1;
    if (line !== episode.line) {
      episode.line = line;
      if (view === 'transcript') mark('line', line, true);
    }
    if ('mediaSession' in navigator) {
      navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
      try {
        if (total && time <= total) {
          navigator.mediaSession.setPositionState({ duration: total, position: time, playbackRate: episode.audio.playbackRate });
        }
      } catch (e) {}
    }
  }

  function session() {
    if (!current || !('mediaSession' in navigator) || !window.MediaMetadata) return;
    var meta = current.meta;
    var title = current.card.getAttribute('data-title');
    var chapter = meta && current.chapter >= 0 ? meta.chapters[current.chapter].title : title;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: chapter,
      artist: current.card.getAttribute('data-hosts'),
      album: title,
      artwork: [{ src: '/pub/static/icon-512.png', sizes: '512x512', type: 'image/png' }]
    });
  }

  function chapterStep(direction) {
    if (!current || !current.meta) return;
    var chapters = current.meta.chapters;
    var time = position(current);
    var i = indexAt(chapters, time);
    // "Previous" first returns to the start of the chapter being heard.
    if (direction < 0 && i >= 0 && time - chapters[i].startSeconds > 3) direction = 0;
    var to = chapters[Math.max(0, Math.min(chapters.length - 1, i + direction))];
    if (to) seek(to.startSeconds);
  }

  if ('mediaSession' in navigator) {
    var actions = {
      play: function () { if (current) play(current); },
      pause: function () { if (current) current.audio.pause(); },
      seekbackward: function (d) { if (current) seek(position(current) - (d.seekOffset || SKIP)); },
      seekforward: function (d) { if (current) seek(position(current) + (d.seekOffset || SKIP)); },
      seekto: function (d) { seek(d.seekTime); },
      previoustrack: function () { chapterStep(-1); },
      nexttrack: function () { chapterStep(1); }
    };
    Object.keys(actions).forEach(function (name) {
      try { navigator.mediaSession.setActionHandler(name, actions[name]); } catch (e) {}
    });
  }

  function open() {
    if (!panel.open) panel.showModal();
    scrolledAt = 0;
    mark(view === 'chapters' ? 'chapter' : 'line', view === 'chapters' ? current.chapter : current.line, true);
  }

  document.addEventListener('click', function (event) {
    if (event.target === panel) return panel.close(); // the backdrop
    var target = event.target.closest('[data-act],[data-view],[data-t]');
    if (!target) return;
    var act = target.getAttribute('data-act');
    var card = target.closest('.lc');
    var episode = card ? episodes[card.getAttribute('data-json')] : current;
    if (target.hasAttribute('data-story')) {
      return play(episodes[target.getAttribute('data-story')], Number(target.getAttribute('data-t')));
    }
    if (!episode) return;
    if (target.hasAttribute('data-t')) return play(episode, Number(target.getAttribute('data-t')));
    if (target.hasAttribute('data-view')) {
      view = target.getAttribute('data-view');
      all('[data-view]').forEach(function (b) { b.setAttribute('aria-pressed', String(b === target)); });
      render();
      current.chapter = current.line = -2;
      scrolledAt = 0;
      list.scrollTop = 0;
      return update();
    }
    if (act === 'toggle') toggle(episode);
    if (act === 'open') { activate(episode); open(); }
    if (act === 'close') panel.close();
    if (act === 'dismiss') {
      var refocus = mini.contains(document.activeElement);
      if (panel.open) panel.close();
      episode.audio.pause();
      remember(episode);
      current = null;
      mini.hidden = true;
      root.classList.remove('listening');
      all('[data-act=toggle]').forEach(function (button) {
        button.classList.remove('on');
        button.setAttribute('aria-pressed', 'false');
      });
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'none';
        navigator.mediaSession.metadata = null;
        try { navigator.mediaSession.setPositionState(); } catch (e) {}
      }
      if (refocus) {
        var back = episode.card.querySelector('[data-act=toggle]');
        if (back) back.focus();
      }
      return;
    }
    if (act === 'back') seek(position(episode) - SKIP);
    if (act === 'forward') seek(position(episode) + SKIP);
    // A lapsed sign-in needs the page itself to go through Access again.
    if (act === 'retry') return episode.reason === 'signin' ? location.reload() : play(episode);
    if (act === 'reload') { load(episode); render(); }
    if (act === 'rate') {
      var rate = RATES[(RATES.indexOf(episode.audio.playbackRate) + 1) % RATES.length];
      episode.audio.defaultPlaybackRate = episode.audio.playbackRate = rate;
      store('rate', String(rate));
      update();
    }
  });
  ui('seek').forEach(function (el) {
    el.addEventListener('input', function () { seek(Number(el.value)); });
  });
  ['wheel', 'touchmove'].forEach(function (name) {
    list.addEventListener(name, function () { scrolledAt = Date.now(); }, { passive: true });
  });
  addEventListener('pagehide', function () { if (current) remember(current); });

  adopt(document);
  // A day appended to the feed brings its own Listen cards and stories.
  document.addEventListener('cicada:day', function (event) { adopt(event.detail); });
})();
`;
