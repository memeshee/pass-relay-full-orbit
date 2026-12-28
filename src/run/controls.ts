import { Keypair, rpc, Transaction, xdr } from '@stellar/stellar-sdk';
import type { Spec } from '../stellar/codec';
import { encodeArgs } from '../stellar/codec';
import { credentialAddress, signRoleEntry, validateRoleEntries, type CallShape, type RoleGrant } from '../stellar/auth';
import { buildSourceCall, type ActorSet, type IssuedCase } from '../stellar/issue';
import { TESTNET } from '../stellar/network';
import type { NetworkManifest } from '../stellar/read';
import { assertFeeWithinCap, pollTransaction, replaceAuth, simulateEnforce, simulateRecord, submitOnce, TEST_OPERATION_FEE_CAP, type PollResult } from '../stellar/submit';
import { buildDealArgs, type DealArgs, type Specs } from './exchange';

export interface ControlSpecs extends Specs {
  desk: Spec;
}

export type ControlMethod = 'sell_ga' | 'sell_vip' | 'reserve' | 'buy_held' | 'swap';

export interface PreparedControl {
  method: ControlMethod;
  tx: Transaction;
  entries: xdr.SorobanAuthorizationEntry[];
  grants: RoleGrant[];
  deal: DealArgs;
  simLedger: number;
}

function tokenCall(manifest: NetworkManifest, specs: ControlSpecs, from: string, to: string, amount: bigint): CallShape {
  return { contractId: manifest.asset.id, method: 'transfer', args: encodeArgs(specs.sac, 'transfer', { from, to, amount }) };
}

function ticketCall(manifest: NetworkManifest, specs: ControlSpecs, ticket: Uint8Array, to: string): CallShape {
  return { contractId: manifest.registry.id, method: 'transfer', args: encodeArgs(specs.registry, 'transfer', { ticket_id: ticket, to }) };
}

export function controlGrants(manifest: NetworkManifest, specs: ControlSpecs, method: ControlMethod, deal: DealArgs): RoleGrant[] {
  if (!manifest.desk) throw new Error('The comparison Desk is not deployed in this manifest.');
  const root: CallShape = { contractId: manifest.desk.id, method, args: encodeArgs(specs.desk, method, { deal }) };
  const rg = (deal.g * BigInt(deal.royalty)) / 10_000n;
  const rv = (deal.v * BigInt(deal.royalty)) / 10_000n;
  const credit = deal.g - rg;
  const net = deal.v - rv;
  const extra = deal.v - credit;
  const buyer = (children: CallShape[]): RoleGrant => ({ address: deal.buyer, root, children });
  const upgrader = (children: CallShape[]): RoleGrant => ({ address: deal.upgrader, root, children });
  const seller = (children: CallShape[]): RoleGrant => ({ address: deal.seller, root, children });
  if (method === 'sell_ga') {
    const b: CallShape[] = [tokenCall(manifest, specs, deal.buyer, deal.upgrader, credit)];
    if (rg > 0n) b.push(tokenCall(manifest, specs, deal.buyer, deal.organizer, rg));
    return [buyer(b), upgrader([ticketCall(manifest, specs, deal.ga, deal.buyer)])];
  }
  if (method === 'sell_vip') {
    const u: CallShape[] = [tokenCall(manifest, specs, deal.upgrader, deal.seller, net)];
    if (rv > 0n) u.push(tokenCall(manifest, specs, deal.upgrader, deal.organizer, rv));
    return [upgrader(u), seller([ticketCall(manifest, specs, deal.vip, deal.upgrader)])];
  }
  if (method === 'reserve') {
    return [seller([ticketCall(manifest, specs, deal.vip, manifest.desk.id)]), upgrader([])];
  }
  if (method === 'buy_held') {
    const u: CallShape[] = [tokenCall(manifest, specs, deal.upgrader, deal.seller, net)];
    if (rv > 0n) u.push(tokenCall(manifest, specs, deal.upgrader, deal.organizer, rv));
    return [upgrader(u)];
  }
  // reciprocal swap, profile 0 only
  return [
    upgrader([tokenCall(manifest, specs, deal.upgrader, deal.seller, extra), ticketCall(manifest, specs, deal.ga, deal.seller)]),
    seller([ticketCall(manifest, specs, deal.vip, deal.upgrader)]),
  ];
}

