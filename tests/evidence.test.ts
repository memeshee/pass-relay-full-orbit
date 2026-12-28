import { describe, expect, it } from 'vitest';
import { verifyCaseEvidence, recomputeAmounts, units } from '../src/evidence/oracle';
import { canonicalJson, jsonSafe, sha256Text } from '../src/evidence/record';
import type { CaseEvidence } from '../src/evidence/record';
import type { NetworkManifest } from '../src/stellar/read';
import type { CaseStateView } from '../src/domain/state';

const BASE = 10_000_000n;
const buyer = 'GBUYER';
const upgrader = 'GUPGRADER';
const seller = 'GSELLER';
const organizer = 'GORGANIZER';
const ga = 'aa'.repeat(32);
const vip = 'bb'.repeat(32);
const tx = 'cc'.repeat(32);

function manifest(): NetworkManifest {
  return {
    version: 1, network: 'testnet', passphrase: 'Test SDF Network ; September 2015', rpcUrl: 'https://soroban-testnet.stellar.org', horizonUrl: 'https://horizon-testnet.stellar.org', protocol: 30,
    createdAt: '2026-12-28T00:00:00.000Z', createdLedger: 1, deployerPublicKey: 'GDEPLOYER', sourceRevision: 'abc',
    registry: { id: 'CREG', wasmSha256: 'x', sourceTag: 'x', sourceCommit: 'x', license: 'MIT' }, office: { id: 'COFF', wasmSha256: 'x' }, relay: { id: 'CRELAY', wasmSha256: 'x' }, desk: { id: 'CDESK', wasmSha256: 'x' },
    asset: { id: 'CASSET', kind: 'native-sac' }, configs: { officeRegistry: 'CREG', relayOffice: 'COFF', relayRegistry: 'CREG', relayAsset: 'CASSET' }, steps: [],
  };
}

function state(overrides: Partial<CaseStateView> = {}): CaseStateView {
  return {
    tickets: { ga: { owner: upgrader, status: 'Valid' }, vip: { owner: seller, status: 'Valid' } },
    validity: { ga: true, vip: true }, withdrawn: false, receipt: null,
    balances: {
      buyer: { sac: (BASE + 40n * BASE).toString(), native: { address: buyer, balanceStroops: '0', spendableStroops: '0', reserveStroops: '0', sequence: '0' } },
      upgrader: { sac: (BASE + 60n * BASE).toString(), native: { address: upgrader, balanceStroops: '0', spendableStroops: '0', reserveStroops: '0', sequence: '0' } },
      seller: { sac: BASE.toString(), native: { address: seller, balanceStroops: '0', spendableStroops: '0', reserveStroops: '0', sequence: '0' } },
      organizer: { sac: BASE.toString(), native: { address: organizer, balanceStroops: '0', spendableStroops: '0', reserveStroops: '0', sequence: '0' } },
    },
    readLedgers: {}, ...overrides,
  };
}

function linkedEvidence(): CaseEvidence {
  const after = state({
    tickets: { ga: { owner: buyer, status: 'Valid' }, vip: { owner: upgrader, status: 'Valid' } },
    receipt: { deal: {} },
    balances: {
      buyer: { sac: BASE.toString(), native: { address: buyer, balanceStroops: '0', spendableStroops: '0', reserveStroops: '0', sequence: '0' } },
      upgrader: { sac: BASE.toString(), native: { address: upgrader, balanceStroops: '0', spendableStroops: '0', reserveStroops: '0', sequence: '0' } },
      seller: { sac: (BASE + 100n * BASE).toString(), native: { address: seller, balanceStroops: '0', spendableStroops: '0', reserveStroops: '0', sequence: '0' } },
      organizer: { sac: BASE.toString(), native: { address: organizer, balanceStroops: '0', spendableStroops: '0', reserveStroops: '0', sequence: '0' } },
    },
  });
  return {
    version: 1, id: '04', attempt: 1, stage: 'wave1', createdAt: '2026-12-28T00:00:00.000Z', family: 'baseline', title: 'Linked', profile: 0, route: 'linked', manifest: manifest(),
    caseData: { event: 1n, ga: new Uint8Array(32).fill(0xaa), vip: new Uint8Array(32).fill(0xbb), host: 'GHOST', buyer, upgrader, seller, organizer, profile: 0, ga_face: 40n * BASE, vip_face: 100n * BASE, royalty: 0, cap_bps: 10000, from: 1n, until: 1000n },
    actors: { host: 'GHOST', buyer, upgrader, seller, organizer },
    before: state(), steps: [{ name: 'settle', layer: 'ledger-success', hash: tx, pollStatus: 'SUCCESS', ledger: 9 }], after, checks: {}, notes: [], exclusions: [], verdict: 'pass',
  };
}

