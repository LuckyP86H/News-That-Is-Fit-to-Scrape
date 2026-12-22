// The daily feed's "Load previous day" control, run against rendered pages in a
// small fake browser: what the reader sees on success, on a double tap, on a
// failed or wrong response, and at the first edition. All data is invented.
// Gates the feed requirements: one day per tap, never twice, errors recoverable.
import { type PublishedEditionInput, renderPublishedEditionHtml, SITE_ASSETS } from '@newsroom/core';
import { DOMParser, parseHTML } from 'linkedom';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { fixtureStories } from '../../../packages/core/test/site-fixture.ts';

const day = (date: string, previousDate?: string, n = 4): PublishedEditionInput => ({
  date,
  stories: fixtureStories(n),
  missingSources: [],
  previousDate,
  previousStoryCount: previousDate ? 3 : undefined,
});
const PAGES: Record<string, string> = {
  '/editions/2026-11-27/': renderPublishedEditionHtml(day('2026-11-27', '2026-11-26')),
  '/editions/2026-11-26/': renderPublishedEditionHtml({
    ...day('2026-11-26', '2026-11-25', 3),
    nextDate: '2026-11-27',
  }),
  '/editions/2026-11-25/': renderPublishedEditionHtml({ ...day('2026-11-25', undefined, 3), nextDate: '2026-11-26' }),
};

type Reply = { ok: boolean; status: number; text: () => Promise<string> };
type Responder = (url: string) => Promise<Reply>;
const page = (url: string): Promise<Reply> =>
  Promise.resolve({ ok: true, status: 200, text: async () => PAGES[url] ?? '<p>missing</p>' });

