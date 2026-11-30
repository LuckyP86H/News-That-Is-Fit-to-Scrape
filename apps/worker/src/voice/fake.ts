// Deterministic silence with a realistic length: for tests, CI and kill tests.
import { setTimeout as sleep } from 'node:timers/promises';
import { estimatedSeconds } from '@newsroom/core';
import { type DialogueAudio, type DialogueRequest, type DialogueVoice, requestChars, type Usage } from './port.ts';
import { silence } from './wav.ts';

const SAMPLE_RATE = 24_000;

export function fakeVoice(options: { delayMs?: number; model?: string; maxChars?: number } = {}): DialogueVoice {
  const { delayMs = 0, model = 'fake-voice', maxChars = 4000 } = options;
  const estimateUsage = (req: DialogueRequest): Usage => ({ unit: 'characters', amount: requestChars(req) });
  return {
    id: 'fake',
    provider: 'fake',
    model,
    limits: { maxTurns: 60, maxChars },
    estimateUsage,
    async synthesize(req: DialogueRequest): Promise<DialogueAudio> {
      if (delayMs > 0) await sleep(delayMs, undefined, { signal: req.abortSignal });
      const seconds = req.turns.reduce((sum, t) => sum + estimatedSeconds(t.text, req.language), 0);
      return {
        pcm: silence(Math.round(seconds * 1000), SAMPLE_RATE),
        sampleRate: SAMPLE_RATE,
        usage: estimateUsage(req),
        provider: 'fake',
        model,
      };
    },
  };
}
