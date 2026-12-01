// Evaluates the summary pipeline (writer, checker, vocabulary check) with the
// configured models, so a prompt or model change can be compared like for like.
//
//   pnpm eval:news                       the synthetic cases in evals/news/cases.json
//   pnpm eval:news <date> <newsroom.db>  one stored edition, on a read-only copy
//
// NEWSROOM_LOCAL_ONLY=1 evaluates the local model alone. Prints Markdown.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PROMPT_VERSION, sourceMaterialProblems } from '@newsroom/core';
import { openDb, schema } from '@newsroom/core/db';
import { MockActivityEnvironment } from '@temporalio/testing';
import { and, asc, eq } from 'drizzle-orm';
import { createActivities, defaultDeps } from '../src/activities/index.ts';

interface CheckCase {
  id: string;
  ok: boolean;
  /** Sources for this case; the shared `checkSources` otherwise. */
  sources?: Case['articles'];
  summary: Record<'headlineEn' | 'summaryEn' | 'whyEn' | 'headlineZh' | 'summaryZh' | 'whyZh', string>;
}

interface Case {
  id: string;
  articles: { source: string; title: string; excerpt: string }[];
  mustMatch?: string[];
  mustNotMatch?: string[];
  /** Patterns the English headline and summary alone must match. */
  mustMatchEn?: string[];
  forbiddenTerms?: string[];
  maxImportance?: number;
  maxVocabulary?: number;
  emptyWhy?: boolean;
}

const [date, source] = process.argv.slice(2);
const dir = mkdtempSync(join(tmpdir(), 'eval-news-'));
const copy = join(dir, 'newsroom.db');
if (source) execFileSync('sqlite3', ['-readonly', source, `.backup '${copy}'`]);
const db = openDb(copy);
const deps = defaultDeps({ db, dataDir: dir });
const acts = createActivities(deps);
const env = () => new MockActivityEnvironment();

const summaryOf = (storyId: number) =>
  db
    .select()
    .from(schema.summaries)
    .where(and(eq(schema.summaries.storyId, storyId), eq(schema.summaries.promptVersion, PROMPT_VERSION)))
    .get();

/** Summarize, check, and rewrite once with feedback — the storyWorkflow's steps. */
async function runStory(storyId: number): Promise<{ passed: boolean; problems: string[]; attempts: number }> {
  await env().run(acts.summarizeStory, { storyId });
  let verdict = await env().run(acts.checkSummary, { storyId });
  let attempts = 1;
  if (!verdict.ok) {
    attempts = 2;
    const feedback = verdict.problems.map((p) => `- ${p}`).join('\n');
    await env().run(acts.summarizeStory, { storyId, feedback });
    verdict = await env().run(acts.checkSummary, { storyId });
  }
  if (verdict.ok) await env().run(acts.checkVocabulary, { storyId });
  return { passed: verdict.ok, problems: verdict.problems, attempts };
}

let seeded = 0;
/** A synthetic story with its own sources in the scratch database. */
function seed(name: string, articles: Case['articles']) {
  const i = seeded++;
  const story = db.insert(schema.stories).values({ editionDate: '2000-01-01', headline: name }).returning().get();
  for (const [j, a] of articles.entries()) {
    db.insert(schema.sources)
      .values({ id: `eval-${i}-${j}`, name: a.source, feedUrl: 'https://eval.invalid/feed', language: 'en' })
      .run();
    const article = db
      .insert(schema.articles)
      .values({
        sourceId: `eval-${i}-${j}`,
        canonicalUrl: `https://eval.invalid/${i}/${j}`,
        title: a.title,
        excerpt: a.excerpt,
      })
      .returning()
      .get();
    db.insert(schema.storyArticles).values({ storyId: story.id, articleId: article.id }).run();
  }
  return story;
}

const cardsOf = (storyId: number) =>
  db
    .select()
    .from(schema.vocabularyVerdicts)
    .where(
      and(eq(schema.vocabularyVerdicts.storyId, storyId), eq(schema.vocabularyVerdicts.promptVersion, PROMPT_VERSION)),
    )
    .orderBy(asc(schema.vocabularyVerdicts.position))
    .all();

function print(storyId: number, outcome: Awaited<ReturnType<typeof runStory>>): void {
  const s = summaryOf(storyId);
  if (!s) return;
  console.log(`**${s.headlineEn}** · ${s.category} · ${s.importance}/5 · ${s.model}`);
  console.log(`\n${s.summaryEn}${s.whyEn ? `\n\n_Why:_ ${s.whyEn}` : ''}`);
  console.log(`\n**${s.headlineZh}**\n\n${s.summaryZh}${s.whyZh ? `\n\n_为何重要：_${s.whyZh}` : ''}`);
  for (const c of cardsOf(storyId)) {
    console.log(`- ${c.status}: **${c.term}** — ${c.definitionEn} / ${c.glossZh} ${c.reason}`);
  }
  if (!outcome.passed) console.log(`\nDROPPED after ${outcome.attempts} attempts: ${outcome.problems.join(' | ')}`);
}