function boot(respond: Responder = page) {
  const { document, window } = parseHTML(PAGES['/editions/2026-11-27/'] as string);
  document.documentElement.classList.add('js');
  document.documentElement.setAttribute('data-lang', 'en');
  const requests: string[] = [];
  const focused: string[] = [];
  const shown: string[] = [];
  const opened: string[] = [];
  const windowListeners = new Map<string, (event: { persisted: boolean }) => void>();
  // linkedom has no focus; record which heading the script moves to.
  (window.HTMLElement.prototype as unknown as { focus: () => void }).focus = function (this: HTMLElement) {
    focused.push(this.id);
  };
  document.addEventListener('cicada:day', (e: Event) => {
    shown.push(((e as CustomEvent).detail as HTMLElement).getAttribute('data-date') ?? '');
  });
  Object.assign(window, { DOMParser, fetch: () => undefined });
  const observers: {
    callback: (entries: unknown[]) => void;
    options: { rootMargin: string };
    targets: unknown[];
    disconnected: boolean;
  }[] = [];
  class FakeObserver {
    targets: unknown[] = [];
    disconnected = false;
    callback: (entries: unknown[]) => void;
    options: { rootMargin: string };
    constructor(callback: (entries: unknown[]) => void, options: { rootMargin: string }) {
      this.callback = callback;
      this.options = options;
      observers.push(this);
    }
    observe(target: unknown) {
      this.targets.push(target);
    }
    disconnect() {
      this.disconnected = true;
    }
  }
  Object.assign(window, { IntersectionObserver: FakeObserver });
  for (const [selector, height] of [
    ['.mast', 57],
    ['.dbar', 45],
  ] as const) {
    const el = document.querySelector(selector);
    if (el) Object.defineProperty(el, 'offsetHeight', { value: height });
  }
  const store = new Map<string, string>();
  new Function(
    'document',
    'window',
    'location',
    'localStorage',
    'fetch',
    'DOMParser',
    'CustomEvent',
    'matchMedia',
    'addEventListener',
    String(SITE_ASSETS.app.body),
  )(
    document,
    window,
    { hash: '', search: '', assign: (url: string) => void opened.push(url) },
    {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    (url: string) => {
      requests.push(url);
      return respond(url);
    },
    DOMParser,
    window.CustomEvent,
    () => ({ matches: false, addEventListener() {} }),
    (type: string, handler: (event: { persisted: boolean }) => void) => void windowListeners.set(type, handler),
  );
  const $ = (selector: string) => document.querySelector(selector) as unknown as HTMLElement | null;
  /** Clicks the control; returns whether the script took over (prevented the link). */
  const tap = (modifier?: 'metaKey') => {
    const link = $('.load');
    if (!link) throw new Error('no load control');
    const event = new window.Event('click', { bubbles: true, cancelable: true });
    if (modifier) Object.defineProperty(event, modifier, { value: true });
    link.dispatchEvent(event as unknown as Event);
    return event.defaultPrevented;
  };
  const days = () => [...document.querySelectorAll('.feed > .day')].map((d) => d.getAttribute('data-date'));
  const status = () => $('#feed-status')?.textContent ?? '';
  /** The reader went to the opened page and came back: the browser restores this page as it was. */
  const restore = () => windowListeners.get('pageshow')?.({ persisted: true });
  return { $, tap, days, status, requests, focused, shown, opened, restore, document, window, observers };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
afterEach(() => {
  vi.useRealTimers();
});

describe('daily feed: load previous day', () => {
  test('one tap appends the day before under today, then offers the day before that', async () => {
    const { $, tap, days, status, requests, focused, shown } = boot();
    expect(days()).toEqual(['2026-11-27']);

    expect(tap()).toBe(true);
    expect($('.load')?.getAttribute('data-state')).toBe('busy');
    expect($('.older')?.getAttribute('aria-busy')).toBe('true');
    expect(status()).toBe('Loading Thursday, November 26 · 3 stories');
    await settle();

    expect(requests).toEqual(['/editions/2026-11-26/']);
    expect(days()).toEqual(['2026-11-27', '2026-11-26']);
    expect($('.load')?.getAttribute('data-next')).toBe('2026-11-25');
    expect($('.load')?.getAttribute('data-state')).toBeNull();
    expect(focused).toEqual(['h-2026-11-26']);
    expect(shown).toEqual(['2026-11-26']);
    expect(status()).toBe('Loaded Thursday, November 26 · 3 stories');
    // The control stays below the newest-loaded day.
    expect($('.feed > .day:last-of-type + .older')).not.toBeNull();
  });

  test('a double tap while loading sends one request and adds the day once', async () => {
    const { tap, days, requests } = boot();
    tap();
    tap();
    tap();
    await settle();
    expect(requests).toEqual(['/editions/2026-11-26/']);
    expect(days()).toEqual(['2026-11-27', '2026-11-26']);
  });

  test('at the first edition the control gives way to an end note', async () => {
    const { $, tap, days } = boot();
    tap();
    await settle();
    tap();
    await settle();
    expect(days()).toEqual(['2026-11-27', '2026-11-26', '2026-11-25']);
    expect($('.load')).toBeNull();
    expect($('.older.end')).not.toBeNull();
  });

  test('a failed request shows the retry state; the next tap recovers', async () => {
    let fail = true;
    const { $, tap, days, status } = boot((url) =>
      fail ? Promise.resolve({ ok: false, status: 500, text: async () => '' }) : page(url),
    );
    tap();
    await settle();
    expect($('.load')?.getAttribute('data-state')).toBe('fail');
    expect($('.load')?.hasAttribute('aria-disabled')).toBe(false);
    expect($('.older')?.hasAttribute('aria-busy')).toBe(false);
    expect(status()).toBe('Could not load Thursday, November 26 · 3 stories');
    expect(days()).toEqual(['2026-11-27']);

    fail = false;
    expect(tap()).toBe(true);
    await settle();
    expect(days()).toEqual(['2026-11-27', '2026-11-26']);
  });

  test('a page that answers but is not a feed day (a sign-in page) opens as that day instead', async () => {
    const signIn = boot(() => Promise.resolve({ ok: true, status: 200, text: async () => '<h1>Sign in</h1>' }));
    signIn.tap();
    await settle();
    expect(signIn.opened).toEqual(['/editions/2026-11-26/']);
    expect(signIn.days()).toEqual(['2026-11-27']);
    expect(signIn.status()).toBe('Opening Thursday, November 26 · 3 stories');
  });

  test('(2026-12-20 rollout) a day exported before the feed existed opens as its own page, not a dead end', async () => {
    const oldFormat = '<main><h1>Thursday, November 26</h1><article class="s">An older edition page</article></main>';
    const { tap, days, opened, requests } = boot(() =>
      Promise.resolve({ ok: true, status: 200, text: async () => oldFormat }),
    );
    expect(tap()).toBe(true);
    await settle();
    expect(requests).toEqual(['/editions/2026-11-26/']);
    expect(opened).toEqual(['/editions/2026-11-26/']);
    expect(days()).toEqual(['2026-11-27']);
  });

  test('a network error fails without adding anything', async () => {
    const offline = boot(() => Promise.reject(new Error('offline')));
    offline.tap();
    await settle();
    expect(offline.$('.load')?.getAttribute('data-state')).toBe('fail');
  });

  test('a request that hangs fails after 15 seconds, so the control never stays busy', async () => {
    vi.useFakeTimers();
    let answer: ((reply: Reply) => void) | undefined;
    const { $, tap, days, status, requests } = boot(
      (url) =>
        new Promise<Reply>((resolve) => {
          answer = url === '/editions/2026-11-26/' && !answer ? resolve : undefined;
          if (!answer) void page(url).then(resolve);
        }),
    );
    tap();
    await vi.advanceTimersByTimeAsync(14_000);
    expect($('.load')?.getAttribute('data-state')).toBe('busy');
    await vi.advanceTimersByTimeAsync(1_500);
    expect($('.load')?.getAttribute('data-state')).toBe('fail');
    expect(status()).toBe('Could not load Thursday, November 26 · 3 stories');
    // The late answer to the first request is ignored; the retry adds the day once.
    answer?.({ ok: true, status: 200, text: async () => PAGES['/editions/2026-11-26/'] as string });
    await vi.advanceTimersByTimeAsync(0);
    expect(days()).toEqual(['2026-11-27']);
    tap();
    await vi.advanceTimersByTimeAsync(0);
    expect(requests).toEqual(['/editions/2026-11-26/', '/editions/2026-11-26/']);
    expect(days()).toEqual(['2026-11-27', '2026-11-26']);
  });

  test('a body that stalls after the headers fails after 15 seconds, so the control never stays busy', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const { $, tap, days, status } = boot((url) =>
      ++calls === 1 ? Promise.resolve({ ok: true, status: 200, text: () => new Promise<string>(() => {}) }) : page(url),
    );
    tap();
    await vi.advanceTimersByTimeAsync(14_000);
    expect($('.load')?.getAttribute('data-state')).toBe('busy');
    await vi.advanceTimersByTimeAsync(1_500);
    expect($('.load')?.getAttribute('data-state')).toBe('fail');
    expect(status()).toBe('Could not load Thursday, November 26 · 3 stories');
    tap();
    await vi.advanceTimersByTimeAsync(0);
    expect(days()).toEqual(['2026-11-27', '2026-11-26']);
  });

  test('coming back from an opened old-format day leaves the control usable, not busy for good', async () => {
    const oldFormat = '<main><h1>Thursday, November 26</h1></main>';
    const { $, tap, opened, requests, restore } = boot(() =>
      Promise.resolve({ ok: true, status: 200, text: async () => oldFormat }),
    );
    tap();
    await settle();
    expect(opened).toEqual(['/editions/2026-11-26/']);
    restore();
    expect($('.load')?.getAttribute('data-state')).not.toBe('busy');
    expect($('.load')?.hasAttribute('aria-disabled')).toBe(false);
    expect($('.older')?.hasAttribute('aria-busy')).toBe(false);
    expect(tap()).toBe(true);
    await settle();
    expect(requests).toHaveLength(2);
    expect(opened).toHaveLength(2);
  });

  test('after two failures the control is followed as a plain link, so a lapsed sign-in can renew', async () => {
    const { tap, requests } = boot(() => Promise.resolve({ ok: false, status: 302, text: async () => '' }));
    expect(tap()).toBe(true);
    await settle();
    expect(tap()).toBe(true);
    await settle();
    expect(tap()).toBe(false);
    expect(requests).toHaveLength(2);
  });

  test('a modified click opens the day in a new tab instead', () => {
    const { tap, requests } = boot();
    expect(tap('metaKey')).toBe(false);
    expect(requests).toEqual([]);
  });

  test('a day already in the feed is not added twice', async () => {
    // A stale control that points at a day already shown (say, after a back navigation).
    const { $, tap, days } = boot((url) => page(url === '/editions/2026-11-26/' ? '/editions/2026-11-27/' : url));
    $('.load')?.setAttribute('data-next', '2026-11-27');
    tap();
    await settle();
    expect(days()).toEqual(['2026-11-27']);
  });

  test('switching the global language tab clears checked per-story alternate-language toggles', () => {
    const { document, window } = boot();
    const alt = document.querySelector('.alt input') as unknown as { checked: boolean };
    const zh = document.getElementById('l-zh') as unknown as {
      checked: boolean;
      dispatchEvent(e: unknown): boolean;
    };
    alt.checked = true;
    zh.checked = true;
    zh.dispatchEvent(new window.Event('change', { bubbles: true }));
    expect(document.documentElement.getAttribute('data-lang')).toBe('zh');
    expect(alt.checked).toBe(false);
  });

  test('the day bar observer measures the sticky stack and toggles past', () => {
    const { document, observers } = boot();
    expect(observers).toHaveLength(1);
    expect(observers[0]?.options.rootMargin).toBe('-102px 0px 0px 0px');
    const head = document.querySelector('.day .dh');
    expect(observers[0]?.targets).toContain(head);
    const day = document.querySelector('.day');
    observers[0]?.callback([
      { target: head, isIntersecting: false, rootBounds: { top: 102 }, boundingClientRect: { top: 40 } },
    ]);
    expect(day?.classList.contains('past')).toBe(true);
    observers[0]?.callback([
      { target: head, isIntersecting: true, rootBounds: { top: 102 }, boundingClientRect: { top: 120 } },
    ]);
    expect(day?.classList.contains('past')).toBe(false);
  });

  test('pressing a theme label with a mouse does not close the menu before the click lands (PR #73)', () => {
    const { document, window } = boot();
    const menu = document.querySelector('.menu') as unknown as { open: boolean; dispatchEvent(e: unknown): boolean };
    const leave = (relatedTarget: unknown) =>
      menu.dispatchEvent(Object.assign(new window.Event('focusout', { bubbles: true }), { relatedTarget }));
    menu.open = true;
    // A label takes no focus, so the press blurs the summary to nowhere.
    leave(null);
    expect(menu.open).toBe(true);
    // Tabbing on to another control still closes it.
    leave(document.querySelector('.brand'));
    expect(menu.open).toBe(false);
  });
});