describe('independent accounting oracle', () => {
  it('recomputes exact royalty splits independently', () => {
    expect(recomputeAmounts(units(40), units(100), 500)).toEqual({ rg: units(2), rv: units(5), credit: units(38), net: units(95), extra: units(62) });
  });

  it('accepts a consistent linked-settlement evidence record', () => {
    expect(verifyCaseEvidence(linkedEvidence())).toEqual({ ok: true, errors: [] });
  });

  it('rejects tampered ownership, balances, statuses, hashes and layers', () => {
    const wrongOwner = linkedEvidence(); wrongOwner.after.tickets.ga.owner = upgrader;
    expect(verifyCaseEvidence(wrongOwner).ok).toBe(false);
    const wrongFee = linkedEvidence(); wrongFee.after.balances.organizer!.sac = (BASE + 1n).toString();
    expect(verifyCaseEvidence(wrongFee).ok).toBe(false);
    const wrongLayer = linkedEvidence(); wrongLayer.steps[0] = { name: 'settle', layer: 'simulated-rejection', hash: tx, pollStatus: 'SUCCESS' };
    expect(verifyCaseEvidence(wrongLayer).ok).toBe(false);
    const wrongHash = linkedEvidence(); wrongHash.steps[0]!.hash = 'not-a-hash';
    expect(verifyCaseEvidence(wrongHash).ok).toBe(false);
    const missingReceipt = linkedEvidence(); missingReceipt.after.receipt = null;
    expect(verifyCaseEvidence(missingReceipt).ok).toBe(false);
    const duplicateSigner = linkedEvidence(); duplicateSigner.actors.seller = buyer;
    expect(verifyCaseEvidence(duplicateSigner).ok).toBe(false);
    const transportRefusal = linkedEvidence();
    transportRefusal.id = '01'; transportRefusal.profile = 0; transportRefusal.route = 'buy-first'; transportRefusal.steps = [{ name: 'buy-vip-first', layer: 'simulated-rejection', error: 'fetch failed' }];
    transportRefusal.after = transportRefusal.before;
    expect(verifyCaseEvidence(transportRefusal).ok).toBe(false);
  });

  it('rejects a substituted transaction id or an unavailable required outcome', () => {
    const noStep = linkedEvidence(); noStep.steps = [];
    expect(verifyCaseEvidence(noStep).ok).toBe(false);
    const failed = linkedEvidence(); failed.steps[0] = { name: 'settle', layer: 'ledger-failed', hash: tx, pollStatus: 'FAILED' };
    expect(verifyCaseEvidence(failed).ok).toBe(false);
    const unknown = linkedEvidence(); unknown.steps[0] = { name: 'settle', layer: 'unknown', hash: tx };
    expect(verifyCaseEvidence(unknown).ok).toBe(false);
  });

  it('produces stable canonical evidence digests', () => {
    const first = canonicalJson(jsonSafe(linkedEvidence()));
    const second = canonicalJson(jsonSafe(linkedEvidence()));
    expect(sha256Text(first)).toBe(sha256Text(second));
    expect(sha256Text(first)).toMatch(/^[0-9a-f]{64}$/);
  });
});
