import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import {
  Address,
  Asset,
  contract,
  Keypair,
  rpc,
  Transaction,
  xdr,
} from '@stellar/stellar-sdk';
import { assertNetwork, TESTNET } from '../src/stellar/network';
import {
  ApprovalMismatch,
  credentialAddress,
  signRoleEntry,
  validateRoleEntries,
  type CallShape,
  type RoleGrant,
} from '../src/stellar/auth';
import { encodeArgs, hexToBytes, loadSpec, bytesToHex, type Spec } from '../src/stellar/codec';
import { assertFeeWithinCap, pollTransaction, replaceAuth, simulateEnforce, simulateRecord, submitOnce, TEST_OPERATION_FEE_CAP } from '../src/stellar/submit';
import { buildSourceCall, createActors, issueCase, type ActorSet, type IssuedCase } from '../src/stellar/issue';
import { manifestFromJson, readAccount, readContract, readSacBalance, type NetworkManifest } from '../src/stellar/read';

const OFFICE_WASM = 'target/wasm32v1-none/release/office.wasm';
const RELAY_WASM = 'target/wasm32v1-none/release/relay.wasm';
const REGISTRY_WASM = 'vendor/tickie/registry.wasm';
const BPS = 10_000n;

interface DealArgs {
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

function jsonSafe(value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Uint8Array) return bytesToHex(value);
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = jsonSafe(v);
    return out;
  }
  return value;
}

