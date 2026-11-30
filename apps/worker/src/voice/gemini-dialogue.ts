// Gemini's native two-speaker speech: one request renders a whole exchange, so
// the model shapes each turn against the one before. A direct REST call
// (request shape verified against the API on 2026-11-29).
import { estimatedSeconds } from '@newsroom/core';
import {
  type DialogueAudio,
  type DialogueRequest,
  type DialogueVoice,
  requestChars,
  TtsAuthError,
  TtsProviderError,
  TtsQuotaError,
  TtsRequestError,
  type Usage,
} from './port.ts';
import { parseWav, pcmSeconds } from './wav.ts';

const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
/** Audio tokens per second of speech, used to estimate cost before a call. */
const AUDIO_TOKENS_PER_SECOND = 25;
const DEFAULT_TIMEOUT_MS = 8 * 60_000;

interface GeminiError {
  error?: {
    code?: number;
    status?: string;
    message?: string;
    details?: {
      '@type'?: string;
      reason?: string;
      retryDelay?: string;
      violations?: { quotaId?: string; quotaValue?: string }[];
    }[];
  };
}

interface GeminiResponse {
  candidates?: {
    finishReason?: string;
    content?: { parts?: { inlineData?: { mimeType?: string; data?: string } }[] };
  }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
}

/** Turns an HTTP error into the port's error types. */
export function geminiError(status: number, body: string): Error {
  let parsed: GeminiError = {};
  try {
    parsed = JSON.parse(body) as GeminiError;
  } catch {
    // A non-JSON body (a proxy page): the status is all there is.
  }
  const details = parsed.error?.details ?? [];
  const message = `Gemini speech request failed (HTTP ${status} ${parsed.error?.status ?? ''}): ${(parsed.error?.message ?? body).slice(0, 400)}`;
  if (status === 401 || status === 403 || details.some((d) => d.reason === 'API_KEY_INVALID')) {
    return new TtsAuthError(message);
  }
  if (status === 429) {
    const delay = details.find((d) => d.retryDelay)?.retryDelay;
    const quotas = details
      .flatMap((d) => d.violations ?? [])
      .map((v) => `${v.quotaId ?? 'quota'}=${v.quotaValue ?? '?'}`)
      .join(', ');
    const seconds = delay ? Number.parseFloat(delay) : Number.NaN;
    return new TtsQuotaError(
      quotas ? `${message} [${quotas}]` : message,
      Number.isFinite(seconds) ? Math.ceil(seconds * 1000) : undefined,
    );
  }
  if (status >= 400 && status < 500 && status !== 408) return new TtsRequestError(message);
  return new TtsProviderError(message);
}

export function geminiRequestBody(req: DialogueRequest): unknown {
  const name = (speaker: string) => req.cast[speaker]?.apiName ?? speaker;
  return {
    contents: [
      {
        role: 'user',
        parts: req.turns.map((turn) => {
          const style = [req.cast[turn.speaker]?.style, turn.style].filter(Boolean).join('; ');
          return { text: turn.text, speechMetadata: { speaker: name(turn.speaker), ...(style ? { style } : {}) } };
        }),
      },
    ],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        multiSpeakerVoiceConfig: {
          speakerVoiceConfigs: Object.entries(req.cast).map(([speaker, member]) => ({
            speaker: name(speaker),
            voiceConfig: { prebuiltVoiceConfig: { voiceName: member.voiceId } },
          })),
        },
      },
    },
  };
}

export function geminiDialogueVoice(options: {
  apiKey: string | undefined;
  model: string;
  maxChars?: number;
  fetch?: typeof fetch;
  timeoutMs?: number;
}): DialogueVoice {
  const { apiKey, model, maxChars = 4000, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  const send = options.fetch ?? globalThis.fetch;

  const estimateUsage = (req: DialogueRequest): Usage => {
    const seconds = req.turns.reduce((sum, t) => sum + estimatedSeconds(t.text, req.language), 0);
    return {
      unit: 'audio-tokens',
      amount: Math.ceil(seconds * AUDIO_TOKENS_PER_SECOND),
      inputAmount: Math.ceil(requestChars(req) / 2),
    };
  };

  return {
    id: 'gemini-dialogue',
    provider: 'google',
    model,
    limits: { maxTurns: 60, maxChars },
    estimateUsage,
    async synthesize(req: DialogueRequest): Promise<DialogueAudio> {
      if (!apiKey) throw new TtsAuthError('GOOGLE_GENERATIVE_AI_API_KEY is not set');
      if (Object.keys(req.cast).length !== 2) throw new TtsRequestError('Gemini dialogue needs exactly two speakers');
      const timeout = AbortSignal.timeout(timeoutMs);
      let response: Response;
      let text: string;
      try {
        response = await send(`${BASE_URL}/${model}:generateContent`, {
          method: 'POST',
          headers: { 'x-goog-api-key': apiKey, 'content-type': 'application/json' },
          body: JSON.stringify(geminiRequestBody(req)),
          signal: req.abortSignal ? AbortSignal.any([req.abortSignal, timeout]) : timeout,
        });
        text = await response.text();
      } catch (err) {
        if (req.abortSignal?.aborted) throw err;
        throw new TtsProviderError(`Gemini speech request failed: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (!response.ok) throw geminiError(response.status, text);
      let body: GeminiResponse;
      try {
        body = JSON.parse(text) as GeminiResponse;
      } catch {
        throw new TtsProviderError('Gemini speech answered with something that is not JSON');
      }
      const candidate = body.candidates?.[0];
      const parts = candidate?.content?.parts?.flatMap((p) => (p.inlineData?.data ? [p.inlineData] : [])) ?? [];
      if (parts.length === 0) {
        throw new TtsProviderError(
          `Gemini speech returned no audio (finish reason ${candidate?.finishReason ?? 'none'})`,
        );
      }
      if (candidate?.finishReason && candidate.finishReason !== 'STOP') {
        throw new TtsProviderError(`Gemini speech stopped early (${candidate.finishReason})`);
      }
      const audio = parts.map((part) => {
        const bytes = Buffer.from(part.data as string, 'base64');
        if (bytes.toString('ascii', 0, 4) === 'RIFF') return parseWav(bytes);
        const rate = /rate=(\d+)/.exec(part.mimeType ?? '')?.[1];
        if (!/L16|pcm/i.test(part.mimeType ?? '') || !rate) {
          throw new TtsProviderError(`Gemini speech returned unsupported audio (${part.mimeType ?? 'no type'})`);
        }
        return { pcm: bytes, sampleRate: Number(rate) };
      });
      const sampleRate = audio[0]?.sampleRate ?? 24_000;
      const joined = { pcm: Buffer.concat(audio.map((a) => a.pcm)), sampleRate };
      const usage = body.usageMetadata;
      return {
        ...joined,
        usage: {
          unit: 'audio-tokens',
          amount: usage?.candidatesTokenCount ?? Math.ceil(pcmSeconds(joined) * AUDIO_TOKENS_PER_SECOND),
          inputAmount: usage?.promptTokenCount ?? estimateUsage(req).inputAmount,
        },
        provider: 'google',
        model,
      };
    },
  };
}
