// Builds the configured voice. Adding a provider: write its adapter (or hand its
// AI SDK speech model to `lineByLineVoice`) and add one case here.
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import type { VoiceConfig } from '../podcast/config.ts';
import { fakeVoice } from './fake.ts';
import { geminiDialogueVoice } from './gemini-dialogue.ts';
import { lineByLineVoice } from './line-by-line.ts';
import { minimaxBilledCharacters, minimaxSpeechModel, minimaxSpeechText } from './minimax.ts';
import { type DialogueVoice, TtsAuthError } from './port.ts';
import type { PcmAudio } from './wav.ts';

export interface VoiceContext {
  env: NodeJS.ProcessEnv;
  maxChars: number;
  decode: (audio: Uint8Array, sampleRate: number, signal?: AbortSignal) => Promise<PcmAudio>;
}

export function createVoice(config: VoiceConfig, context: VoiceContext): DialogueVoice {
  const { env, maxChars, decode } = context;
  if (config.adapter === 'fake') {
    return fakeVoice({ model: config.model, maxChars, delayMs: Number(env.NEWSROOM_FAKE_VOICE_DELAY_MS ?? 0) });
  }
  if (config.adapter === 'gemini-dialogue') {
    return geminiDialogueVoice({ apiKey: env.GOOGLE_GENERATIVE_AI_API_KEY, model: config.model, maxChars });
  }
  if (config.adapter === 'minimax') {
    const apiKey = env.MINIMAX_API_KEY;
    if (!apiKey) throw new TtsAuthError('MINIMAX_API_KEY is not set');
    return lineByLineVoice({
      provider: 'minimax',
      model: minimaxSpeechModel({ apiKey, modelId: config.model, host: env.MINIMAX_API_HOST || undefined }),
      modelId: config.model,
      decode,
      maxChars,
      billedCharacters: minimaxBilledCharacters,
      speechText: minimaxSpeechText,
      sendLanguage: true,
      takesInstructions: false,
    });
  }
  if (config.provider === 'google') {
    const apiKey = env.GOOGLE_GENERATIVE_AI_API_KEY;
    if (!apiKey) throw new TtsAuthError('GOOGLE_GENERATIVE_AI_API_KEY is not set');
    return lineByLineVoice({
      provider: 'google',
      model: createGoogleGenerativeAI({ apiKey }).speech(config.model),
      modelId: config.model,
      decode,
      maxChars,
    });
  }
  throw new Error(`No speech provider "${config.provider}" is built in (available: google)`);
}
