import { describe, expect, test } from 'vitest';
import {
  type DailyEditionInput,
  DEFAULT_APPROVAL_TIMEOUT,
  parseApprovalTimeoutMs,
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
