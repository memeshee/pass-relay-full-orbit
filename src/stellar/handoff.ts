import { Address, Keypair, Operation, rpc, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { bytesToHex, decodeResult, encodeArgs, hexToBytes, type Spec } from './codec';
import { credentialAddress, entrySigned, signRoleEntry, validateRoleEntries, type RoleGrant } from './auth';
import { buildSourceCall, sendSourceCall, stroopsToXlm, type IssuedCase } from './issue';
import { fundHostWithRetry, getAccountWithRetry, TESTNET } from './network';
import type { NetworkManifest } from './read';
import { assertFeeWithinCap, replaceAuth, simulateEnforce, simulateRecord, submitWithRetry, TEST_OPERATION_FEE_CAP, type PollResult } from './submit';
import { buildDealArgs, settlementGrants, withdrawalGrant, type DealArgs, type Specs } from '../run/exchange';
import { defaultTermsFor, profileFor } from '../domain/match';

export type HandoffRole = 'buyer' | 'seller';
export const MAX_HANDOFF_BYTES = 24 * 1024;

export interface DealJson {
  event: string;
  ga: string;
  vip: string;
  buyer: string;
  upgrader: string;
  seller: string;
  organizer: string;
  g: string;
  v: string;
  bid_max: string;
  extra_max: string;
  seller_min: string;
  royalty: number;
  cap_bps: number;
  end: number;
}

export interface HandoffRequest {
  version: 1;
  kind: 'request';
  network: 'testnet';
  relay: string;
  role: HandoffRole;
  deal: DealJson;
  entry: string;
}

export interface HandoffApproval {
  version: 1;
  kind: 'approval';
  network: 'testnet';
  relay: string;
  role: HandoffRole;
  deal: DealJson;
  entry: string;
}

export class HandoffError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HandoffError';
  }
}

const DEAL_KEYS = ['event', 'ga', 'vip', 'buyer', 'upgrader', 'seller', 'organizer', 'g', 'v', 'bid_max', 'extra_max', 'seller_min', 'royalty', 'cap_bps', 'end'];
const REQUEST_KEYS = ['version', 'kind', 'network', 'relay', 'role', 'deal', 'entry'];

export function dealToJson(deal: DealArgs): DealJson {
  return {
    event: deal.event.toString(), ga: bytesToHex(deal.ga), vip: bytesToHex(deal.vip),
    buyer: deal.buyer, upgrader: deal.upgrader, seller: deal.seller, organizer: deal.organizer,
    g: deal.g.toString(), v: deal.v.toString(), bid_max: deal.bid_max.toString(), extra_max: deal.extra_max.toString(), seller_min: deal.seller_min.toString(),
    royalty: deal.royalty, cap_bps: deal.cap_bps, end: deal.end,
  };
}

function requireKeys(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HandoffError('The file is not a JSON object.');
  const actual = Object.keys(value as Record<string, unknown>);
  if (actual.length !== keys.length || actual.some((key) => !keys.includes(key))) throw new HandoffError('The file has unexpected or missing fields.');
  return value as Record<string, unknown>;
}

function requireInteger(value: unknown, label: string, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > max) throw new HandoffError(`Invalid ${label}.`);
  return value;
}

function requireAtomic(value: unknown, label: string): bigint {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,38})$/.test(value)) throw new HandoffError(`Invalid ${label}.`);
  return BigInt(value);
}

function requireHex32(value: unknown, label: string): Uint8Array {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) throw new HandoffError(`Invalid ${label}.`);
  return hexToBytes(value);
}

function requireAddress(value: unknown, label: string, prefix: 'G' | 'C' = 'G'): string {
  if (typeof value !== 'string' || !value.startsWith(prefix)) throw new HandoffError(`Invalid ${label}.`);
  try {
    Address.fromString(value);
  } catch {
    throw new HandoffError(`Invalid ${label}.`);
  }
  return value;
}

export function reviveDeal(raw: unknown): DealArgs {
  const d = requireKeys(raw, DEAL_KEYS);
  const g = requireAtomic(d.g, 'GA price');
  const v = requireAtomic(d.v, 'VIP price');
  const royalty = requireInteger(d.royalty, 'royalty', 10_000);
  const capBps = requireInteger(d.cap_bps, 'resale cap', 10_000);
  const end = requireInteger(d.end, 'end ledger', 4_294_967_295);
  if (g <= 0n || v <= g || capBps === 0) throw new HandoffError('The deal prices or policy are invalid.');
  return {
    event: requireAtomic(d.event, 'event id'),
    ga: requireHex32(d.ga, 'GA ticket id'),
    vip: requireHex32(d.vip, 'VIP ticket id'),
    buyer: requireAddress(d.buyer, 'buyer'),
    upgrader: requireAddress(d.upgrader, 'upgrader'),
    seller: requireAddress(d.seller, 'seller'),
    organizer: requireAddress(d.organizer, 'organizer'),
    g, v,
    bid_max: requireAtomic(d.bid_max, 'buyer maximum'),
    extra_max: requireAtomic(d.extra_max, 'upgrader cap'),
    seller_min: requireAtomic(d.seller_min, 'seller minimum'),
    royalty, cap_bps: capBps, end,
  };
}

