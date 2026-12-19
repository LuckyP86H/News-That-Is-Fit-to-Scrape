// Gate (recurring error, CLAUDE.md): an activity a workflow proxies onto a task
// queue must be registered on that queue's worker. This has drifted again and
// again: moving discardSummary to the newsroom queue meant six test workers had
// to follow; two Hacker News tests ran llm workers without checkVocabulary (240
// swallowed errors per run); a weekly-episode test lacked checkSustainableWake
// and passed for the wrong reason. Each failed silently, because best-effort
// steps swallow the activity's failure. This test reads every workflow's
// proxyActivities calls and checks them against the split main.ts registers
// (worker-queues.ts); unregistered-activity-gate.ts covers the workers tests
// build by hand. A call it cannot read fails it, so the gate never goes quiet.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { createActivities } from '../src/activities/index.ts';
import { activitiesByQueue } from '../src/worker-queues.ts';
import { testDeps } from './helpers.ts';

const WORKFLOWS_DIR = new URL('../src/workflows/', import.meta.url).pathname;

type Proxy = { queue: string | undefined; names: string[] };

/** The text between a bracket at `open` and its partner, and the partner's index. */
function balanced(source: string, open: number, pair: '<>' | '{}'): { inner: string; end: number } {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === pair[0]) depth++;
    else if (source[i] === pair[1] && --depth === 0) return { inner: source.slice(open + 1, i), end: i };
  }
  return { inner: source.slice(open + 1), end: source.length };
}

/**
 * Reads `proxyActivities<Pick<Activities, 'a' | 'b'>>({ taskQueue: 'q', … })`
 * and `const { a, b } = proxyActivities<Activities>({ … })`. Any other shape,
 * or a taskQueue that is not a string literal, lands in `unreadable`.
 */
function proxiedActivities(source: string): { proxies: Proxy[]; unreadable: string[] } {
  const proxies: Proxy[] = [];
  const unreadable: string[] = [];
  // Skips the name inside an import list (`proxyActivities,` / `proxyActivities }`).
  for (const match of source.matchAll(/\bproxyActivities\b(?!\s*[,}])/g)) {
    const at = match.index ?? 0;
    const line = source.slice(0, at).split('\n').length;
    const afterName = at + match[0].length;
    const typeOpen = source.slice(afterName).search(/\S/) + afterName;
    if (source[typeOpen] !== '<') {
      unreadable.push(`line ${line}: proxyActivities without a type argument`);
      continue;
    }
    const typeArg = balanced(source, typeOpen, '<>');
    const typeText = typeArg.inner.trim();
    let names: string[] | undefined;
    const pick = /^Pick<\s*Activities\s*,([\s\S]*)>$/.exec(typeText);
    if (pick) {
      names = [...(pick[1] ?? '').matchAll(/'([A-Za-z0-9_]+)'/g)].map((m) => m[1] as string);
    } else if (typeText === 'Activities') {
      const destructured = /const\s*\{([^}]*)\}\s*=\s*$/.exec(source.slice(0, at));
      names = destructured?.[1]
        ?.split(',')
        .map((part) => part.split(':')[0]?.trim() ?? '')
        .filter(Boolean);
    }
    const optionsOpen = source.indexOf('{', typeArg.end);
    const options = balanced(source, optionsOpen, '{}').inner;
    const literalQueue = /taskQueue:\s*'([^']+)'/.exec(options)?.[1];
    if (!names || names.length === 0) {
      unreadable.push(`line ${line}: cannot tell which activities proxyActivities<${typeText}> uses`);
    } else if (/taskQueue:/.test(options) && !literalQueue) {
      unreadable.push(`line ${line}: taskQueue is not a string literal`);
    } else {
      proxies.push({ queue: literalQueue, names });
    }
  }
  return { proxies, unreadable };
}

describe('every proxied activity is registered on its task queue (queue-registration gate)', () => {
  const registered = Object.fromEntries(
    Object.entries(activitiesByQueue(createActivities(testDeps()))).map(([queue, acts]) => [
      queue,
      new Set(Object.keys(acts)),
    ]),
  );
  const files = readdirSync(WORKFLOWS_DIR).filter((f) => f.endsWith('.ts'));
  const read = (file: string) => proxiedActivities(readFileSync(join(WORKFLOWS_DIR, file), 'utf8'));

  test('the reader sees the proxies (guards against a gate that silently checks nothing)', () => {
    const names = files.flatMap((f) => read(f).proxies.flatMap((p) => p.names));
    for (const expected of ['echo', 'summarizeStory', 'fetchFeed', 'synthesizeEpisode', 'exportEdition']) {
      expect(names).toContain(expected);
    }
  });

  test('the reader fails closed on a shape it cannot read', () => {
    const { unreadable } = proxiedActivities(
      "const acts = proxyActivities<Activities>({ startToCloseTimeout: '1 minute' });\n" +
        "const b = proxyActivities<Pick<Activities, 'a'>>({ taskQueue: QUEUE });",
    );
    expect(unreadable).toHaveLength(2);
  });

  for (const file of files) {
    test(file, () => {
      const { proxies, unreadable } = read(file);
      expect(unreadable, `proxyActivities calls in ${file} this gate cannot read: extend it`).toEqual([]);
      const missing: string[] = [];
      for (const { queue, names } of proxies) {
        // An omitted taskQueue runs on the workflow's own queue: every workflow is on 'newsroom'.
        const q = queue ?? 'newsroom';
        for (const name of names) if (!registered[q]?.has(name)) missing.push(`${name} → ${q}`);
      }
      expect(missing, `activities proxied in ${file} but not registered on that queue`).toEqual([]);
    });
  }
});