if (date && source) {
  const stories = db
    .select()
    .from(schema.stories)
    .where(eq(schema.stories.editionDate, date))
    .orderBy(asc(schema.stories.id))
    .all();
  db.delete(schema.vocabularyVerdicts).where(eq(schema.vocabularyVerdicts.promptVersion, PROMPT_VERSION)).run();
  db.delete(schema.summaries).where(eq(schema.summaries.promptVersion, PROMPT_VERSION)).run();
  const excerpts: Record<string, number> = {};
  for (const articleId of await env().run(acts.listThinExcerptArticleIds, { storyIds: stories.map((s) => s.id) })) {
    const outcome = await env()
      .run(acts.enrichArticleExcerpt, { articleId })
      .then((r) => r.outcome)
      .catch(() => 'failed');
    excerpts[outcome] = (excerpts[outcome] ?? 0) + 1;
  }
  let published = 0;
  let rewritten = 0;
  console.log(`# Edition ${date}, prompt ${PROMPT_VERSION}\n\nPage excerpts: ${JSON.stringify(excerpts)}`);
  for (const story of stories) {
    console.log(`\n---\n\n### Story ${story.id}: ${story.headline}\n`);
    const old = db
      .select()
      .from(schema.summaries)
      .where(and(eq(schema.summaries.storyId, story.id), eq(schema.summaries.promptVersion, 'v2')))
      .get();
    console.log(old ? `Before (v2): ${old.headlineEn} — ${old.summaryEn}\n` : 'Before (v2): not published\n');
    try {
      const outcome = await runStory(story.id);
      if (outcome.passed) published++;
      if (outcome.attempts > 1) rewritten++;
      print(story.id, outcome);
      console.error(`story ${story.id}: ${outcome.passed ? 'ok' : 'dropped'}`);
    } catch (err) {
      console.log(`FAILED: ${String(err).slice(0, 300)}`);
      console.error(`story ${story.id}: failed ${String(err).slice(0, 200)}`);
    }
  }
  console.log(`\n---\n\nPublished ${published} of ${stories.length}; ${rewritten} needed a rewrite.`);
} else {
  const { cases, checks, checkSources } = JSON.parse(
    readFileSync(new URL('../../../evals/news/cases.json', import.meta.url), 'utf8'),
  ) as { cases: Case[]; checks: CheckCase[]; checkSources: Case['articles'] };
  await acts.listSources();
  let passedCases = 0;
  const report: string[] = [];
  for (const c of process.env.EVAL_CHECKS_ONLY ? [] : cases) {
    const story = seed(c.id, c.articles);
    console.log(`\n### ${c.id}\n`);
    const failures: string[] = [];
    try {
      const outcome = await runStory(story.id);
      print(story.id, outcome);
      const s = summaryOf(story.id);
      if (!s || !outcome.passed) failures.push('the story was dropped');
      if (s) {
        const text = [s.headlineEn, s.summaryEn, s.whyEn, s.headlineZh, s.summaryZh, s.whyZh].join('\n');
        for (const p of c.mustMatch ?? []) if (!new RegExp(p, 'i').test(text)) failures.push(`missing /${p}/`);
        for (const p of c.mustNotMatch ?? []) if (new RegExp(p, 'i').test(text)) failures.push(`contains /${p}/`);
        const english = [s.headlineEn, s.summaryEn].join('\n');
        for (const p of c.mustMatchEn ?? [])
          if (!new RegExp(p, 'i').test(english)) failures.push(`English missing /${p}/`);
        if (sourceMaterialProblems(s).length > 0) failures.push('talks about its sources');
        if (c.maxImportance && (s.importance ?? 0) > c.maxImportance) failures.push('importance too high');
        if (c.emptyWhy && (s.whyEn || s.whyZh)) failures.push('invented a why line');
        const shown = cardsOf(story.id).filter((v) => v.status === 'passed');
        if (c.maxVocabulary !== undefined && shown.length > c.maxVocabulary) failures.push('too many cards');
        for (const term of c.forbiddenTerms ?? []) {
          if (shown.some((v) => v.term.toLowerCase() === term.toLowerCase())) failures.push(`explains ${term}`);
        }
      }
    } catch (err) {
      failures.push(String(err).slice(0, 200));
    }
    if (failures.length === 0) passedCases++;
    report.push(`| ${c.id} | ${failures.length === 0 ? 'pass' : failures.join('; ')} |`);
    console.error(`${c.id}: ${failures.length === 0 ? 'pass' : failures.join('; ')}`);
  }
  // The checker alone, on summaries with a known verdict.
  let right = 0;
  const checkRows: string[] = [];
  for (const c of checks) {
    const story = seed(`check-${c.id}`, c.sources ?? checkSources);
    db.insert(schema.summaries)
      .values({ storyId: story.id, promptVersion: PROMPT_VERSION, model: 'eval', vocabulary: [], ...c.summary })
      .run();
    const verdict = await env().run(acts.checkSummary, { storyId: story.id });
    const correct = verdict.ok === c.ok;
    if (correct) right++;
    const setAside = verdict.ignored?.length ? ` (set aside ${verdict.ignored.length})` : '';
    const row = `| ${c.id} | ${c.ok ? 'accept' : 'reject'} | ${correct ? 'right' : `WRONG ${verdict.problems.join('; ')}`}${setAside} |`;
    checkRows.push(row);
    console.error(`check ${c.id}: ${correct ? 'right' : 'WRONG'}`);
  }
  const checkerModels = db
    .selectDistinct({ model: schema.llmCalls.model })
    .from(schema.llmCalls)
    .where(eq(schema.llmCalls.purpose, 'check'))
    .all();
  if (!process.env.EVAL_CHECKS_ONLY) {
    console.log(
      `\n## Writing: ${passedCases} of ${cases.length}\n\n| Case | Result |\n|---|---|\n${report.join('\n')}`,
    );
  }
  console.log(
    `\n## Checker (${checkerModels.map((m) => m.model).join(', ')}): ${right} of ${checks.length}\n\n| Case | Expected | Result |\n|---|---|---|\n${checkRows.join('\n')}`,
  );
}