export function sameDeal(a: DealJson, b: DealJson): boolean {
  return DEAL_KEYS.every((key) => a[key as keyof DealJson] === b[key as keyof DealJson]);
}

function roleGrant(manifest: NetworkManifest, specs: Specs, role: HandoffRole, deal: DealArgs): RoleGrant {
  const grants = settlementGrants(manifest, specs, deal);
  const address = role === 'buyer' ? deal.buyer : deal.seller;
  const grant = grants.find((item) => item.address === address);
  if (!grant) throw new HandoffError('The role is not part of this agreement.');
  return grant;
}

function parseEntry(entryText: unknown): xdr.SorobanAuthorizationEntry {
  if (typeof entryText !== 'string' || entryText.length === 0 || entryText.length > 12_000) throw new HandoffError('Invalid approval entry.');
  try {
    return xdr.SorobanAuthorizationEntry.fromXdr(entryText, 'base64');
  } catch {
    throw new HandoffError('The approval entry is not valid Soroban authorization XDR.');
  }
}

export function parseRequest(text: string, manifest: NetworkManifest, specs: Specs, expectedAddress?: string, expectedRole?: HandoffRole): { request: HandoffRequest; deal: DealArgs; entry: xdr.SorobanAuthorizationEntry; address: string } {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > MAX_HANDOFF_BYTES) throw new HandoffError('The request file is too large.');
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new HandoffError('The request file is not valid JSON.'); }
  const r = requireKeys(raw, REQUEST_KEYS);
  if (r.version !== 1 || r.kind !== 'request' || r.network !== 'testnet') throw new HandoffError('Unsupported request file version or network.');
  if (r.relay !== manifest.relay.id) throw new HandoffError('The request names a different Relay contract.');
  if (r.role !== 'buyer' && r.role !== 'seller') throw new HandoffError('Unsupported participant role.');
  if (expectedRole && r.role !== expectedRole) throw new HandoffError(`This request is for the ${String(r.role)}, not the ${expectedRole}.`);
  const dealJson = r.deal as DealJson;
  const deal = reviveDeal(dealJson);
  const entry = parseEntry(r.entry);
  const grant = roleGrant(manifest, specs, r.role, deal);
  let byAddress;
  try {
    byAddress = validateRoleEntries([entry], [grant]);
  } catch (error) {
    throw new HandoffError(error instanceof Error ? error.message : 'The request actions do not match the agreement.');
  }
  const address = credentialAddress(entry);
  if (expectedAddress && address !== expectedAddress) throw new HandoffError('This request belongs to a different temporary account. Keep the tab open that created your account.');
  return { request: { version: 1, kind: 'request', network: 'testnet', relay: manifest.relay.id, role: r.role, deal: dealJson, entry: r.entry as string }, deal, entry, address };
}

export function makeRequest(manifest: NetworkManifest, specs: Specs, role: HandoffRole, deal: DealArgs, entry: xdr.SorobanAuthorizationEntry): HandoffRequest {
  const grant = roleGrant(manifest, specs, role, deal);
  try { validateRoleEntries([entry], [grant]); } catch (error) { throw new HandoffError(error instanceof Error ? error.message : 'Invalid request actions.'); }
  return { version: 1, kind: 'request', network: 'testnet', relay: manifest.relay.id, role, deal: dealToJson(deal), entry: entry.toXdr('base64') };
}

export function makeApproval(request: HandoffRequest, signed: xdr.SorobanAuthorizationEntry, manifest: NetworkManifest, specs: Specs): HandoffApproval {
  const parsed = parseRequest(JSON.stringify(request), manifest, specs);
  if (!entrySigned(signed)) throw new HandoffError('Refusing to export an unsigned approval.');
  const grant = roleGrant(manifest, specs, request.role, parsed.deal);
  try { validateRoleEntries([signed], [grant]); } catch (error) { throw new HandoffError(error instanceof Error ? error.message : 'The signed approval does not match the request.'); }
  if (credentialAddress(signed) !== parsed.address) throw new HandoffError('The signed approval belongs to a different account.');
  return { version: 1, kind: 'approval', network: 'testnet', relay: manifest.relay.id, role: request.role, deal: request.deal, entry: signed.toXdr('base64') };
}

