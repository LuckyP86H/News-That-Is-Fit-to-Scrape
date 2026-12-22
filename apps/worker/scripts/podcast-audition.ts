// Voice audition: the same short exchange (invented, from the show bible's
// rhythm) rendered through the real line-by-line mixer for each candidate voice
// paired with the first host's voice, so two voices can be judged together by
// ear before one goes into config/podcast.json. Prints, per pair, each voice's
// speaking rate over its own lines (the gaps between turns left out), its pitch
// and how far its melody moves, then why the two do not fit, if they don't
// (`castProblems`): a pair can be mismatched however good each voice is alone.
// Copy the numbers of a voice you cast into config/voice-profiles.json.
// No level is printed: the mixer levels every line to the same target, so a
// level read back from its output would say nothing about the voice.
//
//   MINIMAX_API_KEY=... node apps/worker/scripts/podcast-audition.ts en English_Jovialman English_PatientMan
//   MINIMAX_API_KEY=... node apps/worker/scripts/podcast-audition.ts zh "Chinese (Mandarin)_Gentleman"
//
// Writes MP3s to NEWSROOM_AUDITION_DIR (default ./audition). Costs about 600
// billed characters a candidate (well under a cent at speech-2.8-turbo prices).
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { PodcastLanguage } from '@newsroom/core';
import { decodeToPcm, renderMp3 } from '../src/podcast/audio.ts';
import { loadPodcastConfig } from '../src/podcast/config.ts';
import { resolveFfmpeg } from '../src/podcast/ffmpeg.ts';
import { castProblems, type VoiceProfile, voiceProfile } from '../src/voice/profile.ts';
import { createVoice } from '../src/voice/registry.ts';
import type { PcmAudio } from '../src/voice/wav.ts';

const EXCHANGE: Record<PodcastLanguage, [0 | 1, string][]> = {
  en: [
    [0, 'Staying with databases for a minute, because a hosting company changed one default.'],
    [1, 'Backups. They used to be off unless you switched them on, and now every new database has them on.'],
    [0, "That sounds like the safer direction. What's the catch?"],
    [1, "They're billed by the gigabyte, |mm| so every throwaway test database now costs a little."],
    [0, 'So the surprise shows up on the invoice instead of in a postmortem.'],
    [1, '<chuckle> Pretty much. And losing data is still worse than a small bill.'],
  ],
  zh: [
    [0, '还是说数据库，有家托管公司改了一个默认设置。'],
    [1, '改的是备份。以前要自己打开，现在每个新数据库默认就开着。'],
    [0, '听着是更安全的方向啊，问题出在哪？'],
    [1, '备份按容量收费，|嗯| 随手建的测试库也开始一点点花钱。'],
    [0, '等于说，意外不出在故障复盘里，出在账单上。'],
    [1, '<chuckle> 差不多。不过丢数据总比多花点钱惨。'],
  ],
};

async function main() {
  const [language = 'en', ...candidates] = process.argv.slice(2) as [PodcastLanguage, ...string[]];
  const config = loadPodcastConfig();
  const show = config.languages[language];
  const [host, explainer] = show.hosts;
  const ffmpeg = resolveFfmpeg(process.env);
  const voice = createVoice(show.voice, {
    env: process.env,
    maxChars: config.synthesis.maxCharsPerRequest,
    decode: (audio, rate, signal) => decodeToPcm(ffmpeg, audio, rate, signal),
  });
  const dir = process.env.NEWSROOM_AUDITION_DIR ?? 'audition';
  mkdirSync(dir, { recursive: true });
  for (const candidate of [explainer.voiceId, ...candidates]) {
    const cast = { [host.name]: { voiceId: host.voiceId }, [explainer.name]: { voiceId: candidate } };
    const turns = EXCHANGE[language].map(([who, text]) => ({ speaker: who === 0 ? host.name : explainer.name, text }));
    const rates: string[] = [];
    const profiles: (VoiceProfile | undefined)[] = [];
    // Each voice's own lines first, one at a time, for its speaking rate. The
    // lines come from the same cache the pair below uses, so this buys nothing
    // twice; timing them singly keeps the mixer's gaps out of the rate.
    for (const [name, voiceId] of [
      [host.name, host.voiceId],
      [explainer.name, candidate],
    ] as const) {
      const mine = turns.filter((t) => t.speaker === name);
      let seconds = 0;
      const clips: PcmAudio[] = [];
      for (const turn of mine) {
        const solo = await voice.synthesize({
          language,
          cast: { [name]: { voiceId } },
          turns: [turn],
          cacheDir: join(dir, 'cache'),
        });
        seconds += solo.pcm.length / 2 / solo.sampleRate;
        clips.push(solo);
      }
      const units = mine
        .map((t) => t.text.replace(/<[^<>]*>|\|[^|]*\|/g, ''))
        .join(' ')
        .match(language === 'en' ? /\S+/g : /\p{Script=Han}/gu)?.length;
      const profile = voiceProfile(clips);
      profiles.push(profile);
      rates.push(
        `${name} (${voiceId}): ${((units ?? 0) / seconds).toFixed(2)} ${language === 'en' ? 'words' : 'chars'}/s, ${profile?.hz ?? '?'} Hz, melody ${profile?.melody ?? '?'} semitones`,
      );
    }
    const [first, second] = profiles;
    if (first && second) {
      const problems = castProblems(first, second);
      rates.push(problems.length > 0 ? `mismatch: ${problems.join('; ')}` : 'pitch and melody fit; listen to decide');
    }
    const audio = await voice.synthesize({ language, cast, turns, cacheDir: join(dir, 'cache') });
    const outputPath = join(dir, `${language}-${candidate.replace(/[^\w-]+/g, '_')}.mp3`);
    await renderMp3({
      ffmpeg,
      audio,
      chapters: [],
      tags: { title: `Audition: ${candidate}` },
      outputPath,
      loudness: config.audio,
      bitrateKbps: config.audio.bitrateKbps,
    });
    console.log(`${outputPath}\n  ${rates.join('\n  ')}`);
  }
}

await main();
