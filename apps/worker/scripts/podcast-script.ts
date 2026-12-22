// Writes and checks one episode script without a Temporal server or any speech
// request — for reading scripts while the show bible or the prompts change:
//   NEWSROOM_DB=<a copy of the database> node apps/worker/scripts/podcast-script.ts <date> <en|zh> [--week] [--fresh] [--paid]
// With --week, the weekly show for the 7 days ending on the date. Hosted
// (paid) script models are refused unless --paid is given.
// Runs the same activities as episodeWorkflow (up to two rewrites after a
// failed check) and prints the script as Markdown. It works for a switched-off
// language too: it only writes text into the database you name.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type EpisodePlan, type PodcastLanguage, scriptMinutes } from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { MockActivityEnvironment } from '@temporalio/testing';
import { and, eq } from 'drizzle-orm';
import { createActivities, defaultDeps } from '../src/activities/index.ts';
import { loadPodcastConfig } from '../src/podcast/config.ts';
import { addDays, WEEK_DAYS } from '../src/workflows/episode.ts';

const flags = process.argv.slice(2).filter((a) => a.startsWith('--'));
const [date, language] = process.argv.slice(2).filter((a) => !a.startsWith('--')) as [string, PodcastLanguage];
if (!date || (language !== 'en' && language !== 'zh')) {
  console.error('Usage: node apps/worker/scripts/podcast-script.ts <date> <en|zh> [--week] [--fresh] [--paid]');
  process.exit(1);
}
if (!process.env.NEWSROOM_DB) {
  console.error('Set NEWSROOM_DB to the database to work on (a copy, for trial runs).');
  process.exit(1);
}

const podcastConfig = loadPodcastConfig();
podcastConfig.languages[language].enabled = true;
const deps = defaultDeps({ podcastConfig });
const activities = createActivities(deps);
// Say which models will write before anything is sent: NEWSROOM_HOSTED_PODCAST=1
// in secrets.env sends scripts to paid hosted models even with
// NEWSROOM_LOCAL_ONLY=1 (a 2026-12-01 trial meant to be local cost about $0.09).
const writers = [...(deps.models?.script ?? []), ...(deps.models?.scriptChecker ?? [])];
const hosted = [...new Set(writers.filter((m) => m.provider && m.provider !== 'ollama').map((m) => m.name))];
console.error(`Script models: ${hosted.length > 0 ? `${hosted.join(', ')} (hosted, paid)` : deps.modelName}`);
if (hosted.length > 0 && !flags.includes('--paid')) {
  console.error('These are paid models. Re-run with --paid to accept the cost, or set NEWSROOM_HOSTED_PODCAST=0.');
  process.exit(1);
}
const env = new MockActivityEnvironment();
const fromDate = flags.includes('--week') ? addDays(date, -(WEEK_DAYS - 1)) : undefined;
const ref = { editionDate: date, language, ...(fromDate ? { fromDate } : {}) };

let { scriptVersion } = await env.run(activities.writeEpisodeScript, {
  ...ref,
  ...(flags.includes('--fresh') ? { fresh: true } : {}),
});
let verdict = await env.run(activities.checkEpisodeScript, { ...ref, scriptVersion });
const rounds = [verdict.problems];
// Two rewrites with every finding so far, as episodeWorkflow does.
for (let rewrite = 0; rewrite < 2 && !verdict.ok; rewrite++) {
  const earlier = [...new Set(rounds.flat())].filter((p) => !verdict.problems.includes(p));
  const feedback = [
    ...verdict.problems.map((p) => `- ${p}`),
    ...(earlier.length > 0
      ? ['', 'Rejected in an earlier draft too; do not bring any of these back:', ...earlier.map((p) => `- ${p}`)]
      : []),
  ].join('\n');
  ({ scriptVersion } = await env.run(activities.writeEpisodeScript, { ...ref, feedback }));
  verdict = await env.run(activities.checkEpisodeScript, { ...ref, scriptVersion });
  rounds.push(verdict.problems);
}

const row = deps.db
  .select()
  .from(schema.episodeScripts)
  .where(
    and(
      eq(schema.episodeScripts.date, date),
      eq(schema.episodeScripts.language, language),
      eq(schema.episodeScripts.scriptVersion, scriptVersion),
    ),
  )
  .get();
if (!row) throw new Error('No script was stored');
const plan = JSON.parse(
  readFileSync(
    join(deps.dataDir, 'podcast', `${fromDate ? 'week-' : ''}${date}-${language}`, `plan-${scriptVersion}.json`),
    'utf8',
  ),
) as EpisodePlan;
const { script } = row;

const lines = [
  `# ${script.title}`,
  '',
  `${script.description}`,
  '',
  `${fromDate ? `Week ${fromDate} to ` : 'Date '}${date} · ${language} · script ${scriptVersion} · model ${row.model} · about ${scriptMinutes(script).toFixed(1)} minutes · check: ${row.verdict}`,
  '',
  `Closing strategy: ${plan.closing.strategy}. Connections: ${(plan.connections ?? []).map((c) => `${c.kind} "${c.label}" (${c.storyIds.join(', ')})`).join('; ') || 'none'}`,
];
for (const segment of script.segments) {
  lines.push('', `## [${segment.kind}${segment.storyId ? ` · story ${segment.storyId}` : ''}] ${segment.title}`, '');
  for (const turn of segment.turns) {
    lines.push(
      `**${turn.speaker}** _(${turn.kind}${turn.storyId ? ` ${turn.storyId}` : ''}${turn.style ? `; ${turn.style}` : ''})_ ${turn.text}`,
      '',
    );
  }
}
rounds.forEach((problems, i) => {
  if (problems.length > 0) lines.push('', `## Check round ${i + 1} found`, '', ...problems.map((p) => `- ${p}`));
});
console.log(lines.join('\n'));