export function parseApproval(text: string, request: HandoffRequest, manifest: NetworkManifest, specs: Specs): { entry: xdr.SorobanAuthorizationEntry; address: string } {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > MAX_HANDOFF_BYTES) throw new HandoffError('The approval file is too large.');
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new HandoffError('The approval file is not valid JSON.'); }
  const a = requireKeys(raw, REQUEST_KEYS);
  if (a.version !== 1 || a.kind !== 'approval' || a.network !== 'testnet') throw new HandoffError('Unsupported approval file version or network.');
  if (a.relay !== manifest.relay.id || a.relay !== request.relay) throw new HandoffError('The approval names a different Relay contract.');
  if (a.role !== request.role) throw new HandoffError('The approval is for a different role.');
  if (!sameDeal(a.deal as DealJson, request.deal)) throw new HandoffError('The approval is for different terms. Request fresh approvals.');
  const parsedRequest = parseRequest(JSON.stringify(request), manifest, specs);
  const entry = parseEntry(a.entry);
  if (!entrySigned(entry)) throw new HandoffError('The approval is unsigned.');
  if (credentialAddress(entry) !== parsedRequest.address) throw new HandoffError('The approval belongs to a different account than the request.');
  const grant = roleGrant(manifest, specs, request.role, parsedRequest.deal);
  try { validateRoleEntries([entry], [grant]); } catch (error) { throw new HandoffError(error instanceof Error ? error.message : 'The approval actions do not match the request.'); }
  return { entry, address: parsedRequest.address };
}

export interface HostCase {
  host: Keypair;
  upgrader: Keypair;
  organizer: Keypair;
  expense: Keypair;
  buyerAddress: string;
  sellerAddress: string;
  issued: IssuedCase;
  fundingHash: string;
  issueHash: string;
}

export async function createExternalCase(
  server: rpc.Server,
  manifest: NetworkManifest,
  specs: Specs,
  profile: number,
  buyerAddress: string,
  sellerAddress: string,
  baseReserve: number,
  buyerBudget?: bigint,
  upgraderBudget?: bigint,
): Promise<HostCase> {
  if (![0, 1, 2].includes(profile)) throw new HandoffError('This profile is unavailable for a fresh exchange. Choose no royalty, 5% royalty or the independent price example.');
  requireAddress(buyerAddress, 'buyer address');
  requireAddress(sellerAddress, 'seller address');
  const defaults = defaultTermsFor(profileFor(profile));
  const buyerFunding = buyerBudget ?? defaults.buyerBudget;
  const upgraderFunding = upgraderBudget ?? defaults.upgraderBudget;
  if (buyerAddress === sellerAddress) throw new HandoffError('Buyer and seller must be different temporary accounts.');
  const host = Keypair.random();
  const upgrader = Keypair.random();
  const organizer = Keypair.random();
  const expense = Keypair.random();
  for (const [label, address] of [['buyer', buyerAddress], ['seller', sellerAddress]] as const) {
    try {
      await getAccountWithRetry(server, address, 1);
      throw new HandoffError(`The ${label} address already exists. Each guest must create a fresh temporary account in a new tab.`);
    } catch (error) {
      if (error instanceof HandoffError) throw error;
      // absent as required
    }
  }
  await fundHostWithRetry(server, host.publicKey());
  const base = BigInt(2 * baseReserve);
  const account = await getAccountWithRetry(server, host.publicKey());
  const now = Math.floor(Date.now() / 1000);
  const builder = new TransactionBuilder(account, { fee: '10000', networkPassphrase: TESTNET.passphrase }).setTimebounds(now - 5, now + 90);
  for (const [destination, stroops] of [
    [buyerAddress, base + buyerFunding], [sellerAddress, base], [upgrader.publicKey(), base + upgraderFunding], [organizer.publicKey(), base], [expense.publicKey(), base + 50_000_000n],
  ] as const) {
    builder.addOperation(Operation.createAccount({ destination, startingBalance: stroopsToXlm(stroops) }));
  }
  const funding = builder.build();
  funding.sign(host);
  const funded = await submitWithRetry(server, funding);
  if (funded.poll.status !== 'SUCCESS') throw new HandoffError('Funding the three-browser case did not confirm.');
  const issuedResult = await sendSourceCall(server, host, specs.office, manifest.office.id, 'issue', {
    host: host.publicKey(), buyer: buyerAddress, upgrader: upgrader.publicKey(), seller: sellerAddress, organizer: organizer.publicKey(), profile,
  });
  if (!issuedResult.retval) throw new HandoffError('Issuer returned no case.');
  const issued = decodeResult(specs.office, 'issue', issuedResult.retval as xdr.ScVal) as IssuedCase;
  return { host, upgrader, organizer, expense, buyerAddress, sellerAddress, issued, fundingHash: funded.receipt.hash, issueHash: issuedResult.hash };
}

