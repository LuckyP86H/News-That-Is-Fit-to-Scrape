import { describe, expect, test } from 'vitest';
import { editionWorkflowId, parseEditionDate } from '../src/index.ts';

describe('edition dates', () => {
  test('builds one workflow ID per date', () => {
    expect(editionWorkflowId(parseEditionDate('2026-11-23'))).toBe('edition-2026-11-23');
  });

  test('rejects malformed and impossible dates', () => {
    expect(() => parseEditionDate('2026-11-23T06:30')).toThrow(/expected YYYY-MM-DD/);
    expect(() => parseEditionDate('2026-02-30')).toThrow(/does not exist/);
  });
});
