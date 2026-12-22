// The web player run against a rendered page in a small fake browser: what it
// does on clicks and media events, beyond parsing. All data is invented.
import { renderPublishedEditionHtml, SITE_ASSETS } from '@newsroom/core';
import { parseHTML } from 'linkedom';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { fixtureEpisode, fixtureStories } from '../../../packages/core/test/site-fixture.ts';

const DATE = '2026-11-27';
const stories = fixtureStories(5);
const episodes = { en: fixtureEpisode(DATE, 'en', stories), zh: fixtureEpisode(DATE, 'zh', stories) };
const page = renderPublishedEditionHtml({ date: DATE, stories, missingSources: [], episodes });

interface FakeAudio {
  paused: boolean;
  ended: boolean;
  currentTime: number;
  duration: number;
  readyState: number;
  playbackRate: number;
  defaultPlaybackRate: number;
  play(): Promise<void>;
  pause(): void;
  load(): void;
  dispatchEvent(event: unknown): boolean;
}

type Fetch = (url: string) => Promise<{ ok: boolean; json: () => Promise<unknown> }>;
const episodeFile: Fetch = async () => ({ ok: true, json: async () => episodes.en });

function boot({ dialog = true, saved = {} as Record<string, string>, fetch = episodeFile } = {}) {
  const { document, window } = parseHTML(page);
  const store = new Map(Object.entries(saved));
  document.documentElement.classList.add('js');
  const emit = (target: { dispatchEvent(e: unknown): boolean }, name: string) =>
    target.dispatchEvent(new window.Event(name, { bubbles: true }));
  const audios = [...document.querySelectorAll('audio')].map((element) => {
    const audio = element as unknown as FakeAudio;
    Object.assign(audio, {
      paused: true,
      ended: false,
      currentTime: 0,
      duration: Number.NaN,
      readyState: 4,
      playbackRate: 1,
      defaultPlaybackRate: 1,
      play() {
        audio.paused = false;
        emit(audio, 'play');
        return Promise.resolve();
      },
      pause() {
        audio.paused = true;
        emit(audio, 'pause');
      },
      load() {},
    });
    return audio;
  });
  const panel = document.getElementById('panel') as unknown as {
    open: boolean;
    showModal?: () => void;
    close: () => void;
  };
  panel.open = false;
  if (dialog) {
    panel.showModal = () => {
      panel.open = true;
    };
  }
  panel.close = () => {
    panel.open = false;
  };
  // linkedom has no scrolling.
  Object.assign(document.querySelector('[data-ui=list]') as object, { scrollTo() {} });
  const run = new Function(
    'document',
    'window',
    'navigator',
    'localStorage',
    'fetch',
    'addEventListener',
    'matchMedia',
    String(SITE_ASSETS.player.body),
  );
  Object.assign(window, {
    MediaMetadata: class {
      info: unknown;
      constructor(info: unknown) {
        this.info = info;
      }
    },
  });
  const positionStates: unknown[] = [];
  const mediaSession = {
    playbackState: 'none',
    metadata: null as unknown,
    setActionHandler() {},
    setPositionState(state?: unknown) {
      positionStates.push(state);
    },
  };
  const focused: string[] = [];
  (window.HTMLElement.prototype as unknown as { focus: () => void }).focus = function (this: HTMLElement) {
    focused.push(this.getAttribute('data-act') ?? this.id);
    Object.defineProperty(document, 'activeElement', { value: this, configurable: true });
  };
  run(
    document,
    window,
    { mediaSession },
    {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    fetch,
    () => {},
    () => ({ matches: true }),
  );
  const $ = (selector: string) => {
    const found = document.querySelector(selector);
    if (!found) throw new Error(`nothing matches ${selector}`);
    return found as unknown as HTMLElement;
  };
  const click = (selector: string) => emit($(selector), 'click');
  const mini = () => $('#mini') as HTMLElement & { hidden: boolean };
  return {
    $,
    click,
    emit,
    audios,
    mini,
    panel,
    store,
    mediaSession,
    positionStates,
    focused,
    root: document.documentElement,
  };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
afterEach(() => {
  vi.useRealTimers();
});
const EN_PLAY = '.lc[data-pod=en] [data-act=toggle]';

describe('web player', () => {
  test('without panel support it leaves the native audio controls', () => {
    const { root, mini } = boot({ dialog: false });

    expect(root.classList.contains('js')).toBe(false);
    expect(mini().hasAttribute('hidden')).toBe(true);
  });

  test('play shows the mini player, a second press pauses', () => {
    const { click, audios, mini, $ } = boot();

    click(EN_PLAY);
    expect(audios[0]?.paused).toBe(false);
    expect(mini().hidden).toBeFalsy();
    expect($(EN_PLAY).getAttribute('aria-pressed')).toBe('true');

    click(EN_PLAY);
    expect(audios[0]?.paused).toBe(true);
    expect($(EN_PLAY).getAttribute('aria-pressed')).toBe('false');
  });

  test('a story button plays from that chapter', () => {
    const { click, audios } = boot();

    click(`.sp[data-story="/episodes/${DATE}-en.json"][data-t="16"]`);

    expect(audios[0]?.currentTime).toBe(16);
    expect(audios[0]?.paused).toBe(false);
  });

  test('starting one language pauses the other', () => {
    const { click, audios } = boot();

    click(EN_PLAY);
    click('.lc[data-pod=zh] [data-act=toggle]');

    expect(audios.map((a) => a.paused)).toEqual([true, false]);
  });

  test('the speed button cycles and is remembered', () => {
    const { click, audios, store } = boot();
    click(EN_PLAY);

    const rates = [0, 1, 2].map(() => {
      click('#mini [data-act=rate]');
      return audios[0]?.playbackRate;
    });

    expect(rates).toEqual([1.25, 1.5, 1]);
    expect(store.get('rate')).toBe('1');
  });

  test('a saved position is resumed once the audio knows its length', () => {
    const { click, audios, emit } = boot({ saved: { [`pos:/${episodes.en.audioKey}`]: '20' } });
    click(EN_PLAY);
    const audio = audios[0] as FakeAudio;
    expect(audio.currentTime).toBe(0);

    audio.duration = episodes.en.durationSeconds;
    emit(audio, 'loadedmetadata');

    expect(audio.currentTime).toBe(20);
  });

  test('a load error shows the retry message', () => {
    const { click, audios, emit, $ } = boot();
    click(EN_PLAY);

    emit(audios[0] as FakeAudio, 'error');

    expect(($('#mini .fail') as unknown as { hidden: boolean }).hidden).toBe(false);
  });

  test('(2026-12-21 deadlines) an episode file that never answers ends in the transcript error and its Retry', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const { click, $ } = boot({
      fetch: (url) => (++calls === 1 ? new Promise(() => {}) : episodeFile(url)),
    });
    click('.lc[data-pod=en] [data-act=open]');
    await vi.advanceTimersByTimeAsync(14_000);
    expect($('#panel [data-ui=list]').textContent).toContain('Loading');
    await vi.advanceTimersByTimeAsync(1_500);
    expect($('#panel [data-ui=list]').textContent).toContain('The transcript did not load.');
    click('#panel [data-act=reload]');
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toBe(2);
    expect($('#panel [data-ui=list]').textContent).toContain(episodes.en.transcript[0]?.text);
  });

  test('dismissing the mini player pauses playback, clears the dock and resets card buttons and mediaSession', () => {
    const { click, audios, mini, root, mediaSession, positionStates, focused, $ } = boot();

    click(EN_PLAY);
    expect(audios[0]?.paused).toBe(false);
    expect(mini().hidden).toBeFalsy();
    expect(root.classList.contains('listening')).toBe(true);
    expect(mediaSession.playbackState).toBe('playing');
    expect(mediaSession.metadata).not.toBeNull();

    ($('#mini [data-act=dismiss]') as unknown as HTMLElement).focus();
    click('#mini [data-act=dismiss]');
    expect(audios[0]?.paused).toBe(true);
    expect(mini().hidden).toBe(true);
    expect(root.classList.contains('listening')).toBe(false);
    expect($(EN_PLAY).getAttribute('aria-pressed')).toBe('false');
    expect(mediaSession.playbackState).toBe('none');
    expect(mediaSession.metadata).toBeNull();
    expect(positionStates.at(-1)).toBeUndefined();
    expect(focused.at(-1)).toBe('toggle');
  });

  test('the transcript panel opens with the lines from the episode file', async () => {
    const { click, panel, $ } = boot();

    click('.lc[data-pod=en] [data-act=open]');
    await settle();

    expect(panel.open).toBe(true);
    expect($('#panel [data-ui=list]').textContent).toContain(episodes.en.transcript[0]?.text);
  });
});