export interface PreparedHost {
  tx: import('@stellar/stellar-sdk').Transaction;
  deal: DealArgs;
  grants: RoleGrant[];
  requests: Record<HandoffRole, HandoffRequest>;
  upgraderEntry: xdr.SorobanAuthorizationEntry;
  simLedger: number;
}

export async function prepareHostSettlement(server: rpc.Server, manifest: NetworkManifest, specs: Specs, hostCase: HostCase, endLedger: number): Promise<PreparedHost> {
  const deal = buildDealArgs(hostCase.issued, endLedger);
  const tx = await buildSourceCall(server, hostCase.host.publicKey(), specs.relay, manifest.relay.id, 'settle', { deal }, endLedger, 900);
  const sim = await simulateRecord(server, tx);
  const entries = sim.result?.auth ?? [];
  const grants = settlementGrants(manifest, specs, deal);
  const byAddress = validateRoleEntries(entries, grants);
  const buyerEntry = byAddress.get(hostCase.buyerAddress);
  const sellerEntry = byAddress.get(hostCase.sellerAddress);
  const upgraderEntry = byAddress.get(hostCase.upgrader.publicKey());
  if (!buyerEntry || !sellerEntry || !upgraderEntry) throw new HandoffError('The simulation did not request all three participants.');
  const signedUpgrader = await signRoleEntry(upgraderEntry, hostCase.upgrader, endLedger, hostCase.upgrader.publicKey());
  return {
    tx, deal, grants,
    requests: { buyer: makeRequest(manifest, specs, 'buyer', deal, buyerEntry), seller: makeRequest(manifest, specs, 'seller', deal, sellerEntry) },
    upgraderEntry: signedUpgrader,
    simLedger: sim.latestLedger,
  };
}

export async function completeHostSettlement(server: rpc.Server, manifest: NetworkManifest, specs: Specs, prepared: PreparedHost, buyerApprovalText: string, sellerApprovalText: string, host: Keypair): Promise<{ hash: string; sendStatus: string; error?: string; poll: PollResult }> {
  const buyer = parseApproval(buyerApprovalText, prepared.requests.buyer, manifest, specs);
  const seller = parseApproval(sellerApprovalText, prepared.requests.seller, manifest, specs);
  const entries = [buyer.entry, prepared.upgraderEntry, seller.entry];
  validateRoleEntries(entries, prepared.grants);
  for (const entry of entries) if (!entrySigned(entry)) throw new HandoffError('An approval is unsigned.');
  const withAuth = replaceAuth(prepared.tx, entries).build();
  const enforced = await simulateEnforce(server, withAuth);
  const assembled = rpc.assembleTransaction(withAuth, enforced).build();
  assertFeeWithinCap(assembled, TEST_OPERATION_FEE_CAP);
  assembled.sign(host);
  const { receipt, poll } = await submitWithRetry(server, assembled);
  return { hash: receipt.hash, sendStatus: receipt.sendStatus, error: receipt.error, poll };
}

export async function approveGuestRequest(requestText: string, keypair: Keypair, manifest: NetworkManifest, specs: Specs, expectedRole?: HandoffRole): Promise<{ approval: HandoffApproval; request: HandoffRequest; deal: DealArgs }> {
  const parsed = parseRequest(requestText, manifest, specs, keypair.publicKey(), expectedRole);
  const signed = await signRoleEntry(parsed.entry, keypair, parsed.deal.end, keypair.publicKey());
  return { approval: makeApproval(parsed.request, signed, manifest, specs), request: parsed.request, deal: parsed.deal };
}

export async function withdrawGuestOffer(server: rpc.Server, manifest: NetworkManifest, specs: Specs, seller: Keypair, event: bigint, endLedger: number): Promise<{ hash: string; poll: PollResult }> {
  const expense = Keypair.random();
  await fundHostWithRetry(server, expense.publicKey());
  const tx = await buildSourceCall(server, expense.publicKey(), specs.office, manifest.office.id, 'withdraw', { event });
  const sim = await simulateRecord(server, tx);
  const entries = sim.result?.auth ?? [];
  const grant = withdrawalGrant(manifest, specs, { event, seller: seller.publicKey() } as unknown as IssuedCase);
  const byAddress = validateRoleEntries(entries, [grant]);
  const entry = byAddress.get(seller.publicKey());
  if (!entry) throw new HandoffError('Seller authorization was not requested.');
  const signed = await signRoleEntry(entry, seller, endLedger, seller.publicKey());
  const withAuth = replaceAuth(tx, [signed]).build();
  const enforced = await simulateEnforce(server, withAuth);
  const assembled = rpc.assembleTransaction(withAuth, enforced).build();
  assertFeeWithinCap(assembled, TEST_OPERATION_FEE_CAP);
  assembled.sign(expense);
  const { receipt, poll } = await submitWithRetry(server, assembled);
  return { hash: receipt.hash, poll };
}
