// MiniMax text-to-speech (T2A v2) as an AI SDK speech model, so it runs through
// `lineByLineVoice` like any other single-voice provider: one request per turn,
// lines joined with short gaps. MiniMax takes no style direction, so the hosts'
// `style` strings are not sent; the voice itself carries the delivery, with the
// script's pauses and laughs passed in MiniMax's tag syntax (`minimaxSpeechText`).
//
// MiniMax answers HTTP 200 even for errors and puts the real outcome in
// `base_resp.status_code`. Those codes are turned into the HTTP statuses the
// line-by-line voice already understands (401 key, 429 rate, 4xx request, 5xx
// retry), so failures are classified the same way as for every other provider.
import { APICallError, type SpeechModel } from 'ai';

// The provider-spec types, reached through `ai` (the worker does not depend on
// @ai-sdk/provider directly).
type SpeechModelV4 = Extract<SpeechModel, { specificationVersion: 'v4' }>;
type SpeechModelV4CallOptions = Parameters<SpeechModelV4['doGenerate']>[0];
type SpeechModelV4Result = Awaited<ReturnType<SpeechModelV4['doGenerate']>>;

export const MINIMAX_DEFAULT_HOST = 'https://api.minimax.io';

/** MiniMax status code → the HTTP status that means the same thing to the caller. */
export function minimaxStatus(code: number): number {
  if (code === 1004 || code === 2049) return 401; // authentication failed, invalid API key
  if (code === 1002 || code === 1039 || code === 1041) return 429; // rate, token or connection limit
  if (code === 1008) return 402; // insufficient balance: retrying cannot help
  if (code === 2013 || code === 1026 || code === 1042) return 400; // invalid params, sensitive input, bad characters
  return 500;
}

/**
 * What MiniMax bills for a text, for estimates made before the call: each Chinese character counts as 2,
 * every other character (letters, digits, punctuation, spaces) as 1 (its pricing guide). A line counted
 * as `text.length` alone would reserve and record half of what a Mandarin episode costs.
 */
export function minimaxBilledCharacters(text: string): number {
  return text.length + (text.match(/\p{Script=Han}/gu)?.length ?? 0);
}

/** The script's voice tags in MiniMax's own syntax (T2A v2: `<#seconds#>` pauses, speech-2.8 interjections). */
const MINIMAX_TAGS: Record<string, string> = {
  '<short pause>': '<#0.3#>',
  '<long pause>': '<#0.8#>',
  '<laugh>': '(laughs)',
  '<chuckle>': '(chuckle)',
  '<sigh>': '(sighs)',
};

/**
 * A turn's text as MiniMax should read it. Before this, every tag was deleted
 * (`spokenTextForDisplay`), so the pauses and laughs the script asked for never
 * reached the audio (2026-12-21). The other host's |backchannels| are not this
 * voice's words and are removed (they are voiced separately, by that host). A
 * pause must sit between words, never at either end and never next to another
 * pause (MiniMax's rule), so such a pause is dropped.
 */
export function minimaxSpeechText(text: string): string {
  const tagged = text
    .replace(/\|[^|]{0,60}\|/g, ' ')
    .replace(/<[^<>]{1,40}>/g, (tag) => (MINIMAX_TAGS[tag] ? ` ${MINIMAX_TAGS[tag]} ` : ' '));
  const parts = tagged.split(/\s+/).filter(Boolean);
  const isPause = (part: string) => /^<#[\d.]+#>$/.test(part);
  const kept = parts.filter((part, i) => {
    if (!isPause(part)) return true;
    const before = parts.slice(0, i).some((p) => !isPause(p) && !/^\(.*\)$/.test(p));
    const after = parts.slice(i + 1).some((p) => !isPause(p) && !/^\(.*\)$/.test(p));
    return before && after && !isPause(parts[i - 1] ?? '');
  });
  return kept
    .join(' ')
    .replace(/\s+([,.!?;:，。！？；：])/g, '$1')
    .replace(/([，。！？；：、])\s+/g, '$1')
    .trim();
}

/** The `language_boost` MiniMax takes for a show language, so mixed English terms are read in context. */
const LANGUAGE_BOOST: Record<string, string> = { en: 'English', zh: 'Chinese' };

interface MinimaxResponse {
  data?: { audio?: string; status?: number } | null;
  extra_info?: { usage_characters?: number; audio_length?: number } | null;
  base_resp?: { status_code?: number; status_msg?: string } | null;
}

export function minimaxSpeechModel(options: {
  apiKey: string;
  modelId: string;
  /** API origin; MiniMax runs separate international and mainland hosts. */
  host?: string;
  sampleRate?: number;
  fetch?: typeof globalThis.fetch;
}): SpeechModelV4 {
  const { apiKey, modelId, host = MINIMAX_DEFAULT_HOST, sampleRate = 24_000 } = options;
  const doFetch = options.fetch ?? globalThis.fetch;
  const url = `${host.replace(/\/+$/, '')}/v1/t2a_v2`;

  return {
    specificationVersion: 'v4',
    provider: 'minimax',
    modelId,
    async doGenerate(call: SpeechModelV4CallOptions): Promise<SpeechModelV4Result> {
      if (!call.voice)
        throw new APICallError({ message: 'MiniMax needs a voice id', url, requestBodyValues: {}, statusCode: 400 });
      const body = {
        model: modelId,
        text: call.text,
        stream: false,
        voice_setting: { voice_id: call.voice, speed: call.speed ?? 1, vol: 1, pitch: 0 },
        ...(call.language && LANGUAGE_BOOST[call.language] ? { language_boost: LANGUAGE_BOOST[call.language] } : {}),
        audio_setting: { sample_rate: sampleRate, format: 'mp3', channel: 1 },
      };
      const response = await doFetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: call.abortSignal,
      });
      const headers = Object.fromEntries(response.headers.entries());
      const text = await response.text();
      const fail = (statusCode: number, message: string): never => {
        throw new APICallError({
          message: `MiniMax: ${message}`,
          url,
          requestBodyValues: { ...body, text: `(${call.text.length} characters)` },
          statusCode,
          responseHeaders: headers,
          responseBody: text.slice(0, 500),
        });
      };
      if (!response.ok) fail(response.status, `HTTP ${response.status}`);
      let parsed: MinimaxResponse;
      try {
        parsed = JSON.parse(text) as MinimaxResponse;
      } catch {
        return fail(502, 'the response was not JSON');
      }
      const code = parsed.base_resp?.status_code ?? 0;
      if (code !== 0) fail(minimaxStatus(code), `${code} ${parsed.base_resp?.status_msg ?? ''}`.trim());
      const hex = parsed.data?.audio;
      if (!hex || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return fail(502, 'no audio in the response');
      const billed = parsed.extra_info?.usage_characters;
      return {
        audio: Uint8Array.from(Buffer.from(hex, 'hex')),
        // No warning for the ignored `instructions`: it would repeat on every line.
        warnings: [],
        usage: { characters: billed ?? minimaxBilledCharacters(call.text) },
        // The AI SDK's generateSpeech drops `usage`; provider metadata reaches the caller.
        ...(typeof billed === 'number' && Number.isFinite(billed) && billed >= 0
          ? { providerMetadata: { minimax: { usageCharacters: billed } } }
          : {}),
        response: { timestamp: new Date(), modelId, headers },
      };
    },
  };
}
