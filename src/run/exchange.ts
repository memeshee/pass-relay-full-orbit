import { Keypair, rpc, Transaction, xdr } from '@stellar/stellar-sdk';
import { encodeArgs, hexToBytes, bytesToHex, type Spec } from '../stellar/codec';
import { buildSourceCall, createActors, issueCase, type ActorSet, type IssuedCase } from '../stellar/issue';
import { fundHostWithRetry, TESTNET } from '../stellar/network';
import { readAccount, readContract, readSacBalance, type NetworkManifest, type ViewResult } from '../stellar/read';
import { assertFeeWithinCap, pollTransaction, replaceAuth, simulateEnforce, simulateRecord, submitOnce, TEST_OPERATION_FEE_CAP, transactionHash, type PollResult } from '../stellar/submit';
import { credentialAddress, signRoleEntry, validateRoleEntries, type CallShape, type RoleGrant } from '../stellar/auth';
import type { CaseStateView } from '../domain/state';

export interface DealArgs {
  event: bigint;
  ga: Uint8Array;
  vip: Uint8Array;
  buyer: string;
  upgrader: string;
  seller: string;
  organizer: string;
  g: bigint;
  v: bigint;
  bid_max: bigint;
  extra_max: bigint;
  seller_min: bigint;
  royalty: number;
  cap_bps: number;
  end: number;
}

export interface Specs {
  office: Spec;
  relay: Spec;
  registry: Spec;
  sac: Spec;
  desk?: Spec;
}

export interface PreparedSettlement {
  tx: Transaction;
  entries: xdr.SorobanAuthorizationEntry[];
  grants: RoleGrant[];
  deal: DealArgs;
  simLedger: number;
}

export interface PreparedWithdrawal {
  tx: Transaction;
  entries: xdr.SorobanAuthorizationEntry[];
  grants: RoleGrant[];
  simLedger: number;
}

export interface SubmitOutcome {
  hash: string;
  sendStatus: string;
  error?: string;
  poll: PollResult;
}

export interface SessionBackend {
  fundHost(host: Keypair): Promise<void>;
  createActors(host: Keypair, funds: { buyerStroops: bigint; upgraderBudgetStroops: bigint; baseReserve: number }): Promise<ActorSet>;
  issue(actors: ActorSet, profile: number): Promise<{ issued: IssuedCase; hash: string; ledger: number; feeCharged: string }>;
  prepareSettlement(issued: IssuedCase, actors: ActorSet, endLedger: number): Promise<PreparedSettlement>;
  finalizeSettlement(prepared: PreparedSettlement, signed: xdr.SorobanAuthorizationEntry[], host: Keypair, onHash?: (hash: string) => void): Promise<SubmitOutcome>;
  prepareWithdrawal(issued: IssuedCase, seller: Keypair, expense: Keypair): Promise<PreparedWithdrawal>;
  finalizeWithdrawal(prepared: PreparedWithdrawal, signed: xdr.SorobanAuthorizationEntry[], expense: Keypair, onHash?: (hash: string) => void): Promise<SubmitOutcome>;
  readState(issued: IssuedCase): Promise<CaseStateView>;
  latestLedger(): Promise<number>;
  lookup(hash: string): Promise<PollResult>;
}

export function buildDealArgs(issued: IssuedCase, end: number): DealArgs {
  const g = issued.ga_face;
  const v = issued.vip_face;
  const rg = (g * BigInt(issued.royalty)) / 10_000n;
  const rv = (v * BigInt(issued.royalty)) / 10_000n;
  const credit = g - rg;
  const net = v - rv;
  return {
    event: issued.event,
    ga: hexToBytes(bytesToHex(issued.ga)),
    vip: hexToBytes(bytesToHex(issued.vip)),
    buyer: issued.buyer,
    upgrader: issued.upgrader,
    seller: issued.seller,
    organizer: issued.organizer,
    g,
    v,
    bid_max: g,
    extra_max: v - credit,
    seller_min: net,
    royalty: issued.royalty,
    cap_bps: issued.cap_bps,
    end,
  };
}

function tokenCall(assetId: string, sacSpec: Spec, from: string, to: string, amount: bigint): CallShape {
  return { contractId: assetId, method: 'transfer', args: encodeArgs(sacSpec, 'transfer', { from, to, amount }) };
}

