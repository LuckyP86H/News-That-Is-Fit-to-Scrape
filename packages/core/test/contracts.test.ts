import { describe, expect, test } from 'vitest';
import {
  type DailyEditionInput,
  DEFAULT_APPROVAL_TIMEOUT,
  formatPageExcerpts,
  parseApprovalTimeoutMs,
  retryText,
  storyDropCause,
  storyDropReasonForError,
  storyFailureCause,
  validateDailyEditionInput,
} from '../src/contracts.ts';

describe('parseApprovalTimeoutMs', () => {
  test('parses the units the plan uses', () => {
    expect(parseApprovalTimeoutMs('2 hours')).toBe(2 * 3_600_000);
    expect(parseApprovalTimeoutMs('30 minutes')).toBe(30 * 60_000);
    expect(parseApprovalTimeoutMs('5 seconds')).toBe(5_000);
    expect(parseApprovalTimeoutMs('500 ms')).toBe(500);
    expect(parseApprovalTimeoutMs('1 day')).toBe(86_400_000);
    expect(parseApprovalTimeoutMs('2500')).toBe(2_500);
    expect(parseApprovalTimeoutMs(DEFAULT_APPROVAL_TIMEOUT)).toBe(2 * 3_600_000);
  });

  test('rejects unparseable or non-positive values', () => {
    expect(() => parseApprovalTimeoutMs('a while')).toThrow(/Invalid approval timeout/);
    expect(() => parseApprovalTimeoutMs('0 seconds')).toThrow(/Invalid approval timeout/);
    expect(() => parseApprovalTimeoutMs('3 fortnights')).toThrow(/Invalid approval timeout/);
    expect(() => parseApprovalTimeoutMs('')).toThrow(/Invalid approval timeout/);
  });
});

describe('storyDropReasonForError (LEARNING.md proposal 2: dropped-story reasons)', () => {
  test('a SummaryCheckFailed failure at the top level is summary-check-failed', () => {
    expect(
      storyDropReasonForError({ type: 'SummaryCheckFailed', message: 'summary failed the fact check twice' }),
    ).toBe('summary-check-failed');
  });

  test('SummaryCheckFailed nested in a child-failure-shaped cause chain is found', () => {
    // The shape a rejected storyWorkflow child reaches the parent in:
    // ChildWorkflowFailure -> (cause) Activity/Workflow failure -> ApplicationFailure.
    const childFailure = {
      name: 'ChildWorkflowFailure',
      cause: {
        name: 'WorkflowFailure',
        cause: { name: 'ApplicationFailure', type: 'SummaryCheckFailed', message: 'check failed twice' },
      },
    };
    expect(storyDropReasonForError(childFailure)).toBe('summary-check-failed');
  });

  test('SummaryCheckFailed inside a failure/applicationFailureInfo object is found', () => {
    const failure = { failure: { applicationFailureInfo: { type: 'SummaryCheckFailed' } } };
    expect(storyDropReasonForError(failure)).toBe('summary-check-failed');
  });

  test('an unrelated failure chain is a generic failed', () => {
    const other = { name: 'ChildWorkflowFailure', cause: { type: 'ActivityFailed', message: 'model is down' } };
    expect(storyDropReasonForError(other)).toBe('failed');
    expect(storyDropReasonForError(new Error('model is down'))).toBe('failed');
  });

  test('non-object inputs are safe and generic', () => {
    expect(storyDropReasonForError(undefined)).toBe('failed');
    expect(storyDropReasonForError(null)).toBe('failed');
    expect(storyDropReasonForError('SummaryCheckFailed')).toBe('failed');
    expect(storyDropReasonForError(42)).toBe('failed');
  });

  test('cyclic cause chains terminate', () => {
    const cyclic: Record<string, unknown> = { type: 'SomethingElse' };
    cyclic.cause = cyclic;
    expect(storyDropReasonForError(cyclic)).toBe('failed');
  });

  test('a hostile object with a throwing getter yields failed instead of throwing (fix round, Nit 1)', () => {
    const hostile: Record<string, unknown> = {};
    Object.defineProperty(hostile, 'boom', {
      enumerable: true,
      get() {
        throw new Error('hostile getter');
      },
    });
    expect(() => storyDropReasonForError(hostile)).not.toThrow();
    expect(storyDropReasonForError(hostile)).toBe('failed');
  });
});

describe('validateDailyEditionInput (Step 5 fix round: approval inputs validated early)', () => {
  test('absent approval fields are valid — the Step 4 history shape', () => {
    expect(() => validateDailyEditionInput({})).not.toThrow();
    expect(() => validateDailyEditionInput({ editionDate: '2026-11-22' })).not.toThrow();
  });

  test('both real approval modes and a valid timeout pass', () => {
    expect(() => validateDailyEditionInput({ approval: 'required', approvalTimeout: '2 hours' })).not.toThrow();
    expect(() => validateDailyEditionInput({ approval: 'auto' })).not.toThrow();
    expect(() => validateDailyEditionInput({ approvalTimeout: '45 seconds' })).not.toThrow();
  });

  test('an unrecognized approval value is refused, not treated as auto', () => {
    const bogus = { approval: 'whenever' } as unknown as DailyEditionInput;
    expect(() => validateDailyEditionInput(bogus)).toThrow(/Invalid approval mode "whenever"/);
    const numeric = { approval: 42 } as unknown as DailyEditionInput;
    expect(() => validateDailyEditionInput(numeric)).toThrow(/Invalid approval mode/);
  });

  test('a present-but-invalid approvalTimeout is refused', () => {
    expect(() => validateDailyEditionInput({ approval: 'required', approvalTimeout: 'a while' })).toThrow(
      /Invalid approval timeout/,
    );
    expect(() => validateDailyEditionInput({ approvalTimeout: '0 seconds' })).toThrow(/Invalid approval timeout/);
    const numeric = { approvalTimeout: 5000 } as unknown as DailyEditionInput;
    expect(() => validateDailyEditionInput(numeric)).toThrow(/Invalid approval timeout/);
  });
});

