import { describe, expect, it } from 'vitest';
import { describeEvidenceFreshness, reconcileLookup } from '../src/stellar/reconcile';

describe('read-only reconciliation', () => {
  it('classifies confirmed success, confirmed failure and unknown without converting timeout to failure', () => {
    expect(reconcileLookup({ status: 'SUCCESS', hash: 'aa'.repeat(32), ledger: 7 })).toBe('confirmed-success');
    expect(reconcileLookup({ status: 'FAILED', hash: 'aa'.repeat(32), ledger: 8 })).toBe('confirmed-failure');
    expect(reconcileLookup({ status: 'UNKNOWN', hash: 'aa'.repeat(32) })).toBe('still-unknown');
  });

  it('labels evidence from a previous deployment or unavailable RPC as historical only', () => {
    expect(describeEvidenceFreshness(true, true, '2026-12-28').historicalOnly).toBe(false);
    expect(describeEvidenceFreshness(false, true).historicalOnly).toBe(true);
    expect(describeEvidenceFreshness(true, false).label).toContain('dated evidence only');
  });
});