export async function prepareControl(
  server: rpc.Server,
  manifest: NetworkManifest,
  specs: ControlSpecs,
  method: ControlMethod,
  issued: IssuedCase,
  actors: ActorSet,
  endLedger: number,
): Promise<PreparedControl> {
  if (!manifest.desk) throw new Error('The comparison Desk is not deployed in this manifest.');
  const deal = buildDealArgs(issued, endLedger);
  const tx = await buildSourceCall(server, actors.host.publicKey(), specs.desk, manifest.desk.id, method, { deal }, endLedger);
  const sim = await simulateRecord(server, tx);
  const entries = sim.result?.auth ?? [];
  const grants = controlGrants(manifest, specs, method, deal);
  let byAddress;
  try {
    byAddress = validateRoleEntries(entries, grants);
  } catch (error) {
    throw new Error(`${(error as Error).message} Control ${method} tree mismatch.`);
  }
  const keys: Record<string, Keypair> = {
    [actors.buyer.publicKey()]: actors.buyer,
    [actors.upgrader.publicKey()]: actors.upgrader,
    [actors.seller.publicKey()]: actors.seller,
  };
  const signed: xdr.SorobanAuthorizationEntry[] = [];
  for (const [address, entry] of byAddress) {
    const signer = keys[address];
    if (!signer) throw new Error('Unexpected control signer.');
    signed.push(await signRoleEntry(entry, signer, endLedger, address));
  }
  const withAuth = replaceAuth(tx, signed).build();
  const enforced = await simulateEnforce(server, withAuth);
  const assembled = rpc.assembleTransaction(withAuth, enforced).build();
  assertFeeWithinCap(assembled, TEST_OPERATION_FEE_CAP);
  assembled.sign(actors.host);
  return { method, tx: assembled, entries: signed, grants, deal, simLedger: sim.latestLedger };
}

export async function sendControl(server: rpc.Server, prepared: PreparedControl): Promise<{ hash: string; sendStatus: string; error?: string; poll: PollResult }> {
  const receipt = await submitOnce(server, prepared.tx);
  const poll = await pollTransaction(server, receipt.hash, { timeoutMs: 60_000 });
  return { hash: receipt.hash, sendStatus: receipt.sendStatus, error: receipt.error, poll };
}

/** Prepare Office.withdraw with seller auth and the separate expense payer as transaction source. */
export async function prepareWithdraw(
  server: rpc.Server,
  manifest: NetworkManifest,
  specs: ControlSpecs,
  issued: IssuedCase,
  actors: ActorSet,
  endLedger: number,
): Promise<Transaction> {
  const tx = await buildSourceCall(server, actors.expense.publicKey(), specs.office, manifest.office.id, 'withdraw', { event: issued.event });
  const sim = await simulateRecord(server, tx);
  const entries = sim.result?.auth ?? [];
  const grant: RoleGrant = {
    address: issued.seller,
    root: { contractId: manifest.office.id, method: 'withdraw', args: encodeArgs(specs.office, 'withdraw', { event: issued.event }) },
    children: [],
  };
  let byAddress;
  try {
    byAddress = validateRoleEntries(entries, [grant]);
  } catch (error) {
    throw new Error(`${(error as Error).message} Withdrawal tree mismatch.`);
  }
  const entry = byAddress.get(issued.seller);
  if (!entry) throw new Error('Withdrawal seller authorization missing.');
  const signed = await signRoleEntry(entry, actors.seller, endLedger, issued.seller);
  const withAuth = replaceAuth(tx, [signed]).build();
  const enforced = await simulateEnforce(server, withAuth);
  const assembled = rpc.assembleTransaction(withAuth, enforced).build();
  assertFeeWithinCap(assembled, TEST_OPERATION_FEE_CAP);
  assembled.sign(actors.expense);
  return assembled;
}