function ticketCall(registryId: string, registrySpec: Spec, ticket: Uint8Array, to: string): CallShape {
  return { contractId: registryId, method: 'transfer', args: encodeArgs(registrySpec, 'transfer', { ticket_id: ticket, to }) };
}

export function settlementGrants(manifest: NetworkManifest, specs: Specs, deal: DealArgs): RoleGrant[] {
  const root: CallShape = { contractId: manifest.relay.id, method: 'settle', args: encodeArgs(specs.relay, 'settle', { deal }) };
  const rg = (deal.g * BigInt(deal.royalty)) / 10_000n;
  const rv = (deal.v * BigInt(deal.royalty)) / 10_000n;
  const credit = deal.g - rg;
  const net = deal.v - rv;
  const shortfall = net - credit;
  const buyerChildren: CallShape[] = [];
  if (credit > 0n) buyerChildren.push(tokenCall(manifest.asset.id, specs.sac, deal.buyer, deal.seller, credit));
  if (rg > 0n) buyerChildren.push(tokenCall(manifest.asset.id, specs.sac, deal.buyer, deal.organizer, rg));
  const upgraderChildren: CallShape[] = [];
  if (shortfall > 0n) upgraderChildren.push(tokenCall(manifest.asset.id, specs.sac, deal.upgrader, deal.seller, shortfall));
  if (rv > 0n) upgraderChildren.push(tokenCall(manifest.asset.id, specs.sac, deal.upgrader, deal.organizer, rv));
  upgraderChildren.push(ticketCall(manifest.registry.id, specs.registry, deal.ga, deal.buyer));
  const sellerChildren: CallShape[] = [ticketCall(manifest.registry.id, specs.registry, deal.vip, deal.upgrader)];
  return [
    { address: deal.buyer, root, children: buyerChildren },
    { address: deal.upgrader, root, children: upgraderChildren },
    { address: deal.seller, root, children: sellerChildren },
  ];
}

export function withdrawalGrant(manifest: NetworkManifest, specs: Specs, issued: IssuedCase): RoleGrant {
  return {
    address: issued.seller,
    root: { contractId: manifest.office.id, method: 'withdraw', args: encodeArgs(specs.office, 'withdraw', { event: issued.event }) },
    children: [],
  };
}

/** Live shared backend used by the browser session and Node verification runner. */
export class LiveBackend implements SessionBackend {
  private readonly server: rpc.Server;
  private readonly manifest: NetworkManifest;
  private readonly specs: Specs;

  constructor(server: rpc.Server, manifest: NetworkManifest, specs: Specs) {
    this.server = server;
    this.manifest = manifest;
    this.specs = specs;
  }

  async fundHost(host: Keypair): Promise<void> {
    await fundHostWithRetry(this.server, host.publicKey());
  }

  async createActors(host: Keypair, funds: { buyerStroops: bigint; upgraderBudgetStroops: bigint; baseReserve: number }): Promise<ActorSet> {
    return (await createActors(this.server, host, funds)).actors;
  }

  async issue(actors: ActorSet, profile: number): Promise<{ issued: IssuedCase; hash: string; ledger: number; feeCharged: string }> {
    const result = await issueCase(this.server, this.manifest.office.id, this.specs.office, actors, profile);
    return { issued: result.case, hash: result.hash, ledger: result.ledger, feeCharged: result.feeCharged };
  }

  async prepareSettlement(issued: IssuedCase, actors: ActorSet, endLedger: number): Promise<PreparedSettlement> {
    const deal = buildDealArgs(issued, endLedger);
    const tx = await this.buildTx(actors.host, this.specs.relay, this.manifest.relay.id, 'settle', { deal }, endLedger);
    const sim = await simulateRecord(this.server, tx);
    const entries = sim.result?.auth ?? [];
    const grants = settlementGrants(this.manifest, this.specs, deal);
    validateRoleEntries(entries, grants);
    return { tx, entries, grants, deal, simLedger: sim.latestLedger };
  }

  private async buildTx(signer: Keypair, spec: Spec, contractId: string, method: string, args: Record<string, unknown>, endLedger?: number): Promise<Transaction> {
    return buildSourceCall(this.server, signer.publicKey(), spec, contractId, method, args, endLedger);
  }

  private async finalize(tx: Transaction, signed: xdr.SorobanAuthorizationEntry[], signer: Keypair): Promise<Transaction> {
    const withAuth = replaceAuth(tx, signed).build();
    const enforced = await simulateEnforce(this.server, withAuth);
    const assembled = rpc.assembleTransaction(withAuth, enforced).build();
    assertFeeWithinCap(assembled, TEST_OPERATION_FEE_CAP);
    assembled.sign(signer);
    return assembled;
  }

