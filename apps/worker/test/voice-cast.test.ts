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

const profiles = z
  .object({ about: z.string(), voices: z.record(z.string(), VoiceProfile) })
  .parse(JSON.parse(readFileSync(new URL('../../../config/voice-profiles.json', import.meta.url), 'utf8'))).voices;

describe('voice profile', () => {
  test.each([
    [104, 5],
    [138, 8],
    [241, 10],
  ])('finds %i Hz and a %i-semitone swing', (hz, swing) => {
    const p = voiceProfile([hum(hz, swing)]) as VoiceProfile;
    expect(Math.abs(semitones(hz, p.hz))).toBeLessThan(0.5);
    // The 10th to 90th percentile of a sine swing covers 95% of it.
    expect(Math.abs(p.melody - swing * 0.95)).toBeLessThan(0.6);
  });

  test('silence and noise have no pitch', () => {
    expect(pitchTrack({ pcm: Buffer.alloc(RATE * 2), sampleRate: RATE })).toEqual([]);
    expect(voiceProfile([{ pcm: Buffer.alloc(200), sampleRate: RATE }])).toBeUndefined();
  });
});

describe('(2026-12-22 the hosts sound like two separate narrations) the cast fits together', () => {
  test('the pair the owner rejected fails: over an octave apart, one voice nearly flat', () => {
    const problems = castProblems({ hz: 245, melody: 10.2 }, { hz: 104, melody: 6 });
    expect(problems).toHaveLength(2);
    expect(problems.join(' ')).toMatch(/more than an octave.*1\.70 times/);
  });

  test('two voices at nearly the same pitch fail too', () => {
    expect(castProblems({ hz: 200, melody: 8 }, { hz: 180, melody: 8 }).join()).toContain('hard to tell apart');
  });

  // A new voice, or a new engine's voice, has no entry until someone auditions it as a pair.
  test.each(Object.entries(loadPodcastConfig().languages))('%s hosts are measured and fit', (_, show) => {
    const [a, b] = show.hosts.map((h) => {
      const profile = profiles[h.voiceId];
      if (!profile) throw new Error(`${h.voiceId} is cast but not measured: run podcast-audition.ts and listen first`);
      return profile;
    }) as [VoiceProfile, VoiceProfile];
    expect(castProblems(a, b)).toEqual([]);
  });
});
