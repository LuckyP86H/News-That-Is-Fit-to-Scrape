// The MiniMax speech adapter against a fake MiniMax: no network, no key, no cost.
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { loadPodcastConfig, PodcastConfig, type VoiceConfig } from '../src/podcast/config.ts';
import { lineByLineVoice } from '../src/voice/line-by-line.ts';
import { minimaxBilledCharacters, minimaxSpeechModel, minimaxStatus } from '../src/voice/minimax.ts';
import {
  type DialogueRequest,
  type ProviderCallRecord,
  TtsAuthError,
  TtsProviderError,
  TtsQuotaError,
  TtsRequestError,
  type TurnSynthesisProgress,
} from '../src/voice/port.ts';
import { createVoice } from '../src/voice/registry.ts';
import { wavFile } from '../src/voice/wav.ts';

const AUDIO = Uint8Array.from([0x49, 0x44, 0x33, 0x04, 0x00, 0xff]);

/** A fake MiniMax that records each request and answers with `reply`. */
function fakeMinimax(reply: (body: Record<string, unknown>) => { status?: number; json?: unknown; text?: string }) {
  const requests: { url: string; auth: string | null; body: Record<string, unknown> }[] = [];
  const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    requests.push({ url: String(url), auth: new Headers(init?.headers).get('authorization'), body });
    const r = reply(body);
    return new Response(r.text ?? JSON.stringify(r.json), { status: r.status ?? 200 });
  }) as typeof globalThis.fetch;
  return { fetch, requests };
}

const ok = () => ({
  json: {
    data: { audio: Buffer.from(AUDIO).toString('hex'), status: 2 },
    extra_info: { usage_characters: 11 },
    base_resp: { status_code: 0, status_msg: 'success' },
  },
});
const failing = (code: number) => () => ({ json: { data: null, base_resp: { status_code: code, status_msg: 'x' } } });

const request: DialogueRequest = {
  language: 'en',
  cast: { Mia: { voiceId: 'voice-a', style: 'warm' }, Leo: { voiceId: 'voice-b' } },
  turns: [
    { speaker: 'Mia', text: 'Good morning.' },
    { speaker: 'Leo', text: 'Morning, Mia.' },
  ],
};

/** The line-by-line voice over a fake MiniMax, as the registry builds it, decoding every file to one second of audio. */
function voiceOver(fetch: typeof globalThis.fetch, host?: string) {
  const decoded: Uint8Array[] = [];
  const voice = lineByLineVoice({
    provider: 'minimax',
    model: minimaxSpeechModel({ apiKey: 'test-key', modelId: 'speech-2.8-hd', host, fetch }),
    modelId: 'speech-2.8-hd',
    decode: async (file, sampleRate) => {
      decoded.push(file);
      return { pcm: new Uint8Array(sampleRate * 2), sampleRate };
    },
    billedCharacters: minimaxBilledCharacters,
  });
  return { voice, decoded };
}

