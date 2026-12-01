// The MiniMax speech adapter against a fake MiniMax: no network, no key, no cost.
import { describe, expect, test } from 'vitest';
import { loadPodcastConfig, PodcastConfig, type VoiceConfig } from '../src/podcast/config.ts';
import { lineByLineVoice } from '../src/voice/line-by-line.ts';
import { minimaxSpeechModel, minimaxStatus } from '../src/voice/minimax.ts';
import {
  type DialogueRequest,
  TtsAuthError,
  TtsProviderError,
  TtsQuotaError,
  TtsRequestError,
} from '../src/voice/port.ts';
import { createVoice } from '../src/voice/registry.ts';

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

/** The line-by-line voice over a fake MiniMax, decoding every file to one second of audio. */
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
