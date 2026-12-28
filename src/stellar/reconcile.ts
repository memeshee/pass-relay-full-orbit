import type { PollResult } from './submit';

export type ReconcileKind = 'confirmed-success' | 'confirmed-failure' | 'still-unknown';

/** A read-only reconciliation result. A missing or timed-out lookup is never a failure. */
export function reconcileLookup(result: PollResult): ReconcileKind {
  if (result.status === 'SUCCESS') return 'confirmed-success';
  if (result.status === 'FAILED') return 'confirmed-failure';
  return 'still-unknown';
}

export interface EvidenceFreshness {
  historicalOnly: boolean;
  label: string;
}

/** Historical evidence remains readable after a Testnet reset; live ownership may not be. */
export function describeEvidenceFreshness(networkMatches: boolean, rpcAvailable: boolean, savedAt?: string): EvidenceFreshness {
  if (networkMatches && rpcAvailable) return { historicalOnly: false, label: savedAt ? `Saved Testnet evidence from ${savedAt}; current reads are live.` : 'Current Testnet reads are live.' };
  if (!networkMatches) return { historicalOnly: true, label: 'This is a dated historical run from a previous deployment. It does not describe the current Testnet deployment.' };
  return { historicalOnly: true, label: 'Stellar Testnet could not be reached. The saved run is shown as dated evidence only, not as a live check.' };
}
