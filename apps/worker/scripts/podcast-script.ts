// Writes and checks one episode script without a Temporal server or any speech
// request — for reading scripts while the show bible or the prompts change:
//   NEWSROOM_DB=<a copy of the database> node apps/worker/scripts/podcast-script.ts <date> <en|zh> [--fresh]
// Runs the same activities as episodeWorkflow (one rewrite after a failed
// check) and prints the script as Markdown. It works for a switched-off
// language too: it only writes text into the database you name.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type EpisodePlan, type PodcastLanguage, scriptMinutes } from '@newsroom/core';
import { schema } from '@newsroom/core/db';
import { MockActivityEnvironment } from '@temporalio/testing';
import { and, eq } from 'drizzle-orm';
import { createActivities, defaultDeps } from '../src/activities/index.ts';
import { loadPodcastConfig } from '../src/podcast/config.ts';

const [date, language, flag] = process.argv.slice(2) as [string, PodcastLanguage, string?];
if (!date || (language !== 'en' && language !== 'zh')) {
  console.error('Usage: node apps/worker/scripts/podcast-script.ts <date> <en|zh> [--fresh]');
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
const env = new MockActivityEnvironment();
const ref = { editionDate: date, language };

let { scriptVersion } = await env.run(activities.writeEpisodeScript, {
  ...ref,
  ...(flag === '--fresh' ? { fresh: true } : {}),
});
let verdict = await env.run(activities.checkEpisodeScript, { ...ref, scriptVersion });
const rounds = [verdict.problems];
if (!verdict.ok) {
  const feedback = verdict.problems.map((p) => `- ${p}`).join('\n');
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
  readFileSync(join(deps.dataDir, 'podcast', `${date}-${language}`, `plan-${scriptVersion}.json`), 'utf8'),
) as EpisodePlan;
const { script } = row;

const lines = [
  `# ${script.title}`,
  '',
  `${script.description}`,
  '',
  `Date ${date} · ${language} · script ${scriptVersion} · model ${row.model} · about ${scriptMinutes(script).toFixed(1)} minutes · check: ${row.verdict}`,
  '',
  `Closing strategy: ${plan.closing.strategy}. Thread: ${plan.thread || 'none'}`,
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
