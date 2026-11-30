// A model "listens" to an episode and scores it with the audition rubric (design
// Appendix A.3). This is a machine check for obvious faults — mispronounced
// names, dropped lines, flat delivery — and not a substitute for a person
// listening.
//
//   node apps/worker/scripts/podcast-listen.ts <audio file> [script.json]
//
// With the script (the `episodes/<date>-<lang>.json` the export writes), it also
// reports where the audio departs from the words.
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { generateText, Output } from 'ai';
import { z } from 'zod';
import { loadSecrets } from '../src/config.ts';

const [audioPath, scriptPath] = process.argv.slice(2);
if (!audioPath) {
  console.error('Usage: node apps/worker/scripts/podcast-listen.ts <audio file> [episode.json]');
  process.exit(1);
}
loadSecrets();
const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
if (!apiKey) throw new Error('GOOGLE_GENERATIVE_AI_API_KEY is not set');

const Score = z.number().int().min(1).max(5);
const Report = z.object({
  heard: z.string().describe('Two sentences: how many voices, and what the delivery sounds like'),
  mispronounced: z.array(z.object({ at: z.string(), term: z.string(), heardAs: z.string() })),
  departures: z.array(z.string()).describe('Words dropped, added or changed against the script, with times'),
  faults: z
    .array(z.string())
    .describe('Odd pauses, wrong voice for a speaker, glitches, robotic stretches, with times'),
  warmth: Score.describe('Two people who like each other (5) or two announcers (1)'),
  naturalness: Score.describe('Pauses, intonation, turn-taking, backchannels'),
  pronunciation: Score,
  fatigue: Score.describe('Ten minutes of this would be pleasant (5) or tiring (1)'),
  commute: z.boolean().describe('Would a busy engineer choose to play this on a commute'),
  weakest: z.string().describe('The single biggest thing to improve'),
});

const words = scriptPath
  ? (JSON.parse(readFileSync(scriptPath, 'utf8')) as { transcript: { speaker: string; text: string }[] }).transcript
      .map((line) => `${line.speaker}: ${line.text}`)
      .join('\n')
  : '';
const model = process.env.NEWSROOM_LISTEN_MODEL ?? 'gemini-3.8-flash';
const { output } = await generateText({
  model: createGoogleGenerativeAI({ apiKey })(model),
  output: Output.object({ schema: Report }),
  temperature: 0,
  messages: [
    {
      role: 'user',
      content: [
        {
          type: 'text',
          text: [
            'You are a demanding podcast producer reviewing this audio. Listen to all of it. Be specific and critical; do not flatter.',
            'Judge what you hear, not what the script says.',
            words ? `\nThe script it should follow:\n${words}` : '',
          ].join('\n'),
        },
        {
          type: 'file',
          data: readFileSync(audioPath),
          mediaType: extname(audioPath) === '.m4a' ? 'audio/mp4' : 'audio/mpeg',
        },
      ],
    },
  ],
});
console.log(JSON.stringify({ file: audioPath.split('/').at(-1), model, ...output }, null, 2));
