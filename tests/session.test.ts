import { Address, Asset, Keypair, Networks, xdr } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { Session, SessionError } from '../src/run/session';
import type { CaseStateView, SessionSnapshot } from '../src/domain/state';
import type { PreparedSettlement, PreparedWithdrawal, SessionBackend, SubmitOutcome } from '../src/run/exchange';
import type { ActorSet, IssuedCase } from '../src/stellar/issue';
import type { PollResult } from '../src/stellar/submit';
import type { CallShape, RoleGrant } from '../src/stellar/auth';

const contractId = Asset.native().contractId(Networks.TESTNET);

function makeEntry(address: string): xdr.SorobanAuthorizationEntry {
  const root = new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(contractId).toScAddress(),
        functionName: 'settle',
        args: [xdr.ScVal.scvU32(1)],
      }),
    ),
    subInvocations: [],
  });
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(
      new xdr.SorobanAddressCredentials({
        address: Address.fromString(address).toScAddress(),
        nonce: 11n,
        signatureExpirationLedger: 500,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: root,
  });
}

class FakeBackend implements SessionBackend {
  actors?: ActorSet;
  issued?: IssuedCase;
  submitted = 0;
  signedCount = 0;
  lookupResult: PollResult = { status: 'SUCCESS', hash: 'aa'.repeat(32), ledger: 9 };
  failFinalize = false;
  failBeforeHash = false;
  failRead = false;
  constructor() {}
  async fundHost(): Promise<void> {}
  async createActors(host: Keypair): Promise<ActorSet> {
    this.actors = { host, buyer: Keypair.random(), upgrader: Keypair.random(), seller: Keypair.random(), organizer: Keypair.random(), expense: Keypair.random() };
    return this.actors;
  }
  async issue(actors: ActorSet, profile: number): Promise<{ issued: IssuedCase; hash: string; ledger: number; feeCharged: string }> {
    const unit = 10_000_000n;
    const issued: IssuedCase = {
      event: 123n, ga: new Uint8Array(32).fill(1), vip: new Uint8Array(32).fill(2),
      host: actors.host.publicKey(), buyer: actors.buyer.publicKey(), upgrader: actors.upgrader.publicKey(), seller: actors.seller.publicKey(), organizer: actors.organizer.publicKey(),
      profile, ga_face: 40n * unit, vip_face: 100n * unit, royalty: profile === 1 ? 500 : 0, cap_bps: profile === 3 ? 0 : 10_000, from: 1n, until: 1_000_000n,
    };
    this.issued = issued;
    return { issued, hash: '11'.repeat(32), ledger: 5, feeCharged: '1' };
  }
  async prepareSettlement(issued: IssuedCase, actors: ActorSet, endLedger: number): Promise<PreparedSettlement> {
    const entries = [makeEntry(actors.buyer.publicKey()), makeEntry(actors.upgrader.publicKey()), makeEntry(actors.seller.publicKey())];
    return { tx: {} as never, entries, grants: [] as RoleGrant[], deal: { event: issued.event, end: endLedger } as never, simLedger: 10 };
  }
  async finalizeSettlement(_prepared: PreparedSettlement, signed: xdr.SorobanAuthorizationEntry[], _host: Keypair, onHash?: (hash: string) => void): Promise<SubmitOutcome> {
    this.signedCount = signed.length;
    this.submitted += 1;
    if (this.failBeforeHash) throw new Error('Simulation refused: HostError: Error(Contract, #10)');
    const hash = 'ab'.repeat(32);
    onHash?.(hash);
    if (this.failFinalize) return { hash, sendStatus: 'UNKNOWN', error: 'transport lost', poll: { status: 'UNKNOWN', hash } };
    return { hash, sendStatus: 'PENDING', poll: { status: 'SUCCESS', hash, ledger: 9, feeCharged: '22' } };
  }
  async prepareWithdrawal(_issued: IssuedCase, seller: Keypair): Promise<PreparedWithdrawal> {
    return { tx: {} as never, entries: [makeEntry(seller.publicKey())], grants: [] as RoleGrant[], simLedger: 11 };
  }
  async finalizeWithdrawal(_prepared: PreparedWithdrawal, signed: xdr.SorobanAuthorizationEntry[], _expense: Keypair, onHash?: (hash: string) => void): Promise<SubmitOutcome> {
    const hash = 'cd'.repeat(32);
    onHash?.(hash);
    return { hash, sendStatus: 'PENDING', poll: { status: 'SUCCESS', hash, ledger: 12 } };
  }
  async readState(): Promise<CaseStateView> {
    if (this.failRead) throw new Error('Failed to fetch');
    return {
      tickets: { ga: { owner: this.issued?.buyer ?? '' }, vip: { owner: this.issued?.upgrader ?? '' } },
      validity: { ga: true, vip: true }, withdrawn: false, receipt: { settled: true },
      balances: {}, readLedgers: {},
    };
  }
  async latestLedger(): Promise<number> { return 100; }
  async lookup(): Promise<PollResult> { return this.lookupResult; }
}