function dealArgs(issued: IssuedCase, end: number): DealArgs {
  const g = issued.ga_face;
  const v = issued.vip_face;
  const rg = (g * BigInt(issued.royalty)) / BPS;
  const rv = (v * BigInt(issued.royalty)) / BPS;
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

function grantsFor(
  relayId: string,
  assetId: string,
  registryId: string,
  relaySpec: Spec,
  sacSpec: Spec,
  registrySpec: Spec,
  issued: IssuedCase,
  deal: DealArgs,
): RoleGrant[] {
  const root: CallShape = { contractId: relayId, method: 'settle', args: encodeArgs(relaySpec, 'settle', { deal }) };
  const rg = (deal.g * BigInt(deal.royalty)) / BPS;
  const rv = (deal.v * BigInt(deal.royalty)) / BPS;
  const credit = deal.g - rg;
  const net = deal.v - rv;
  const shortfall = net - credit;
  const buyerChildren: CallShape[] = [];
  if (credit > 0n) buyerChildren.push(tokenCall(assetId, sacSpec, deal.buyer, deal.seller, credit));
  if (rg > 0n) buyerChildren.push(tokenCall(assetId, sacSpec, deal.buyer, deal.organizer, rg));
  const upgraderChildren: CallShape[] = [];
  if (shortfall > 0n) upgraderChildren.push(tokenCall(assetId, sacSpec, deal.upgrader, deal.seller, shortfall));
  if (rv > 0n) upgraderChildren.push(tokenCall(assetId, sacSpec, deal.upgrader, deal.organizer, rv));
  upgraderChildren.push(ticketCall(registryId, registrySpec, deal.ga, deal.buyer));
  const sellerChildren: CallShape[] = [ticketCall(registryId, registrySpec, deal.vip, deal.upgrader)];
  return [
    { address: issued.buyer, root, children: buyerChildren },
    { address: issued.upgrader, root, children: upgraderChildren },
    { address: issued.seller, root, children: sellerChildren },
  ];
}

function shapeSummary(invocation: xdr.SorobanAuthorizedInvocation): unknown {
  const fn = invocation.function;
  if (fn.type !== 'sorobanAuthorizedFunctionTypeContractFn') return { type: fn.type };
  return {
    contract: Address.fromScAddress(fn.contractFn.contractAddress).toString(),
    method: fn.contractFn.functionName.toString(),
    args: fn.contractFn.args.length,
    children: invocation.subInvocations.map(shapeSummary),
  };
}

async function prepareSettlement(
  server: rpc.Server,
  manifest: NetworkManifest,
  relaySpec: Spec,
  sacSpec: Spec,
  registrySpec: Spec,
  issued: IssuedCase,
  actors: ActorSet,
  end: number,
): Promise<{ prepared: Transaction; simLedger: number; grants: RoleGrant[]; preview: unknown }> {
  const deal = dealArgs(issued, end);
  const tx = await buildSourceCall(server, actors.host.publicKey(), relaySpec, manifest.relay.id, 'settle', { deal }, end);
  const sim = await simulateRecord(server, tx);
  const entries = sim.result?.auth ?? [];
  const grants = grantsFor(manifest.relay.id, manifest.asset.id, manifest.registry.id, relaySpec, sacSpec, registrySpec, issued, deal);
  let byAddress;
  try {
    byAddress = validateRoleEntries(entries, grants);
  } catch (error) {
    const detail = entries.map((entry) => {
      let address = 'unsupported';
      try { address = credentialAddress(entry); } catch { /* diagnostic only */ }
      return { address, invocation: shapeSummary(entry.rootInvocation) };
    });
    throw new Error(`${(error as Error).message} Observed tree: ${JSON.stringify(detail)}`);
  }
  const keys: Record<string, Keypair> = {
    [actors.buyer.publicKey()]: actors.buyer,
    [actors.upgrader.publicKey()]: actors.upgrader,
    [actors.seller.publicKey()]: actors.seller,
  };
  const signed = [];
  for (const [address, entry] of byAddress) {
    const signer = keys[address];
    if (!signer) throw new Error('Unexpected signer in role map.');
    signed.push(await signRoleEntry(entry, signer, end, address));
  }
  const withAuth = replaceAuth(tx, signed).build();
  const enforced = await simulateEnforce(server, withAuth);
  const assembled = rpc.assembleTransaction(withAuth, enforced).build();
  assertFeeWithinCap(assembled, TEST_OPERATION_FEE_CAP);
  return { prepared: assembled, simLedger: sim.latestLedger, grants, preview: { signerCount: signed.length, entryAddresses: [...byAddress.keys()] } };
}

async function prepareWithdrawal(
  server: rpc.Server,
  manifest: NetworkManifest,
  officeSpec: Spec,
  issued: IssuedCase,
  actors: ActorSet,
  end: number,
): Promise<Transaction> {
  const tx = await buildSourceCall(server, actors.expense.publicKey(), officeSpec, manifest.office.id, 'withdraw', { event: issued.event });
  const sim = await simulateRecord(server, tx);
  const entries = sim.result?.auth ?? [];
  const root: CallShape = { contractId: manifest.office.id, method: 'withdraw', args: encodeArgs(officeSpec, 'withdraw', { event: issued.event }) };
  const grant: RoleGrant = { address: issued.seller, root, children: [] };
  let byAddress;
  try {
    byAddress = validateRoleEntries(entries, [grant]);
  } catch (error) {
    throw new Error(`${(error as Error).message} Observed withdrawal tree: ${JSON.stringify(entries.map((e) => shapeSummary(e.rootInvocation)))}`);
  }
  const entry = byAddress.get(issued.seller);
  if (!entry) throw new Error('Withdrawal seller authorization missing.');
  const signed = await signRoleEntry(entry, actors.seller, end, issued.seller);
  const withAuth = replaceAuth(tx, [signed]).build();
  const enforced = await simulateEnforce(server, withAuth);
  const assembled = rpc.assembleTransaction(withAuth, enforced).build();
  assertFeeWithinCap(assembled, TEST_OPERATION_FEE_CAP);
  assembled.sign(actors.expense);
  return assembled;
}

async function txEvidence(server: rpc.Server, hash: string) {
  const record = await server.getTransaction(hash);
  const anyRecord = record as unknown as Record<string, unknown>;
  return {
    hash,
    status: record.status,
    ledger: record.latestLedger,
    feeCharged: typeof anyRecord.feeCharged === 'string' ? anyRecord.feeCharged : undefined,
    resultXdr: typeof anyRecord.resultXdr === 'string' ? anyRecord.resultXdr : undefined,
    resultMetaXdr: typeof anyRecord.resultMetaXdr === 'string' ? anyRecord.resultMetaXdr : undefined,
    envelopeXdr: typeof anyRecord.envelopeXdr === 'string' ? anyRecord.envelopeXdr : undefined,
  };
}

async function readCaseState(server: rpc.Server, manifest: NetworkManifest, reader: string, registrySpec: Spec, officeSpec: Spec, relaySpec: Spec, issued: IssuedCase) {
  const [ga, vip, officeWithdrawn, receipt, gaValid, vipValid] = await Promise.all([
    readContract<Record<string, unknown>>(server, registrySpec, manifest.registry.id, 'get_ticket', { ticket_id: issued.ga }, reader),
    readContract<Record<string, unknown>>(server, registrySpec, manifest.registry.id, 'get_ticket', { ticket_id: issued.vip }, reader),
    readContract<boolean>(server, officeSpec, manifest.office.id, 'withdrawn', { event: issued.event }, reader),
    readContract<unknown>(server, relaySpec, manifest.relay.id, 'receipt', { event: issued.event }, reader),
    readContract<boolean>(server, registrySpec, manifest.registry.id, 'is_valid', { ticket_id: issued.ga }, reader),
    readContract<boolean>(server, registrySpec, manifest.registry.id, 'is_valid', { ticket_id: issued.vip }, reader),
  ]);
  const balances: Record<string, { sac: string; native: Awaited<ReturnType<typeof readAccount>> }> = {};
  for (const [name, address] of Object.entries({ buyer: issued.buyer, upgrader: issued.upgrader, seller: issued.seller, organizer: issued.organizer })) {
    balances[name] = { sac: await readSacBalance(server, reader, manifest.asset.id, address), native: await readAccount(server, address) };
  }
  return {
    tickets: { ga: ga.value, vip: vip.value },
    validity: { ga: gaValid.value, vip: vipValid.value },
    withdrawn: officeWithdrawn.value,
    receipt: receipt.value,
    balances,
    readLedgers: { ga: ga.ledger, vip: vip.ledger, withdrawn: officeWithdrawn.ledger, receipt: receipt.ledger },
  };
}

async function runSpike(): Promise<void> {
  const manifest = manifestFromJson(JSON.parse(readFileSync('public/network.json', 'utf8')));
  const server = new rpc.Server(TESTNET.rpcUrl);
  const snapshot = await assertNetwork(server);
  if (manifest.protocol !== snapshot.protocolVersion) throw new Error('Manifest protocol does not match the live Testnet.');
  const registrySpec = loadSpec(readFileSync(REGISTRY_WASM));
  const officeSpec = loadSpec(readFileSync(OFFICE_WASM));
  const relaySpec = loadSpec(readFileSync(RELAY_WASM));
  const sacClient = await contract.Client.from({ contractId: manifest.asset.id, rpcUrl: TESTNET.rpcUrl, networkPassphrase: TESTNET.passphrase });
  const sacSpec = sacClient.spec;

  const hostA = Keypair.random();
  await server.fundAddress(hostA.publicKey());
  const fundedA = await createActors(server, hostA, { buyerStroops: 400_000_000n, upgraderBudgetStroops: 600_000_000n, baseReserve: snapshot.baseReserve });
  const issuedA = await issueCase(server, manifest.office.id, officeSpec, fundedA.actors, 0);
  const beforeA = await readCaseState(server, manifest, manifest.deployerPublicKey, registrySpec, officeSpec, relaySpec, issuedA.case);
  const endA = snapshot.latestLedger + 90;
  const preparedA = await prepareSettlement(server, manifest, relaySpec, sacSpec, registrySpec, issuedA.case, fundedA.actors, endA);
  preparedA.prepared.sign(fundedA.actors.host);
  const sentA = await submitOnce(server, preparedA.prepared);
  const polledA = await pollTransaction(server, sentA.hash, { timeoutMs: 60_000 });
  if (polledA.status !== 'SUCCESS') throw new Error(`Linked settlement did not succeed: ${sentA.hash} ${sentA.sendStatus} ${polledA.status} ${sentA.error ?? ''}`);
  const afterA = await readCaseState(server, manifest, manifest.deployerPublicKey, registrySpec, officeSpec, relaySpec, issuedA.case);
  if (String(afterA.tickets.ga.owner) !== issuedA.case.buyer || String(afterA.tickets.vip.owner) !== issuedA.case.upgrader) {
    throw new Error('Post-settlement ownership does not match the agreement.');
  }
  if (afterA.balances.buyer?.sac !== '10000000' || afterA.balances.upgrader?.sac !== '10000000' || afterA.balances.seller?.sac !== '1010000000' || afterA.balances.organizer?.sac !== '10000000') {
    throw new Error('Post-settlement balances do not match the 40/60/100 test transfer plus base reserves.');
  }

  // Second fresh profile-0 edition: prepare a complete linked settlement, then
  // have the seller withdraw through a separate fee payer before sending it.
  const hostB = Keypair.random();
  await server.fundAddress(hostB.publicKey());
  const fundedB = await createActors(server, hostB, { buyerStroops: 400_000_000n, upgraderBudgetStroops: 600_000_000n, baseReserve: snapshot.baseReserve });
  const issuedB = await issueCase(server, manifest.office.id, officeSpec, fundedB.actors, 0);
  const beforeB = await readCaseState(server, manifest, manifest.deployerPublicKey, registrySpec, officeSpec, relaySpec, issuedB.case);
  const endB = snapshot.latestLedger + 100;
  const preparedB = await prepareSettlement(server, manifest, relaySpec, sacSpec, registrySpec, issuedB.case, fundedB.actors, endB);
  preparedB.prepared.sign(fundedB.actors.host);
  const preparedBHash = bytesToHex(preparedB.prepared.hash());
  const withdrawalB = await prepareWithdrawal(server, manifest, officeSpec, issuedB.case, fundedB.actors, endB);
  const sentWithdraw = await submitOnce(server, withdrawalB);
  const polledWithdraw = await pollTransaction(server, sentWithdraw.hash, { timeoutMs: 60_000 });
  if (polledWithdraw.status !== 'SUCCESS') throw new Error(`Seller withdrawal did not succeed: ${sentWithdraw.hash} ${sentWithdraw.sendStatus} ${sentWithdraw.error ?? ''}`);
  const afterWithdraw = await readCaseState(server, manifest, manifest.deployerPublicKey, registrySpec, officeSpec, relaySpec, issuedB.case);
  const sentStale = await submitOnce(server, preparedB.prepared);
  const polledStale = await pollTransaction(server, preparedBHash, { timeoutMs: 60_000 });
  const afterStale = await readCaseState(server, manifest, manifest.deployerPublicKey, registrySpec, officeSpec, relaySpec, issuedB.case);
  if (String(afterStale.tickets.ga.owner) !== issuedB.case.upgrader || String(afterStale.tickets.vip.owner) !== issuedB.case.seller) {
    throw new Error('Stale attempt changed ownership; the core guarantee failed.');
  }
  if (afterStale.balances.buyer?.sac !== beforeB.balances.buyer?.sac || afterStale.balances.upgrader?.sac !== beforeB.balances.upgrader?.sac || afterStale.balances.seller?.sac !== beforeB.balances.seller?.sac || afterStale.balances.organizer?.sac !== beforeB.balances.organizer?.sac) {
    throw new Error('Stale attempt changed sale balances.');
  }

  const evidence = {
    version: 1,
    kind: 'spike',
    createdAt: new Date().toISOString(),
    manifest,
    sourceRevision: manifest.sourceRevision,
    approvalControl: 'One test harness generated separate G-address keypairs for B, U and S in memory. This is a protocol test, not three independent people.',
    cases: {
      linked: {
        case: issuedA.case,
        actors: { host: fundedA.actors.host.publicKey(), buyer: fundedA.actors.buyer.publicKey(), upgrader: fundedA.actors.upgrader.publicKey(), seller: fundedA.actors.seller.publicKey(), organizer: fundedA.actors.organizer.publicKey() },
        funding: { hash: fundedA.hash, ledger: fundedA.ledger, feeCharged: fundedA.feeCharged },
        issuance: { hash: issuedA.hash, ledger: issuedA.ledger, feeCharged: issuedA.feeCharged },
        settlement: { preparedHash: bytesToHex(preparedA.prepared.hash()), sendStatus: sentA.sendStatus, polled: polledA, transaction: await txEvidence(server, sentA.hash), simulationLedger: preparedA.simLedger, endLedger: endA, signerAddresses: preparedA.preview },
        before: beforeA,
        after: afterA,
        checks: {
          gaOwner: String(afterA.tickets.ga.owner) === issuedA.case.buyer,
          vipOwner: String(afterA.tickets.vip.owner) === issuedA.case.upgrader,
          buyerSpent40: beforeA.balances.buyer?.sac === '410000000' && afterA.balances.buyer?.sac === '10000000',
          upgraderSpent60: beforeA.balances.upgrader?.sac === '610000000' && afterA.balances.upgrader?.sac === '10000000',
          sellerReceived100: afterA.balances.seller?.sac === '1010000000',
          organizerUnchanged: afterA.balances.organizer?.sac === '10000000',
        },
      },
      withdrawal: {
        case: issuedB.case,
        actors: { host: fundedB.actors.host.publicKey(), buyer: fundedB.actors.buyer.publicKey(), upgrader: fundedB.actors.upgrader.publicKey(), seller: fundedB.actors.seller.publicKey(), organizer: fundedB.actors.organizer.publicKey() },
        funding: { hash: fundedB.hash, ledger: fundedB.ledger, feeCharged: fundedB.feeCharged },
        issuance: { hash: issuedB.hash, ledger: issuedB.ledger, feeCharged: issuedB.feeCharged },
        preparedSettlement: { hash: preparedBHash, simulationLedger: preparedB.simLedger, endLedger: endB, signerCount: preparedB.preview },
        withdrawal: { preparedHash: bytesToHex(withdrawalB.hash()), sendStatus: sentWithdraw.sendStatus, polled: polledWithdraw, transaction: await txEvidence(server, sentWithdraw.hash) },
        staleSettlement: { hash: preparedBHash, sendStatus: sentStale.sendStatus, error: sentStale.error, polled: polledStale, transaction: await txEvidence(server, preparedBHash) },
        before: beforeB,
        afterWithdraw,
        afterStale,
        checks: {
          withdrawn: afterWithdraw.withdrawn === true,
          gaRetained: String(afterStale.tickets.ga.owner) === issuedB.case.upgrader,
          vipRetained: String(afterStale.tickets.vip.owner) === issuedB.case.seller,
          noReceipt: afterStale.receipt === null || afterStale.receipt === undefined,
          noSaleBalanceChange: afterStale.balances.buyer?.sac === beforeB.balances.buyer?.sac && afterStale.balances.upgrader?.sac === beforeB.balances.upgrader?.sac && afterStale.balances.seller?.sac === beforeB.balances.seller?.sac,
          staleOutcome: polledStale.status,
        },
      },
    },
  };
  mkdirSync('public/evidence', { recursive: true });
  writeFileSync('public/evidence/spike.json', `${JSON.stringify(jsonSafe(evidence), null, 2)}\n`);
  console.log(`Spike written. Linked ${sentA.hash} ${polledA.status}; withdrawal ${sentWithdraw.hash} ${polledWithdraw.status}; stale ${preparedBHash} ${polledStale.status}`);
  if (polledStale.status === 'SUCCESS') throw new Error('Stale linked transaction unexpectedly succeeded.');
}

function reviveCase(raw: Record<string, unknown>): IssuedCase {
  return {
    event: BigInt(raw.event as string),
    ga: hexToBytes(raw.ga as string),
    vip: hexToBytes(raw.vip as string),
    host: raw.host as string,
    buyer: raw.buyer as string,
    upgrader: raw.upgrader as string,
    seller: raw.seller as string,
    organizer: raw.organizer as string,
    profile: Number(raw.profile),
    ga_face: BigInt(raw.ga_face as string),
    vip_face: BigInt(raw.vip_face as string),
    royalty: Number(raw.royalty),
    cap_bps: Number(raw.cap_bps),
    from: BigInt(raw.from as string),
    until: BigInt(raw.until as string),
  };
}

async function verifySpike(): Promise<void> {
  const raw = JSON.parse(readFileSync('public/evidence/spike.json', 'utf8'));
  const manifest = manifestFromJson(raw.manifest);
  const server = new rpc.Server(TESTNET.rpcUrl);
  await assertNetwork(server);
  const registrySpec = loadSpec(readFileSync(REGISTRY_WASM));
  const officeSpec = loadSpec(readFileSync(OFFICE_WASM));
  const relaySpec = loadSpec(readFileSync(RELAY_WASM));
  const reader = manifest.deployerPublicKey;
  for (const id of [manifest.office.id, manifest.relay.id, manifest.registry.id]) {
    const instance = await server.getContractInstance(id);
    if (!instance) throw new Error(`Contract ${id} is unavailable.`);
  }
  for (const txHash of [raw.cases.linked.settlement.transaction.hash, raw.cases.withdrawal.withdrawal.transaction.hash, raw.cases.withdrawal.staleSettlement.hash]) {
    const tx = await server.getTransaction(txHash);
    if (tx.status === 'NOT_FOUND') throw new Error(`Transaction ${txHash} is outside current RPC history.`);
  }
  const linked = raw.cases.linked;
  const linkedCase = reviveCase(linked.case);
  const state = await readCaseState(server, manifest, reader, registrySpec, officeSpec, relaySpec, linkedCase);
  if (String(state.tickets.ga.owner) !== linkedCase.buyer || String(state.tickets.vip.owner) !== linkedCase.upgrader) throw new Error('Linked settlement ownership verification failed.');
  if (state.balances.seller?.sac !== '1010000000' || state.balances.buyer?.sac !== '10000000' || state.balances.upgrader?.sac !== '10000000' || state.balances.organizer?.sac !== '10000000') throw new Error('Linked settlement balance verification failed.');
  const stale = raw.cases.withdrawal;
  const staleCase = reviveCase(stale.case);
  const staleState = await readCaseState(server, manifest, reader, registrySpec, officeSpec, relaySpec, staleCase);
  if (!staleState.withdrawn || String(staleState.tickets.ga.owner) !== staleCase.upgrader || String(staleState.tickets.vip.owner) !== staleCase.seller) throw new Error('Withdrawal/stale verification failed.');
  console.log('Spike verified: current Testnet ownership, balances, withdrawal and recorded stale outcome match public evidence.');
}

const mode = process.argv.includes('--verify') ? verifySpike : runSpike;
mode().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
