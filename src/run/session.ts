import { Keypair, xdr } from '@stellar/stellar-sdk';
import { evaluateOffer } from '../domain/match';
import { initialSnapshot, reduce, type CaseStateView, type Role, type SessionAction, type SessionSnapshot } from '../domain/state';
import type { OfferInput } from '../domain/types';
import { credentialAddress, signRoleEntry } from '../stellar/auth';
import type { ActorSet, IssuedCase } from '../stellar/issue';
import type { PollResult } from '../stellar/submit';
import type { PreparedSettlement, PreparedWithdrawal, SessionBackend, SubmitOutcome } from './exchange';

export class SessionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SessionError';
  }
}

function safeMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/\s+/g, ' ').slice(0, 360);
}

export class Session {
  private state: SessionSnapshot;
  private offer: OfferInput;
  private readonly listeners = new Set<(state: SessionSnapshot) => void>();
  private actors?: ActorSet;
  private issued?: IssuedCase;
  private prepared?: PreparedSettlement;
  private preparedWithdrawal?: PreparedWithdrawal;
  private readonly signed = new Map<Role, xdr.SorobanAuthorizationEntry>();
  private readonly roleKeys = new Map<Role, Keypair>();
  private pendingKind: 'settlement' | 'withdrawal' | null = null;

  constructor(
    private readonly backend: SessionBackend,
    private readonly baseReserve: number,
    initialOffer: OfferInput = { profile: 0, buyerPresent: true },
  ) {
    this.offer = { ...initialOffer };
    this.state = initialSnapshot(evaluateOffer(this.offer));
  }

  get snapshot(): SessionSnapshot {
    return this.state;
  }

  get currentOffer(): OfferInput {
    return { ...this.offer };
  }

  get currentIssued(): IssuedCase | undefined {
    return this.issued;
  }

  get currentActors(): ActorSet | undefined {
    return this.actors;
  }

  get currentPrepared(): PreparedSettlement | undefined {
    return this.prepared;
  }

  get signedRoles(): Role[] {
    return [...this.signed.keys()];
  }