describe('MiniMax speech', () => {
  test('sends each turn with its host voice, and decodes the hex audio it returns', async () => {
    const minimax = fakeMinimax(ok);
    const { voice, decoded } = voiceOver(minimax.fetch);

    const audio = await voice.synthesize(request);

    expect(minimax.requests.map((r) => r.body.text)).toEqual(['Good morning.', 'Morning, Mia.']);
    expect(minimax.requests.map((r) => (r.body.voice_setting as { voice_id: string }).voice_id)).toEqual([
      'voice-a',
      'voice-b',
    ]);
    expect(minimax.requests[0]).toMatchObject({
      url: 'https://api.minimax.io/v1/t2a_v2',
      auth: 'Bearer test-key',
      body: { model: 'speech-2.8-hd', stream: false, audio_setting: { format: 'mp3', channel: 1 } },
    });
    expect(decoded).toEqual([AUDIO, AUDIO]);
    expect(audio).toMatchObject({ provider: 'minimax', model: 'speech-2.8-hd', sampleRate: 24_000 });
  });

  test("(2026-12-22 Leo read the same words 15% faster than Mia) a host's speed is sent, and is part of the line's key", async () => {
    const minimax = fakeMinimax(ok);
    const cacheDir = mkdtempSync(join(tmpdir(), 'speed-'));
    const { voice } = voiceOver(minimax.fetch);
    const slower = { ...request, cacheDir, cast: { ...request.cast, Leo: { voiceId: 'voice-b', speed: 0.9 } } };

    await voice.synthesize({ ...request, cacheDir });
    await voice.synthesize(slower);
    await voice.synthesize(slower);

    // Mia's line is not bought again; Leo's is, once, at its new speed.
    expect(minimax.requests.map((r) => (r.body.voice_setting as { speed: number }).speed)).toEqual([1, 1, 0.9]);
  });

  test('uses another host when one is given', async () => {
    const minimax = fakeMinimax(ok);
    await voiceOver(minimax.fetch, 'https://api.minimaxi.com/').voice.synthesize(request);

    expect(minimax.requests[0]?.url).toBe('https://api.minimaxi.com/v1/t2a_v2');
  });

  test.each([
    [1004, TtsAuthError],
    [2049, TtsAuthError],
    [1002, TtsQuotaError],
    [1039, TtsQuotaError],
    [1008, TtsRequestError],
    [2013, TtsRequestError],
    [1000, TtsProviderError],
  ])('an error code %i, sent with HTTP 200, becomes %o', async (code, kind) => {
    await expect(voiceOver(fakeMinimax(failing(code)).fetch).voice.synthesize(request)).rejects.toBeInstanceOf(kind);
  });

  test('an HTTP error, a body that is not JSON, or a reply without audio fails as worth retrying, or by status', async () => {
    const http401 = fakeMinimax(() => ({ status: 401, text: 'no' }));
    await expect(voiceOver(http401.fetch).voice.synthesize(request)).rejects.toBeInstanceOf(TtsAuthError);

    const html = fakeMinimax(() => ({ text: '<html>busy</html>' }));
    await expect(voiceOver(html.fetch).voice.synthesize(request)).rejects.toBeInstanceOf(TtsProviderError);

    const empty = fakeMinimax(() => ({ json: { data: { audio: '' }, base_resp: { status_code: 0 } } }));
    await expect(voiceOver(empty.fetch).voice.synthesize(request)).rejects.toBeInstanceOf(TtsProviderError);
  });

  test('the error message never carries the key or the spoken text', async () => {
    const minimax = fakeMinimax(failing(1004));
    const error = (await voiceOver(minimax.fetch)
      .voice.synthesize(request)
      .then(
        () => undefined,
        (e: unknown) => e,
      )) as Error;

    expect(String(error.message)).not.toContain('test-key');
    expect(String(error.message)).not.toContain('Good morning');
  });

  test('maps only known codes away from a retryable server error', () => {
    expect(minimaxStatus(1004)).toBe(401);
    expect(minimaxStatus(1002)).toBe(429);
    expect(minimaxStatus(1008)).toBe(402);
    expect(minimaxStatus(2013)).toBe(400);
    expect(minimaxStatus(9999)).toBe(500);
  });

  test('caches finished turns on disk and records real spend even when a later turn fails mid-segment', async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'newsroom-turn-cache-'));
    try {
      let calls = 0;
      const minimax = fakeMinimax(() => {
        calls++;
        // Fail the 2nd turn on the first attempt, succeed on retry.
        if (calls === 2) return { status: 504, text: 'gateway timeout' };
        return ok();
      });
      const { voice } = voiceOver(minimax.fetch);
      const ledger: ProviderCallRecord[] = [];
      const progress: TurnSynthesisProgress[] = [];

      await expect(
        voice.synthesize({
          ...request,
          cacheDir,
          onTurnProgress: (p) => progress.push(p),
          recordProviderCall: (c) => ledger.push(c),
        }),
      ).rejects.toBeInstanceOf(TtsProviderError);

      // Turn 1 was billed & cached, at MiniMax's own count (the fake says 11), not its 13 characters of
      // text; Turn 2 was refused with an HTTP status, which bills nothing.
      expect(ledger).toHaveLength(2);
      expect(ledger[0]).toMatchObject({ ok: true, billed: { unit: 'characters', amount: 11 } });
      expect(ledger[1]).toMatchObject({ ok: false, billed: undefined });
      expect(progress).toEqual([{ turnDone: 1, turnTotal: 2, cached: false }]);

      const retryProgress: TurnSynthesisProgress[] = [];
      const retryAudio = await voice.synthesize({
        ...request,
        cacheDir,
        onTurnProgress: (p) => retryProgress.push(p),
        recordProviderCall: (c) => ledger.push(c),
      });

      // Turn 1 came from disk (0 API calls), only Turn 2 ('Morning, Mia.') hit MiniMax.
      expect(minimax.requests.map((r) => r.body.text)).toEqual(['Good morning.', 'Morning, Mia.', 'Morning, Mia.']);
      expect(retryProgress).toEqual([
        { turnDone: 1, turnTotal: 2, cached: true },
        { turnDone: 2, turnTotal: 2, cached: false },
      ]);
      expect(ledger).toHaveLength(3);
      expect(ledger[2]).toMatchObject({ ok: true, billed: { unit: 'characters', amount: 11 } });
      expect(retryAudio.usage).toEqual({ unit: 'characters', amount: 11 });
    } finally {
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  test('(2026-12-13 spend) a Chinese line is recorded as MiniMax billed it, and reserved at 2 per Chinese character', async () => {
    // MiniMax's pricing guide: a Chinese character counts as 2, anything else as 1. Its reply says what it billed.
    const minimax = fakeMinimax((body) => ({
      json: { ...ok().json, extra_info: { usage_characters: minimaxBilledCharacters(String(body.text)) } },
    }));
    const { voice } = voiceOver(minimax.fetch);
    const zh: DialogueRequest = {
      language: 'zh',
      cast: { 小雨: { voiceId: 'voice-a' }, 阿哲: { voiceId: 'voice-b' } },
      turns: [
        { speaker: '小雨', text: '星河缓存今天上线了。' },
        { speaker: '阿哲', text: '真的吗？' },
      ],
    };
    const reserved: number[] = [];
    const ledger: ProviderCallRecord[] = [];

    const audio = await voice.synthesize({
      ...zh,
      beforeProviderCall: async (estimate) => {
        reserved.push(estimate.amount);
      },
      recordProviderCall: (c) => ledger.push(c),
    });

    // 9 + 3 Chinese characters and 2 marks: 10 + 4 characters of text, billed as 19 + 7.
    expect(ledger.map((c) => c.billed?.amount)).toEqual([19, 7]);
    expect(reserved).toEqual([19, 7]);
    expect(voice.estimateUsage(zh)).toEqual({ unit: 'characters', amount: 26 });
    expect(audio.usage).toEqual({ unit: 'characters', amount: 26 });
  });

  test('(2026-12-13 DarkWake) a line cut off before any answer counts as billed; one the provider refused does not', async () => {
    const ledger: ProviderCallRecord[] = [];
    const record = { recordProviderCall: (c: ProviderCallRecord) => ledger.push(c) };
    // Our own timeout fired while the Mac slept: MiniMax may well have finished, and billed, the line.
    const timedOut = (async () => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    }) as unknown as typeof globalThis.fetch;
    await expect(voiceOver(timedOut).voice.synthesize({ ...request, ...record })).rejects.toBeInstanceOf(
      TtsProviderError,
    );
    // The activity was cancelled with a line in flight.
    const cancel = new AbortController();
    const inFlight = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        cancel.abort(new Error('activity cancelled'));
      })) as unknown as typeof globalThis.fetch;
    await expect(
      voiceOver(inFlight).voice.synthesize({ ...request, ...record, abortSignal: cancel.signal }),
    ).rejects.toThrow('activity cancelled');
    // A rate limit is a refusal: nothing was made, nothing is billed.
    await expect(
      voiceOver(fakeMinimax(failing(1002)).fetch).voice.synthesize({ ...request, ...record }),
    ).rejects.toBeInstanceOf(TtsQuotaError);

    expect(ledger.map((c) => ({ ok: c.ok, billed: c.billed?.amount }))).toEqual([
      { ok: false, billed: 13 },
      { ok: false, billed: 13 },
      { ok: false, billed: undefined },
    ]);
  });

  test('a cached line cut short, or at another sample rate, is made again instead of spliced in', async () => {
    const cacheDir = mkdtempSync(join(tmpdir(), 'newsroom-turn-cache-'));
    try {
      const minimax = fakeMinimax(ok);
      const { voice } = voiceOver(minimax.fetch);
      const first = await voice.synthesize({ ...request, cacheDir });
      const [one, two] = readdirSync(cacheDir)
        .filter((f) => f.startsWith('turn-'))
        .sort();
      if (!one || !two) throw new Error('expected two cached turns');
      // One file loses its tail (a crash before its data reached the disk); the other holds the same
      // second of audio at 48 kHz, as a file made at another rate would.
      const whole = readFileSync(join(cacheDir, one));
      writeFileSync(join(cacheDir, one), whole.subarray(0, whole.length - 1000));
      writeFileSync(join(cacheDir, two), wavFile({ pcm: new Uint8Array(48_000 * 2), sampleRate: 48_000 }));

      const again = await voice.synthesize({ ...request, cacheDir });

      expect(minimax.requests).toHaveLength(4);
      expect(again.pcm.length).toBe(first.pcm.length);
      expect(again.sampleRate).toBe(24_000);
    } finally {
      rmSync(cacheDir, { recursive: true, force: true });
    }
  });
});

describe('MiniMax in the podcast config', () => {
  test('the config accepts the adapter, and the registry needs MINIMAX_API_KEY', () => {
    const config: VoiceConfig = { adapter: 'minimax', model: 'speech-2.8-hd' };
    const file = loadPodcastConfig();
    const parsed = PodcastConfig.parse({
      ...file,
      languages: { ...file.languages, en: { ...file.languages.en, voice: config } },
    });
    expect(parsed.languages.en.voice).toEqual(config);
    const context = {
      maxChars: 4000,
      decode: async () => ({ pcm: new Uint8Array(), sampleRate: 24_000 }),
    };

    expect(() => createVoice(config, { ...context, env: {} })).toThrow(TtsAuthError);
    expect(createVoice(config, { ...context, env: { MINIMAX_API_KEY: 'k' } })).toMatchObject({
      id: 'line-by-line:minimax',
      provider: 'minimax',
      model: 'speech-2.8-hd',
    });
  });

  test('the model has a configured price, so the budget check can count it', () => {
    expect(loadPodcastConfig().prices['speech-2.8-hd']?.usdPerMillionOutput).toBe(100);
    expect(loadPodcastConfig().prices['speech-2.8-turbo']?.usdPerMillionOutput).toBe(60);
  });
});