describe('session orchestration', () => {
  it('refuses an ineligible quote before creating any case', async () => {
    const backend = new FakeBackend();
    const session = new Session(backend, 5_000_000);
    session.updateOffer({ profile: 1, buyerPresent: true, extraMax: 60n * 10_000_000n, upgraderBudget: 62n * 10_000_000n });
    expect(session.snapshot.quote.ok).toBe(false);
    await expect(session.issue()).rejects.toThrow(SessionError);
    expect(session.snapshot.phase).toBe('draft');
  });

  it('requires all three approvals before submission and then settles', async () => {
    const backend = new FakeBackend();
    const session = new Session(backend, 5_000_000);
    await session.issue();
    expect(session.snapshot.phase).toBe('ready');
    await session.prepare();
    expect(session.snapshot.phase).toBe('collecting');
    await session.approve('buyer');
    await session.approve('seller');
    expect(session.snapshot.phase).toBe('collecting');
    await expect(session.submit()).rejects.toThrow(SessionError);
    await session.approve('upgrader');
    expect(session.snapshot.phase).toBe('authorized');
    await session.submit();
    expect(backend.signedCount).toBe(3);
    expect(backend.submitted).toBe(1);
    expect(session.snapshot.phase).toBe('settled');
    expect(session.snapshot.hash).toBe('ab'.repeat(32));
    expect(session.snapshot.ledger).toBe(9);
  });

  it('clears stale approvals when terms change and refuses to use them', async () => {
    const backend = new FakeBackend();
    const session = new Session(backend, 5_000_000);
    await session.issue();
    await session.prepare();
    await session.approve('buyer');
    await session.approve('seller');
    session.updateOffer({ profile: 0, buyerPresent: true, extraMax: 61n * 10_000_000n });
    expect(session.snapshot.phase).toBe('draft');
    expect(session.snapshot.roles).toEqual({ buyer: 'waiting', seller: 'waiting', upgrader: 'waiting' });
    await expect(session.submit()).rejects.toThrow(SessionError);
    expect(backend.submitted).toBe(0);
  });

  it('records a decline as terminal for that attempt and does not send', async () => {
    const backend = new FakeBackend();
    const session = new Session(backend, 5_000_000);
    await session.issue();
    await session.prepare();
    session.decline('seller');
    expect(session.snapshot.phase).toBe('declined');
    await expect(session.submit()).rejects.toThrow(SessionError);
    expect(backend.submitted).toBe(0);
  });

  it('withdraws through the seller path and exposes the retained state', async () => {
    const backend = new FakeBackend();
    const session = new Session(backend, 5_000_000);
    await session.issue();
    await session.withdraw();
    expect(session.snapshot.phase).toBe('withdrawn');
    expect(session.snapshot.hash).toBe('cd'.repeat(32));
    expect(session.snapshot.current?.tickets.ga).toBeTruthy();
  });

  it('keeps a confirmed settlement when the later issuer read fails', async () => {
    const backend = new FakeBackend();
    backend.failRead = true;
    const session = new Session(backend, 5_000_000);
    await session.issue();
    await session.prepare();
    await session.approve('buyer'); await session.approve('seller'); await session.approve('upgrader');
    await session.submit();
    expect(session.snapshot.phase).toBe('settled');
    expect(session.snapshot.ledger).toBe(9);
    expect(session.snapshot.readError).toContain('Failed to fetch');
  });

  it('offers a safe pre-send retry when no hash was captured', async () => {
    const backend = new FakeBackend();
    backend.failBeforeHash = true;
    const session = new Session(backend, 5_000_000);
    await session.issue();
    await session.prepare();
    await session.approve('buyer'); await session.approve('seller'); await session.approve('upgrader');
    await session.submit();
    expect(session.snapshot.phase).toBe('failed');
    expect(session.snapshot.hash).toBeUndefined();
    expect(session.canRetryPreSend).toBe(true);
    backend.failBeforeHash = false;
    await session.retryPreSend();
    expect(session.snapshot.phase).toBe('settled');
  });

  it('keeps an uncertain submission unknown and recovers only by lookup', async () => {
    const backend = new FakeBackend();
    backend.failFinalize = true;
    const session = new Session(backend, 5_000_000);
    await session.issue();
    await session.prepare();
    await session.approve('buyer');
    await session.approve('seller');
    await session.approve('upgrader');
    await session.submit();
    expect(session.snapshot.phase).toBe('unknown');
    expect(session.snapshot.hash).toBe('ab'.repeat(32));
    expect(backend.submitted).toBe(1);
    backend.lookupResult = { status: 'SUCCESS', hash: 'ab'.repeat(32), ledger: 14 };
    await session.checkStatus();
    expect(session.snapshot.phase).toBe('settled');
    expect(backend.submitted).toBe(1);
  });
});
