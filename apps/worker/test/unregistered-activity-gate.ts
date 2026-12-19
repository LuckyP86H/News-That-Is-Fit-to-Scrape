// Vitest setup file: fails any worker test during which a Temporal worker
// logged "Activity function X is not registered on this Worker".
//
// Recurring error this gates (CLAUDE.md: turn recurring errors into checks):
// a workflow calls an activity that the worker serving that task queue does
// not register. Temporal only logs it and fails the activity attempt, and our
// best-effort steps (vocabulary checks, discards, wake checks) swallow the
// failure, so the test still goes green while production would lose the work.
// Before this gate, 240 such errors went unnoticed in hackernews-workflow.test.ts
// (llm workers built without checkVocabulary), and the PR #66 weekly test passed
// for the wrong reason once PR #67 added checkSustainableWake.
//
// queue-registration.test.ts checks main.ts's split statically; this gate
// checks the hand-built workers inside the tests themselves.
import { afterAll, afterEach, beforeEach, expect } from 'vitest';

const UNREGISTERED = /is not registered on this Worker/;
const testPath = (expect.getState().testPath ?? '').replaceAll('\\', '/');

if (testPath.includes('/apps/worker/test/')) {
  const { DefaultLogger, Runtime } = await import('@temporalio/worker');
  const seen: string[] = [];
  // Same output and level as the Runtime's default logger, plus a tap.
  const passthrough = new DefaultLogger('INFO');
  let installed = false;
  try {
    Runtime.install({
      logger: new DefaultLogger('INFO', (entry) => {
        const error = entry.meta?.error;
        // The activity's own log line, or a later "Workflow failed" whose cause it is.
        const text = UNREGISTERED.test(entry.message) ? entry.message : error instanceof Error ? error.message : '';
        if (UNREGISTERED.test(text)) seen.push(text.replace(/, available activities: .*/s, ''));
        passthrough.log(entry.level, entry.message, entry.meta);
      }),
    });
    installed = true;
  } catch {
    // A test file that installs its own Runtime keeps it; it is not gated.
  }

  if (installed) {
    let mark = 0;
    beforeEach(() => {
      mark = seen.length;
    });
    afterEach(() => {
      const fresh = seen.slice(mark);
      mark = seen.length;
      if (fresh.length > 0) throw unregisteredError(fresh);
    });
    afterAll(() => {
      // Anything logged outside a test (a worker still draining after it).
      const late = seen.slice(mark);
      if (late.length > 0) throw unregisteredError(late);
    });
  }
}

function unregisteredError(messages: string[]): Error {
  const unique = [...new Set(messages)];
  return new Error(
    `A test worker was missing an activity its workflow calls (${messages.length} log line(s)). ` +
      `Register it on the worker for that task queue:\n  ${unique.join('\n  ')}`,
  );
}
