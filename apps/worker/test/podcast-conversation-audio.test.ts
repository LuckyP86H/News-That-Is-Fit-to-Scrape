// (2026-12-21) Listeners heard the two hosts as "separate news readings": each
// line was synthesized alone, every voice tag and backchannel was deleted
// before the provider saw it, the provider's own silence stayed on every line,
// and every gap was one of four fixed lengths. These gate the mixer that puts
// the conversation back together, on synthetic audio.
import { describe, expect, test } from 'vitest';
import {
  BACKCHANNEL_GAIN,
  backchannelAt,
  backchannelsOf,
  conversationGapMs,
  levelLine,
  overlay,
  quietestNear,
  rmsLevel,
  roomTone,
  speakableBackchannel,
} from '../src/voice/conversation.ts';
import { lineByLineVoice } from '../src/voice/line-by-line.ts';
import { minimaxSpeechText } from '../src/voice/minimax.ts';
import type { PcmAudio } from '../src/voice/wav.ts';

const RATE = 24_000;

/** A tone of `ms` at `amplitude` (0..1), with `silentMs` of silence either side. */
function tone(ms: number, amplitude: number, silentMs = 0): PcmAudio {
  const lead = Math.round((silentMs / 1000) * RATE);
  const n = Math.round((ms / 1000) * RATE);
  const pcm = Buffer.alloc((n + 2 * lead) * 2);
  for (let i = 0; i < n; i++) {
    pcm.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 220 * i) / RATE) * amplitude * 32767), (lead + i) * 2);
  }
  return { pcm, sampleRate: RATE };
}

describe('(2026-12-21) the script’s pauses and laughs reach MiniMax', () => {
  test('voice tags become MiniMax tags; the other host’s backchannel is not read by this voice', () => {
    expect(minimaxSpeechText('So <short pause> it checks only what changed. |mm| Nice <chuckle> right?')).toBe(
      'So <#0.3#> it checks only what changed. Nice (chuckle) right?',
    );
    expect(minimaxSpeechText('<sigh> Again.')).toBe('(sighs) Again.');
    expect(minimaxSpeechText('嗯，<long pause> 对。')).toBe('嗯，<#0.8#> 对。');
  });

  test('a pause at either end, or next to another pause, is dropped (MiniMax refuses them)', () => {
    expect(minimaxSpeechText('<short pause> Okay. <short pause>')).toBe('Okay.');
    expect(minimaxSpeechText('One <short pause> <long pause> two.')).toBe('One <#0.3#> two.');
  });

  test('an unknown tag is not read aloud', () => {
    expect(minimaxSpeechText('Fine <whisper> really.')).toBe('Fine really.');
  });
});

describe('(2026-12-21) gaps follow what a turn does, and never tick like a metronome', () => {
  const turn = (speaker: string, text: string, kind?: 'react' | 'transition' | 'news' | 'reflect') => ({
    speaker,
    text,
    ...(kind ? { kind } : {}),
  });
  test('a reaction is quick, an answer follows a question promptly, a new story waits', () => {
    const react = conversationGapMs(turn('Leo', 'It went from ninety to twelve.'), turn('Mia', 'Huh.', 'react'));
    const answer = conversationGapMs(turn('Mia', 'What changed?'), turn('Leo', 'Only the default.', 'news'));
    const plain = conversationGapMs(turn('Mia', 'Okay.'), turn('Leo', 'And it ships today.', 'news'));
    const next = conversationGapMs(
      turn('Leo', 'That one is done.'),
      turn('Mia', 'Staying with databases.', 'transition'),
    );
    expect(react).toBeLessThan(answer);
    expect(answer).toBeLessThan(plain);
    expect(plain).toBeLessThan(next);
  });
  test('the same pair of turns always gets the same gap; different pairs vary', () => {
    const gaps = Array.from({ length: 20 }, (_, i) =>
      conversationGapMs(turn('Mia', `Line ${i}.`), turn('Leo', `Reply ${i}.`, 'news')),
    );
    expect(conversationGapMs(turn('Mia', 'Line 3.'), turn('Leo', 'Reply 3.', 'news'))).toBe(gaps[3]);
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    const sd = Math.sqrt(gaps.reduce((a, b) => a + (b - mean) ** 2, 0) / gaps.length);
    expect(sd).toBeGreaterThan(15);
  });
});