  subscribe(listener: (state: SessionSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private dispatch(action: SessionAction): void {
    this.state = reduce(this.state, action);
    for (const listener of this.listeners) listener(this.state);
  }

  updateOffer(input: OfferInput): void {
    if (this.state.phase === 'sending' || this.state.phase === 'confirming' || this.state.phase === 'withdrawing') {
      throw new SessionError('A transaction is already in flight. Check its status before changing terms.');
    }
    this.offer = { ...input };
    this.clearCase();
    this.dispatch({ type: 'offer-changed', quote: evaluateOffer(this.offer) });
  }

  private clearCase(): void {
    this.actors = undefined;
    this.issued = undefined;
    this.prepared = undefined;
    this.preparedWithdrawal = undefined;
    this.signed.clear();
    this.roleKeys.clear();
  }

  private requireActors(): ActorSet {
    if (!this.actors || !this.issued) throw new SessionError('Set up a new case before approving or submitting.');
    return this.actors;
  }

  async issue(): Promise<void> {
    if (!this.state.quote.ok) throw new SessionError('This quote is not eligible for an exchange. Adjust the example first.');
    if (this.state.phase !== 'draft' && this.state.phase !== 'superseded') throw new SessionError('A case already exists. Start a fresh case to change it.');
    this.dispatch({ type: 'issuing' });
    try {
      const host = Keypair.random();
      await this.backend.fundHost(host);
      const actors = await this.backend.createActors(host, {
        buyerStroops: this.state.quote.quote.gaFace,
        upgraderBudgetStroops: this.state.quote.quote.extra,
        baseReserve: this.baseReserve,
      });
      const issued = await this.backend.issue(actors, this.offer.profile);
      const endLedger = (await this.backend.latestLedger()) + 60;
      this.actors = actors;
      this.issued = issued.issued;
      this.roleKeys.set('buyer', actors.buyer);
      this.roleKeys.set('upgrader', actors.upgrader);
      this.roleKeys.set('seller', actors.seller);
      this.dispatch({ type: 'issued', event: issued.issued.event.toString(), endLedger, latestLedger: endLedger - 60 });
    } catch (error) {
      this.dispatch({ type: 'failed', error: safeMessage(error) });
      throw error;
    }
  }

  async prepare(): Promise<void> {
    if (this.state.phase !== 'ready') throw new SessionError('The passes are not ready for approval.');
    const actors = this.requireActors();
    if (!this.issued || !this.state.endLedger) throw new SessionError('The case has no ledger window.');
    this.dispatch({ type: 'preparing' });
    try {
      const prepared = await this.backend.prepareSettlement(this.issued, actors, this.state.endLedger);
      this.prepared = prepared;
      this.signed.clear();
      this.dispatch({ type: 'prepared' });
    } catch (error) {
      this.dispatch({ type: 'failed', error: safeMessage(error) });
      throw error;
    }
  }

  private entryFor(role: Role): xdr.SorobanAuthorizationEntry {
    const prepared = this.prepared;
    if (!prepared) throw new SessionError('No prepared exchange is waiting for approval.');
    const actors = this.requireActors();
    const address = role === 'buyer' ? actors.buyer.publicKey() : role === 'upgrader' ? actors.upgrader.publicKey() : actors.seller.publicKey();
    const entry = prepared.entries.find((candidate) => {
      try { return credentialAddress(candidate) === address; } catch { return false; }
    });
    if (!entry) throw new SessionError(`No ${role} approval was requested for this exchange.`);
    return entry;
  }

  async approve(role: Role): Promise<void> {
    if (this.state.phase !== 'collecting' && this.state.phase !== 'authorized') throw new SessionError('There is no live approval request.');
    if (this.signed.has(role)) return;
    const key = this.roleKeys.get(role);
    if (!key) throw new SessionError('This role is not held in this browser session.');
    const entry = this.entryFor(role);
    const endLedger = this.state.endLedger;
    if (!endLedger) throw new SessionError('The approval window is missing.');
    const signed = await signRoleEntry(entry, key, endLedger, key.publicKey());
    this.signed.set(role, signed);
    this.dispatch({ type: 'approved', role });
  }

  decline(role: Role): void {
    if (this.state.phase !== 'collecting' && this.state.phase !== 'authorized') throw new SessionError('There is no live approval request to decline.');
    this.signed.delete(role);
    this.dispatch({ type: 'declined', role });
  }

  private applySettlementOutcome(outcome: SubmitOutcome): CaseStateView | undefined {
    if (outcome.poll.status === 'SUCCESS') {
      this.dispatch({ type: 'confirming' });
      return undefined;
    }
    return undefined;
  }

  async submit(): Promise<void> {
    if (this.state.phase !== 'authorized') throw new SessionError('All three participants must approve before exchange.');
    const actors = this.requireActors();
    const prepared = this.prepared;
    if (!prepared) throw new SessionError('No prepared exchange was found.');
    const signed = ['buyer', 'upgrader', 'seller'].map((role) => this.signed.get(role as Role)).filter(Boolean) as xdr.SorobanAuthorizationEntry[];
    if (signed.length !== 3) throw new SessionError('An approval is missing.');
    this.pendingKind = 'settlement';
    try {
      const outcome = await this.backend.finalizeSettlement(prepared, signed, actors.host, (hash) => {
        this.dispatch({ type: 'sending', hash });
      });
      if (outcome.poll.status === 'SUCCESS') {
        this.dispatch({ type: 'confirming' });
        const current = this.issued ? await this.backend.readState(this.issued) : undefined;
        this.dispatch({ type: 'confirmed', ledger: outcome.poll.ledger, feeCharged: outcome.poll.feeCharged, current });
      } else if (outcome.poll.status === 'FAILED') {
        const current = this.issued ? await this.backend.readState(this.issued).catch(() => undefined) : undefined;
        this.dispatch({ type: 'failed', error: outcome.error ?? 'The exchange was included but failed. Your passes and sale funds did not move.', hash: outcome.hash, current });
      } else {
        this.dispatch({ type: 'unknown', error: outcome.error ?? 'We can’t confirm the exchange yet. Do not try to pay again.', hash: outcome.hash });
      }
    } catch (error) {
      this.dispatch({ type: 'unknown', error: safeMessage(error) });
      throw error;
    }
  }

  async withdraw(): Promise<void> {
    if (!['ready', 'collecting', 'authorized'].includes(this.state.phase)) {
      throw new SessionError('The VIP offer can only be withdrawn before final settlement.');
    }
    const actors = this.requireActors();
    if (!this.issued) throw new SessionError('No issued VIP offer exists.');
    try {
      const prepared = await this.backend.prepareWithdrawal(this.issued, actors.seller, actors.expense);
      this.preparedWithdrawal = prepared;
      const entry = prepared.entries.find((candidate) => {
        try { return credentialAddress(candidate) === actors.seller.publicKey(); } catch { return false; }
      });
      if (!entry) throw new SessionError('The seller authorization request was missing.');
      const signed = await signRoleEntry(entry, actors.seller, (this.state.endLedger ?? (await this.backend.latestLedger()) + 60), actors.seller.publicKey());
      this.pendingKind = 'withdrawal';
      const outcome = await this.backend.finalizeWithdrawal(prepared, [signed], actors.expense, (hash) => {
        this.dispatch({ type: 'withdrawing', hash });
      });
      if (outcome.poll.status === 'SUCCESS') {
        const current = await this.backend.readState(this.issued);
        this.dispatch({ type: 'withdrawn', current, hash: outcome.hash, ledger: outcome.poll.ledger });
      } else if (outcome.poll.status === 'FAILED') {
        this.dispatch({ type: 'failed', error: 'The withdrawal transaction failed. Check the current VIP owner and offer before trying again.', hash: outcome.hash });
      } else {
        this.dispatch({ type: 'unknown', error: 'We can’t confirm whether the VIP offer was withdrawn yet. Check its status before approving.', hash: outcome.hash });
      }
    } catch (error) {
      this.dispatch({ type: 'unknown', error: safeMessage(error) });
      throw error;
    }
  }

  async checkStatus(): Promise<void> {
    const hash = this.state.hash;
    if (!hash) return;
    try {
      const result = await this.backend.lookup(hash);
      if (result.status === 'SUCCESS') {
        const current = this.issued ? await this.backend.readState(this.issued) : undefined;
        const withdrawalSucceeded = this.pendingKind === 'withdrawal' || (this.state.phase === 'withdrawing' && current?.withdrawn === true);
        if (withdrawalSucceeded) {
          this.dispatch({ type: 'withdrawn', current, hash, ledger: result.ledger });
        } else {
          this.dispatch({ type: 'confirmed', ledger: result.ledger, feeCharged: result.feeCharged, current });
        }
      } else if (result.status === 'FAILED') {
        const current = this.issued ? await this.backend.readState(this.issued).catch(() => undefined) : undefined;
        this.dispatch({ type: 'failed', error: 'The transaction was included but failed. Check current ownership before doing anything else.', hash, current });
      } else {
        this.dispatch({ type: 'unknown', error: 'The transaction is still not confirmed. Do not submit it again.', hash });
      }
    } catch (error) {
      this.dispatch({ type: 'unknown', error: safeMessage(error), hash });
    }
  }

  async refreshLedger(): Promise<number | undefined> {
    try {
      const latest = await this.backend.latestLedger();
      this.state = { ...this.state, latestLedger: latest };
      for (const listener of this.listeners) listener(this.state);
      return latest;
    } catch {
      return undefined;
    }
  }

  async refreshCurrent(): Promise<CaseStateView | undefined> {
    if (!this.issued) return undefined;
    try {
      const current = await this.backend.readState(this.issued);
      this.state = { ...this.state, current };
      for (const listener of this.listeners) listener(this.state);
      return current;
    } catch {
      return undefined;
    }
  }

  reset(): void {
    if (this.state.phase === 'sending' || this.state.phase === 'confirming' || this.state.phase === 'withdrawing') {
      throw new SessionError('A transaction is in flight. Check its status first.');
    }
    this.clearCase();
    this.dispatch({ type: 'offer-changed', quote: evaluateOffer(this.offer) });
  }
}

export function describeOutcome(role: Role, state: SessionSnapshot): string {
  if (role === 'buyer') return state.phase === 'settled' ? 'GA-01 is yours.' : 'GA-01 stays with the upgrader until settlement.';
  if (role === 'seller') return state.phase === 'settled' ? 'VIP-01 moved to the upgrader and you received the net proceeds.' : 'VIP-01 stays yours until settlement.';
  return state.phase === 'settled' ? 'VIP-01 is yours.' : 'GA-01 stays yours until settlement.';
}
