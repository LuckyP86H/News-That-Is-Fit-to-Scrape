// The cast as a pair (recurring error 22).
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { loadPodcastConfig } from '../src/podcast/config.ts';
import { castProblems, pitchTrack, semitones, VoiceProfile, voiceProfile } from '../src/voice/profile.ts';

const RATE = 24_000;
/** A buzz (a few harmonics) whose pitch swings `swing` semitones around `hz`. */
function hum(hz: number, swing: number, seconds = 2) {
  const pcm = Buffer.alloc(seconds * RATE * 2);
  let phase = 0;
  for (let i = 0; i < seconds * RATE; i++) {
    const f = hz * 2 ** ((swing / 2) * Math.sin((2 * Math.PI * i) / RATE) * (1 / 12));
    phase += (2 * Math.PI * f) / RATE;
    const v = Math.sin(phase) + 0.5 * Math.sin(2 * phase) + 0.3 * Math.sin(3 * phase);
    pcm.writeInt16LE(Math.round(v * 8000), i * 2);
  }
  return { pcm, sampleRate: RATE };
}

const measured = z
  .object({
    about: z.string(),
    model: z.string(),
    voices: z.record(z.string(), VoiceProfile.extend({ speed: z.number() })),
  })
  .parse(JSON.parse(readFileSync(new URL('../../../config/voice-profiles.json', import.meta.url), 'utf8')));
const profiles = measured.voices;

describe('voice profile', () => {
  test.each([
    [104, 5],
    [138, 8],
    [241, 10],
  ])('finds %i Hz and a %i-semitone swing', (hz, swing) => {
    const p = voiceProfile([hum(hz, swing)], 6) as VoiceProfile;
    expect(p.pace).toBe(3);
    expect(Math.abs(semitones(hz, p.hz))).toBeLessThan(0.5);
    // The 10th to 90th percentile of a sine swing covers 95% of it.
    expect(Math.abs(p.melody - swing * 0.95)).toBeLessThan(0.6);
  });

  test('silence and noise have no pitch', () => {
    expect(pitchTrack({ pcm: Buffer.alloc(RATE * 2), sampleRate: RATE })).toEqual([]);
    expect(voiceProfile([{ pcm: Buffer.alloc(200), sampleRate: RATE }], 1)).toBeUndefined();
  });
});

describe('(2026-12-22 the hosts sound like two separate narrations) the cast fits together', () => {
  test('the pair the owner rejected fails: over an octave apart, one voice nearly flat', () => {
    const problems = castProblems({ hz: 244, melody: 9.8, pace: 2.88 }, { hz: 102, melody: 5.5, pace: 3.06 });
    expect(problems).toHaveLength(2);
    expect(problems.join(' ')).toMatch(/more than an octave.*1\.78 times/);
  });

  test('an unmeasured voice does not fit by NaN', () => {
    expect(castProblems({ hz: 200, melody: 0, pace: 0 }, { hz: 120, melody: 0, pace: 0 })).toEqual([
      'a voice was not measured',
    ]);
  });

  test('two voices at nearly the same pitch fail too', () => {
    expect(castProblems({ hz: 200, melody: 8, pace: 3 }, { hz: 180, melody: 8, pace: 3 }).join()).toContain(
      'hard to tell apart',
    );
  });

  test('one host rushing the same words fails: Leo read 15% faster than Mia until his speed was set', () => {
    const [mia, leo] = [
      { hz: 244, melody: 9.8, pace: 2.88 },
      { hz: 137, melody: 9.9, pace: 3.31 },
    ] as const;
    expect(castProblems(mia, leo)).toEqual(['one voice reads the same words 1.15 times as fast']);
  });

  // A new voice, or a new engine's voice, has no entry until someone auditions it as a pair.
  test.each(Object.entries(loadPodcastConfig().languages))(
    '%s is spoken by the model the voices were measured on',
    (_, show) => {
      // 2026-12-01: the engine changed as a stopgap and every check stayed green.
      expect(show.voice.model, 'measure both hosts on this model and listen to a full episode first').toBe(
        measured.model,
      );
    },
  );

  test.each(Object.entries(loadPodcastConfig().languages))('%s hosts are measured and fit', (_, show) => {
    const [a, b] = show.hosts.map((h) => {
      const profile = profiles[h.voiceId];
      if (!profile) throw new Error(`${h.voiceId} is cast but not measured: run podcast-audition.ts and listen first`);
      // The pace was measured at one speed; another speed is another pace.
      expect(profile.speed, `${h.voiceId}: cast at a speed it was not measured at`).toBe(h.speed ?? 1);
      return profile;
    }) as unknown as [VoiceProfile, VoiceProfile];
    expect(castProblems(a, b)).toEqual([]);
  });
});