describe('(2026-12-21) both voices at one level', () => {
  test('a quiet voice is raised and a loud one lowered toward the same level, within ±6 dB', () => {
    const quiet = levelLine(tone(500, 0.08));
    const loud = levelLine(tone(500, 0.2));
    expect(Math.abs(rmsLevel(quiet) - rmsLevel(loud))).toBeLessThan(0.02);
    const whisper = levelLine(tone(500, 0.005));
    expect(rmsLevel(whisper)).toBeLessThan(0.02); // capped at +6 dB, not blown up
  });
  test('room tone is far below speech and not digital silence', () => {
    const room = { pcm: roomTone(500, RATE, 7), sampleRate: RATE };
    const view = Buffer.from(room.pcm);
    let peak = 0;
    for (let i = 0; i < view.length / 2; i++) peak = Math.max(peak, Math.abs(view.readInt16LE(i * 2)));
    expect(peak).toBeGreaterThan(0);
    expect(peak).toBeLessThan(40);
  });
});

describe('(2026-12-21) the listener’s backchannel is heard, in the listener’s voice', () => {
  test('a backchannel is found with its place in the line and words the voice reads as a reaction', () => {
    expect(backchannelsOf('It checks only what changed. |mm| And it keeps a record.', 'en')).toEqual([
      { say: 'Mm-hmm.', at: expect.closeTo(0.55, 1) },
    ]);
    expect(speakableBackchannel('right', 'en')).toBe('Right.');
    expect(speakableBackchannel('oh wow', 'en')).toBe('Oh wow.');
    expect(speakableBackchannel('嗯', 'zh')).toBe('嗯。');
    expect(speakableBackchannel('哦？', 'zh')).toBe('哦？');
  });
  test('it is laid into the quietest moment near its place, quietly, without lengthening the line', () => {
    const speech = tone(400, 0.3);
    const gap = tone(200, 0, 0);
    const line: PcmAudio = { pcm: Buffer.concat([speech.pcm, gap.pcm, speech.pcm]), sampleRate: RATE };
    const samples = line.pcm.length / 2;
    const at = quietestNear(line, Math.round(samples * 0.45));
    expect(at / RATE).toBeGreaterThan(0.39);
    expect(at / RATE).toBeLessThan(0.6);
    const mixed = overlay(line, tone(150, 0.3), at, BACKCHANNEL_GAIN);
    expect(mixed.pcm.length).toBe(line.pcm.length);
  });

  test('a backchannel written at the very end is heard whole, not cut off at the line’s end', () => {
    const line = tone(1000, 0.3);
    const clip = tone(400, 0.3);
    const at = backchannelAt(line, clip, 1);
    expect(at + clip.pcm.length / 2).toBeLessThanOrEqual(line.pcm.length / 2);
    // The whole clip lands inside the line: the mixed tail carries it at full length.
    const mixed = overlay(line, clip, at, BACKCHANNEL_GAIN);
    expect(rmsLevel({ pcm: mixed.pcm.subarray(at * 2), sampleRate: RATE })).toBeGreaterThan(rmsLevel(line));
  });

  test('end to end through the line-by-line voice: lines are bought, the backchannel in the other voice', async () => {
    const calls: { text: string; voice: string | undefined }[] = [];
    const model = {
      specificationVersion: 'v4',
      provider: 'test',
      modelId: 'test-voice',
      async doGenerate(call: { text: string; voice?: string }) {
        calls.push({ text: call.text, voice: call.voice });
        // A short clip with provider silence on both ends.
        const clip = tone(Math.max(300, call.text.length * 55), 0.2, 250);
        return {
          audio: new Uint8Array(clip.pcm),
          warnings: [],
          response: { timestamp: new Date(), modelId: 'test-voice', headers: {} },
        };
      },
    };
    const voice = lineByLineVoice({
      provider: 'test',
      // biome-ignore lint/suspicious/noExplicitAny: a minimal speech model for the test
      model: model as any,
      modelId: 'test-voice',
      decode: async (audio) => ({ pcm: Buffer.from(audio), sampleRate: RATE }),
    });
    const audio = await voice.synthesize({
      language: 'en',
      cast: { Mia: { voiceId: 'voice-mia' }, Leo: { voiceId: 'voice-leo' } },
      turns: [
        {
          speaker: 'Leo',
          text: 'It checks only what changed. |mm| And it keeps a record of imports.',
          kind: 'explain',
        },
        { speaker: 'Mia', text: 'So one edit is cheap?', kind: 'react' },
      ],
    });
    expect(calls).toEqual([
      { text: 'It checks only what changed. And it keeps a record of imports.', voice: 'voice-leo' },
      { text: 'Mm-hmm.', voice: 'voice-mia' },
      { text: 'So one edit is cheap?', voice: 'voice-mia' },
    ]);
    // Provider silence is trimmed: the episode is shorter than the raw clips with their 0.5 s of padding each.
    const raw = (63 * 55 + 2 * 250 + Math.max(300, 21 * 55) + 2 * 250) / 1000;
    expect(audio.pcm.length / 2 / RATE).toBeLessThan(raw);
  });
});
