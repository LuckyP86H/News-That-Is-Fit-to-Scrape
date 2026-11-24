import { describe, expect, test } from 'vitest';
import { DEFAULT_APPROVAL_TIMEOUT, parseApprovalTimeoutMs } from '../src/contracts.ts';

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
