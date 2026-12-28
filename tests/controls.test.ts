import { readFileSync } from 'node:fs';
import { Asset, Keypair, Networks } from '@stellar/stellar-sdk';
import { beforeAll, describe, expect, it } from 'vitest';
import { contract } from '@stellar/stellar-sdk';
import { loadSpec } from '../src/stellar/codec';
import { controlGrants, type ControlSpecs } from '../src/run/controls';
import type { NetworkManifest } from '../src/stellar/read';
import type { DealArgs } from '../src/run/exchange';

const office = loadSpec(readFileSync('target/wasm32v1-none/release/office.wasm'));
const relay = loadSpec(readFileSync('target/wasm32v1-none/release/relay.wasm'));
const registry = loadSpec(readFileSync('vendor/tickie/registry.wasm'));
const desk = loadSpec(readFileSync('target/wasm32v1-none/release/desk.wasm'));
let specs: ControlSpecs;

beforeAll(async () => {
  const client = await contract.Client.from({ contractId: Asset.native().contractId(Networks.TESTNET), rpcUrl: 'https://soroban-testnet.stellar.org', networkPassphrase: Networks.TESTNET });
  specs = { office, relay, registry, desk, sac: client.spec };
});

function manifest(): NetworkManifest {
  const contractId = Asset.native().contractId(Networks.TESTNET);
  return {
    version: 1, network: 'testnet', passphrase: Networks.TESTNET, rpcUrl: 'https://soroban-testnet.stellar.org', horizonUrl: '', protocol: 30, createdAt: '', createdLedger: 0, deployerPublicKey: Keypair.random().publicKey(), sourceRevision: '',
    registry: { id: contractId, wasmSha256: '', sourceTag: '', sourceCommit: '', license: 'MIT' },
    office: { id: contractId, wasmSha256: '' }, relay: { id: contractId, wasmSha256: '' }, desk: { id: contractId, wasmSha256: '' },
    asset: { id: contractId, kind: 'native-sac' }, configs: { officeRegistry: contractId, relayOffice: contractId, relayRegistry: contractId, relayAsset: contractId }, steps: [],
  } as NetworkManifest;
}

const unit = 10_000_000n;
function deal(royalty = 0): DealArgs {
  return {
    event: 7n, ga: new Uint8Array(32).fill(1), vip: new Uint8Array(32).fill(2),
    buyer: Keypair.random().publicKey(), upgrader: Keypair.random().publicKey(), seller: Keypair.random().publicKey(), organizer: Keypair.random().publicKey(),
    g: 40n * unit, v: 100n * unit, bid_max: 40n * unit, extra_max: 60n * unit, seller_min: 100n * unit,
    royalty, cap_bps: 10_000, end: 100,
  };
}

describe('comparison Desk authorization shapes', () => {
  it('gives independent sales the buyer/upgrader or upgrader/seller approvals only', () => {
    const d = deal();
    const m = manifest();
    const ga = controlGrants(m, specs, 'sell_ga', d);
    expect(ga.map((g) => g.address)).toEqual([d.buyer, d.upgrader]);
    expect(ga[0]?.children).toHaveLength(1);
    expect(ga[1]?.children).toHaveLength(1);
    const vip = controlGrants(m, specs, 'sell_vip', d);
    expect(vip.map((g) => g.address)).toEqual([d.upgrader, d.seller]);
    expect(vip[0]?.children).toHaveLength(1);
    expect(vip[1]?.children).toHaveLength(1);
  });

  it('adds royalty children only when the profile charges seller-side fees', () => {
    const fee = controlGrants(manifest(), specs, 'sell_ga', deal(500));
    expect(fee[0]?.children).toHaveLength(2);
    expect(fee[1]?.children).toHaveLength(1);
  });

  it('requires both holders for a hard reservation and only the upgrader for a held purchase', () => {
    const d = deal();
    const reserved = controlGrants(manifest(), specs, 'reserve', d);
    expect(reserved.map((g) => g.address)).toEqual([d.seller, d.upgrader]);
    expect(reserved[0]?.children).toHaveLength(1);
    expect(reserved[1]?.children).toHaveLength(0);
    const bought = controlGrants(manifest(), specs, 'buy_held', d);
    expect(bought.map((g) => g.address)).toEqual([d.upgrader]);
    expect(bought[0]?.children).toHaveLength(1);
  });

  it('requires both holders plus a difference payment for a reciprocal swap', () => {
    const d = deal();
    const swap = controlGrants(manifest(), specs, 'swap', d);
    expect(swap.map((g) => g.address)).toEqual([d.upgrader, d.seller]);
    expect(swap[0]?.children).toHaveLength(2);
    expect(swap[1]?.children).toHaveLength(1);
  });
});