  async finalizeSettlement(prepared: PreparedSettlement, signed: xdr.SorobanAuthorizationEntry[], host: Keypair, onHash?: (hash: string) => void): Promise<SubmitOutcome> {
    const assembled = await this.finalize(prepared.tx, signed, host);
    onHash?.(transactionHash(assembled));
    return this.submitAndPoll(assembled);
  }

  async prepareWithdrawal(issued: IssuedCase, seller: Keypair, expense: Keypair): Promise<PreparedWithdrawal> {
    const tx = await this.buildTx(expense, this.specs.office, this.manifest.office.id, 'withdraw', { event: issued.event });
    const sim = await simulateRecord(this.server, tx);
    const entries = sim.result?.auth ?? [];
    const grant = withdrawalGrant(this.manifest, this.specs, issued);
    validateRoleEntries(entries, [grant]);
    return { tx, entries, grants: [grant], simLedger: sim.latestLedger };
  }

  async finalizeWithdrawal(prepared: PreparedWithdrawal, signed: xdr.SorobanAuthorizationEntry[], expense: Keypair, onHash?: (hash: string) => void): Promise<SubmitOutcome> {
    const assembled = await this.finalize(prepared.tx, signed, expense);
    onHash?.(transactionHash(assembled));
    return this.submitAndPoll(assembled);
  }

  private async submitAndPoll(assembled: Transaction): Promise<SubmitOutcome> {
    const receipt = await submitOnce(this.server, assembled);
    const poll = await pollTransaction(this.server, receipt.hash, { timeoutMs: 60_000 });
    return { hash: receipt.hash, sendStatus: receipt.sendStatus, error: receipt.error, poll };
  }

  async readState(issued: IssuedCase): Promise<CaseStateView> {
    const reader = this.manifest.deployerPublicKey;
    const [ga, vip, withdrawn, receipt] = await Promise.all([
      readContract<Record<string, unknown>>(this.server, this.specs.registry, this.manifest.registry.id, 'get_ticket', { ticket_id: issued.ga }, reader),
      readContract<Record<string, unknown>>(this.server, this.specs.registry, this.manifest.registry.id, 'get_ticket', { ticket_id: issued.vip }, reader),
      readContract<boolean>(this.server, this.specs.office, this.manifest.office.id, 'withdrawn', { event: issued.event }, reader),
      readContract<unknown>(this.server, this.specs.relay, this.manifest.relay.id, 'receipt', { event: issued.event }, reader),
    ]);
    // Issuer eligibility includes current owner, status and the full time window.
    const [gaValid, vipValid] = await Promise.all([
      readContract<boolean>(this.server, this.specs.office, this.manifest.office.id, 'eligible', { event: issued.event, ticket: issued.ga, holder: String(ga.value.owner) }, reader),
      readContract<boolean>(this.server, this.specs.office, this.manifest.office.id, 'eligible', { event: issued.event, ticket: issued.vip, holder: String(vip.value.owner) }, reader),
    ]);
    const balances: CaseStateView['balances'] = {};
    for (const [name, address] of Object.entries({ buyer: issued.buyer, upgrader: issued.upgrader, seller: issued.seller, organizer: issued.organizer })) {
      balances[name] = { sac: await readSacBalance(this.server, reader, this.manifest.asset.id, address), native: await readAccount(this.server, address) };
    }
    return {
      tickets: { ga: ga.value, vip: vip.value },
      validity: { ga: gaValid.value, vip: vipValid.value },
      withdrawn: withdrawn.value,
      receipt: receipt.value,
      balances,
      readLedgers: { ga: ga.ledger, vip: vip.ledger, withdrawn: withdrawn.ledger, receipt: receipt.ledger },
    };
  }

  async latestLedger(): Promise<number> {
    return (await this.server.getLatestLedger()).sequence;
  }

  async lookup(hash: string): Promise<PollResult> {
    return pollTransaction(this.server, hash, { timeoutMs: 0 });
  }
}

export function signEntryForRole(entry: xdr.SorobanAuthorizationEntry, key: Keypair, endLedger: number): Promise<xdr.SorobanAuthorizationEntry> {
  return signRoleEntry(entry, key, endLedger, credentialAddress(entry));
}