const PAGE_CASES: [Record<string, number>, string][] = [
  [{ enriched: 16, paywall: 1, 'unsupported-host': 1 }, '16 of 18 enriched (1 paywall, 1 unsupported-host)'],
  [{ enriched: 3 }, '3 of 3 enriched'],
  [{ 'no-text': 1, failed: 2, enriched: 0 }, '0 of 3 enriched (2 failed, 1 no-text)'],
];

describe('formatPageExcerpts (pinned to the console copy in apps/console/lib/progress.ts)', () => {
  test.each(PAGE_CASES)('%o → %s', (counts, line) => {
    expect(formatPageExcerpts(counts)).toBe(line);
  });
});

describe('storyFailureCause (2026-12-20 sandbox: the breaker message gave no cause)', () => {
  test("follows the cause chain to the provider's message", () => {
    const provider = new Error('Cannot connect to API: connect ECONNREFUSED 127.0.0.1:11434');
    const activity = new Error('Activity task failed', { cause: provider });
    const child = new Error('Child Workflow execution failed', { cause: activity });
    expect(storyFailureCause(child)).toBe('Cannot connect to API: connect ECONNREFUSED 127.0.0.1:11434');
  });

  test('keeps the deepest non-empty message, clips long ones, and never throws', () => {
    expect(storyFailureCause(new Error('outer', { cause: new Error('') }))).toBe('outer');
    expect(storyFailureCause(new Error('x'.repeat(300)), 20)).toBe(`${'x'.repeat(19)}…`);
    expect(storyFailureCause(undefined)).toBeUndefined();
    expect(storyFailureCause('a string')).toBeUndefined();
    const hostile = Object.defineProperty({}, 'message', {
      get() {
        throw new Error('boom');
      },
    });
    expect(storyFailureCause(hostile)).toBeUndefined();
  });
});

describe('retryText', () => {
  test('names the attempt and local start time, and degrades without them', () => {
    expect(
      retryText({ at: '2026-11-30T11:52:00Z', attempt: 2, message: 'a synthetic failure' }, 'America/Toronto'),
    ).toBe('retrying: attempt 2 starts at 06:52; the last attempt failed: a synthetic failure');
    expect(retryText({}, 'America/Toronto')).toBe('retrying: the next attempt starts shortly; the last attempt failed');
  });
});

describe('storyDropCause (2026-12-29 story-520: a dropped story reason said nothing about why)', () => {
  // The shapes a story child's rejection has on the parent side: a child
  // failure around an activity failure around the provider's error.
  const chain = (inner: Record<string, unknown>) => ({
    message: 'Child Workflow execution failed',
    cause: { message: 'Activity task failed', activityType: 'summarizeStory', cause: inner },
  });

  test('names the activity, the error type and the innermost message', () => {
    const provider = { message: 'Synthetic provider error: account out of credit', type: 'AI_APICallError' };
    expect(storyDropCause(chain(provider))).toBe(
      'summarizeStory: AI_APICallError: Synthetic provider error: account out of credit',
    );
  });

  test("follows the provider error's own cause, with that message's type", () => {
    const wrapped = {
      message: 'No output generated. Check the stream for errors.',
      type: 'AI_NoOutputGeneratedError',
      cause: { message: 'connect ECONNREFUSED 127.0.0.1:11434', type: 'Error' },
    };
    expect(storyDropCause(chain(wrapped))).toBe('summarizeStory: connect ECONNREFUSED 127.0.0.1:11434');
  });

  test('a timeout says which activity timed out', () => {
    expect(storyDropCause(chain({ message: 'activity StartToClose timeout' }))).toBe(
      'summarizeStory: activity StartToClose timeout',
    );
  });

  test("a fact-check failure keeps the checker's problems, without its type or the story prefix", () => {
    const check = {
      message: 'Child Workflow execution failed',
      cause: {
        message: 'story 520: summary failed the fact check twice: "a made-up figure": not in the sources',
        type: 'SummaryCheckFailed',
      },
    };
    expect(storyDropCause(check)).toBe('summary failed the fact check twice: "a made-up figure": not in the sources');
  });

  test('collapses a multi-line message to the one line the list promises', () => {
    const provider = {
      message: 'Synthetic provider error:\n  {"error": "out of credit"}\nretry later',
      type: 'AI_APICallError',
    };
    expect(storyDropCause(chain(provider))).toBe(
      'summarizeStory: AI_APICallError: Synthetic provider error: {"error": "out of credit"} retry later',
    );
  });

  test('clips long causes, and never throws on odd shapes', () => {
    expect(storyDropCause(chain({ message: 'x'.repeat(400) }), 40)).toBe(`summarizeStory: ${'x'.repeat(23)}…`);
    expect(storyDropCause(undefined)).toBeUndefined();
    expect(storyDropCause('a string')).toBeUndefined();
    expect(storyDropCause({ message: '  ' })).toBeUndefined();
    const hostile = Object.defineProperty({}, 'message', {
      get() {
        throw new Error('boom');
      },
    });
    expect(storyDropCause(hostile)).toBeUndefined();
  });
});
