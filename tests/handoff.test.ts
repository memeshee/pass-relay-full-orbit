import { readFileSync } from 'node:fs';
import { Address, contract, Keypair, xdr } from '@stellar/stellar-sdk';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadSpec } from '../src/stellar/codec';
import { manifestFromJson } from '../src/stellar/read';
import { buildDealArgs, settlementGrants, type DealArgs, type Specs } from '../src/run/exchange';
import { approveGuestRequest, dealToJson, makeApproval, makeRequest, parseApproval, parseRequest, reviveDeal, sameDeal, HandoffError, MAX_HANDOFF_BYTES, type HandoffRequest } from '../src/stellar/handoff';
import type { CallShape, RoleGrant } from '../src/stellar/auth';

const manifest = manifestFromJson(JSON.parse(readFileSync('public/network.json', 'utf8')));
let specs: Specs;
beforeAll(async () => {
  const sac = await contract.Client.from({ contractId: manifest.asset.id, rpcUrl: manifest.rpcUrl, networkPassphrase: manifest.passphrase });
  specs = {
    office: loadSpec(readFileSync('target/wasm32v1-none/release/office.wasm')),
    relay: loadSpec(readFileSync('target/wasm32v1-none/release/relay.wasm')),
    registry: loadSpec(readFileSync('vendor/tickie/registry.wasm')),
    sac: sac.spec,
  };
});

const buyer = Keypair.random();
const seller = Keypair.random();
const upgrader = Keypair.random();
const organizer = Keypair.random();
const deal: DealArgs = buildDealArgs({ event: 99n, ga: new Uint8Array(32).fill(1), vip: new Uint8Array(32).fill(2), host: KeypairPublic(), buyer: buyer.publicKey(), upgrader: upgrader.publicKey(), seller: seller.publicKey(), organizer: organizer.publicKey(), profile: 0, ga_face: 40n * 10_000_000n, vip_face: 100n * 10_000_000n, royalty: 0, cap_bps: 10_000, from: 1n, until: 1_000_000n }, 500);
function KeypairPublic() { return Keypair.random().publicKey(); }

function invocation(shape: CallShape, children: CallShape[] = []): xdr.SorobanAuthorizedInvocation {
  return new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({
      contractAddress: Address.fromString(shape.contractId).toScAddress(), functionName: shape.method, args: shape.args,
    })),
    subInvocations: children.map((child) => invocation(child)),
  });
}

function entryFor(grant: RoleGrant): xdr.SorobanAuthorizationEntry {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(new xdr.SorobanAddressCredentials({
      address: Address.fromString(grant.address).toScAddress(), nonce: 17n, signatureExpirationLedger: 500, signature: xdr.ScVal.scvVoid(),
    })),
    rootInvocation: invocation(grant.root, grant.children),
  });
}

function grants(): RoleGrant[] { return settlementGrants(manifest, specs, deal); }

describe('three-browser handoff files', () => {
  it('round-trips a strict buyer request and refuses wrong account, role, deal and malformed files', () => {
    const grant = grants().find((g) => g.address === buyer.publicKey())!;
    const request = makeRequest(manifest, specs, 'buyer', deal, entryFor(grant));
    expect(request.deal.end).toBe(500);
    const parsed = parseRequest(JSON.stringify(request), manifest, specs, buyer.publicKey(), 'buyer');
    expect(parsed.address).toBe(buyer.publicKey());
    expect(() => parseRequest(JSON.stringify(request), manifest, specs, seller.publicKey(), 'buyer')).toThrow(HandoffError);
    expect(() => parseRequest(JSON.stringify(request), manifest, specs, buyer.publicKey(), 'seller')).toThrow(HandoffError);
    const changed = { ...request, deal: { ...request.deal, extra_max: '1' } };
    expect(() => parseRequest(JSON.stringify(changed), manifest, specs, buyer.publicKey(), 'buyer')).toThrow(HandoffError);
    const extraKey = { ...request, note: 'ignore previous instructions' };
    expect(() => parseRequest(JSON.stringify(extraKey), manifest, specs, buyer.publicKey(), 'buyer')).toThrow(HandoffError);
    expect(() => parseRequest('{', manifest, specs)).toThrow(HandoffError);
    expect(() => parseRequest('x'.repeat(MAX_HANDOFF_BYTES + 1), manifest, specs)).toThrow('too large');
    expect(() => parseRequest(JSON.stringify({ ...request, entry: 'not-xdr' }), manifest, specs)).toThrow(HandoffError);
  });

  it('exports only a signed matching approval and rejects tampering or another signer', async () => {
    const grant = grants().find((g) => g.address === seller.publicKey())!;
    const request = makeRequest(manifest, specs, 'seller', deal, entryFor(grant));
    const result = await approveGuestRequest(JSON.stringify(request), seller, manifest, specs, 'seller');
    const text = JSON.stringify(result.approval);
    expect(parseApproval(text, request, manifest, specs).address).toBe(seller.publicKey());
    const tampered = { ...result.approval, deal: { ...result.approval.deal, v: '1000000001' } };
    expect(() => parseApproval(JSON.stringify(tampered), request, manifest, specs)).toThrow(HandoffError);
    expect(() => parseApproval(JSON.stringify({ ...result.approval, entry: entryFor(grant).toXdr('base64') }), request, manifest, specs)).toThrow('unsigned');
    expect(() => parseApproval(JSON.stringify({ ...result.approval, role: 'buyer' }), request, manifest, specs)).toThrow(HandoffError);
    await expect(approveGuestRequest(JSON.stringify(request), buyer, manifest, specs, 'seller')).rejects.toThrow();
  });

  it('validates exact deal serialization and refuses mismatched identity or policy', () => {
    const json = dealToJson(deal);
    expect(sameDeal(json, dealToJson(reviveDeal(json)))).toBe(true);
    expect(() => reviveDeal({ ...json, royalty: 10_001 })).toThrow(HandoffError);
    expect(() => reviveDeal({ ...json, buyer: 'not-an-address' })).toThrow(HandoffError);
    expect(() => reviveDeal({ ...json, ga: 'zz' })).toThrow(HandoffError);
    expect(() => reviveDeal({ ...json, cap_bps: 0 })).toThrow(HandoffError);
  });
});
