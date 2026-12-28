import { MATRIX } from '../run/matrix';
import type { CaseEvidence, EvidenceStep } from './record';

const UNIT = 10_000_000n;

function delta(before: string | undefined, after: string | undefined): bigint {
  if (before === undefined || after === undefined || !/^\d+$/.test(before) || !/^\d+$/.test(after)) throw new Error('Missing balance evidence.');
  return BigInt(after) - BigInt(before);
}

function ownerOf(ticket: Record<string, unknown> | undefined): string {
  return String(ticket?.owner ?? '');
}

function statusOf(ticket: Record<string, unknown> | undefined): string {
  const value = ticket?.status;
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'tag' in value) return String((value as { tag: unknown }).tag);
  return String(value ?? '');
}

function hasReceipt(value: unknown): boolean {
  return value !== null && value !== undefined;
}

function requireEqual(errors: string[], label: string, actual: bigint | string | boolean, expected: bigint | string | boolean): void {
  if (actual !== expected) errors.push(`${label}: expected ${String(expected)}, observed ${String(actual)}`);
}

function checkSteps(errors: string[], evidence: CaseEvidence, expectedLayer: string): void {
  if (!Array.isArray(evidence.steps) || evidence.steps.length === 0) {
    errors.push('No execution step or explicit client refusal is recorded.');
    return;
  }
  const allowedLayers = new Set(['client-stop', 'simulated-rejection', 'rpc-rejected', 'ledger-failed', 'ledger-success', 'unknown']);
  let found = false;
  for (const [index, step] of evidence.steps.entries()) {
    if (!step.name || !allowedLayers.has(step.layer)) errors.push(`Step ${index} has an invalid name or layer.`);
    if (step.layer === expectedLayer) found = true;
    if (step.hash !== undefined && !/^[0-9a-f]{64}$/.test(step.hash)) errors.push(`Step ${step.name} has a malformed hash.`);
    if (step.layer === 'ledger-success' || step.layer === 'ledger-failed') {
      if (!step.hash) errors.push(`Step ${step.name} claims a ledger result without a transaction hash.`);
      if (step.pollStatus !== 'SUCCESS' && step.pollStatus !== 'FAILED') errors.push(`Step ${step.name} has no confirmed ledger status.`);
      if (step.layer === 'ledger-success' && step.pollStatus !== 'SUCCESS') errors.push(`Step ${step.name} layer/status disagree.`);
      if (step.layer === 'ledger-failed' && step.pollStatus !== 'FAILED') errors.push(`Step ${step.name} layer/status disagree.`);
    }
    if (step.layer === 'simulated-rejection') {
      if (step.pollStatus !== undefined) errors.push(`Step ${step.name} claims a simulation rejection but also a ledger result.`);
      const errorText = String(step.error ?? '');
      if (!/Simulation rejected: HostError: Error\((Contract|Auth|WasmVm),|Simulation refused|refused by contract|need 62|No buyer/i.test(errorText)) {
        errors.push(`Step ${step.name} does not identify a contract/auth simulation refusal.`);
      }
    }
    if (step.layer === 'client-stop') {
      if (step.hash !== undefined) errors.push(`Step ${step.name} claims client refusal but has a hash.`);
      if (!step.error) errors.push(`Step ${step.name} has no client refusal explanation.`);
    }
  }
  if (!found) errors.push(`Required layer ${expectedLayer} was not observed.`);
  if (expectedLayer === 'ledger-failed' && !evidence.steps.some((s: EvidenceStep) => s.layer === 'ledger-failed' && s.pollStatus === 'FAILED')) {
    errors.push('Expected an included FAILED transaction.');
  }
}

/**
 * Independent accounting oracle. It reads only raw case inputs, before/after
 * public states and the fixed matrix contract, never the application's quote
 * or receipt implementation. It recomputes fee-inclusive deltas directly.
 */
export function verifyCaseEvidence(evidence: CaseEvidence): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (evidence.version !== 1) errors.push('Unsupported evidence version.');
  const cell = MATRIX.find((item) => item.id === evidence.id);
  if (!cell) return { ok: false, errors: [`Unknown matrix cell ${evidence.id}.`] };
  if (evidence.profile !== cell.profile) errors.push(`Profile mismatch for cell ${evidence.id}.`);
  if (evidence.route !== cell.route) errors.push(`Route mismatch for cell ${evidence.id}.`);
  if (!evidence.manifest || evidence.manifest.version !== 1 || evidence.manifest.network !== 'testnet') errors.push('Invalid manifest snapshot.');
  if (!evidence.caseData || !evidence.before || !evidence.after) return { ok: false, errors: [...errors, 'Missing case state.'] };

  const c = evidence.caseData;
  const g = BigInt(c.ga_face);
  const v = BigInt(c.vip_face);
  const royalty = BigInt(c.royalty);
  const rg = (g * royalty) / 10_000n;
  const rv = (v * royalty) / 10_000n;
  const credit = g - rg;
  const net = v - rv;
  const extra = v - credit;
  if (g <= 0n || v <= g || extra <= 0n || net < credit) errors.push('Case prices are not a valid exchange.');
  if (evidence.actors.buyer !== c.buyer || evidence.actors.upgrader !== c.upgrader || evidence.actors.seller !== c.seller || evidence.actors.organizer !== c.organizer) {
    errors.push('Actor identities do not match the issued case.');
  }
  const before = evidence.before;
  const after = evidence.after;
  const bDelta = delta(before.balances.buyer?.sac, after.balances.buyer?.sac);
  const uDelta = delta(before.balances.upgrader?.sac, after.balances.upgrader?.sac);
  const sDelta = delta(before.balances.seller?.sac, after.balances.seller?.sac);
  const oDelta = delta(before.balances.organizer?.sac, after.balances.organizer?.sac);

  const route = evidence.route;
  const linkedSuccess = ['04', '08', '09', '11', '13', '19', '26', '27'].includes(evidence.id);
  const fullSaleSuccess = linkedSuccess || ['02', '03', '06', '14', '15', '17', '18'].includes(evidence.id);
  const noSale = ['01', '07', '12', '16', '20', '21', '22', '23', '24'].includes(evidence.id);
  const partialGa = ['05', '10'].includes(evidence.id);

  if (fullSaleSuccess) {
    requireEqual(errors, 'final GA owner', ownerOf(after.tickets.ga), c.buyer);
    requireEqual(errors, 'final VIP owner', ownerOf(after.tickets.vip), c.upgrader);
    requireEqual(errors, 'buyer sale delta', bDelta, -g);
    requireEqual(errors, 'upgrader extra delta', uDelta, -extra);
    requireEqual(errors, 'seller net delta', sDelta, net);
    requireEqual(errors, 'organizer royalty delta', oDelta, rg + rv);
    if (linkedSuccess && !hasReceipt(after.receipt)) errors.push('Linked settlement has no durable receipt.');
    if (evidence.id === '26') requireEqual(errors, 'VIP admitted status', statusOf(after.tickets.vip), 'CheckedIn');
  } else if (partialGa) {
    requireEqual(errors, 'partial GA owner', ownerOf(after.tickets.ga), c.buyer);
    requireEqual(errors, 'partial VIP owner', ownerOf(after.tickets.vip), c.seller);
    requireEqual(errors, 'partial buyer delta', bDelta, -g);
    requireEqual(errors, 'partial upgrader delta', uDelta, credit);
    requireEqual(errors, 'partial seller delta', sDelta, 0n);
    requireEqual(errors, 'partial organizer delta', oDelta, rg);
    if (hasReceipt(after.receipt)) errors.push('Partial sale unexpectedly has a linked receipt.');
    if (evidence.id === '10') requireEqual(errors, 'expired hold returned', after.withdrawn, false);
  } else if (evidence.id === '25') {
    requireEqual(errors, 'swap GA owner', ownerOf(after.tickets.ga), c.seller);
    requireEqual(errors, 'swap VIP owner', ownerOf(after.tickets.vip), c.upgrader);
    requireEqual(errors, 'swap buyer delta', bDelta, 0n);
    requireEqual(errors, 'swap upgrader delta', uDelta, -extra);
    requireEqual(errors, 'swap seller delta', sDelta, extra);
    requireEqual(errors, 'swap organizer delta', oDelta, 0n);
  } else if (noSale) {
    requireEqual(errors, 'unchanged GA owner', ownerOf(after.tickets.ga), ownerOf(before.tickets.ga));
    requireEqual(errors, 'unchanged VIP owner', ownerOf(after.tickets.vip), ownerOf(before.tickets.vip));
    requireEqual(errors, 'unchanged buyer balance', bDelta, 0n);
    requireEqual(errors, 'unchanged upgrader balance', uDelta, 0n);
    requireEqual(errors, 'unchanged seller balance', sDelta, 0n);
    requireEqual(errors, 'unchanged organizer balance', oDelta, 0n);
    if (hasReceipt(after.receipt)) errors.push('Refused case unexpectedly has a linked receipt.');
  } else {
    errors.push(`No independent accounting rule for route ${route}.`);
  }
  if (evidence.id === '05' || evidence.id === '10') {
    requireEqual(errors, 'unexpected receipt in partial outcome', hasReceipt(after.receipt), false);
  }
  if (['01', '07', '12', '16', '20', '21', '22', '23', '24'].includes(evidence.id) && ownerOf(before.tickets.ga) !== c.upgrader) {
    errors.push('Refused case did not start with the original GA holder.');
  }
  checkSteps(errors, evidence, cell.requiredLayer);
  if (evidence.verdict !== 'pass') errors.push('Evidence verdict is not pass.');
  return { ok: errors.length === 0, errors };
}

export function recomputeAmounts(g: bigint, v: bigint, royaltyBps: number): { rg: bigint; rv: bigint; credit: bigint; net: bigint; extra: bigint } {
  const bps = 10_000n;
  const rg = (g * BigInt(royaltyBps)) / bps;
  const rv = (v * BigInt(royaltyBps)) / bps;
  const credit = g - rg;
  return { rg, rv, credit, net: v - rv, extra: v - credit };
}

export function units(value: number): bigint {
  return BigInt(value) * UNIT;
}
