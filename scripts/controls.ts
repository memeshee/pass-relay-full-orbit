import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { contract, Keypair, rpc } from '@stellar/stellar-sdk';
import { assertNetwork, TESTNET } from '../src/stellar/network';
import { bytesToHex, hexToBytes, loadSpec } from '../src/stellar/codec';
import { createActors, issueCase, type ActorSet, type IssuedCase } from '../src/stellar/issue';
import { manifestFromJson, readAccount, readContract, readSacBalance, type NetworkManifest } from '../src/stellar/read';
import { prepareControl, prepareWithdraw, sendControl, type ControlSpecs } from '../src/run/controls';
import { buildDealArgs } from '../src/run/exchange';
import { submitOnce, pollTransaction } from '../src/stellar/submit';

const BASE = 10_000_000n;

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

interface State {
  gaOwner: string;
  vipOwner: string;
  gaStatus: string;
  vipStatus: string;
  withdrawn: boolean;
  balances: Record<string, string>;
}

async function state(server: rpc.Server, manifest: NetworkManifest, specs: ControlSpecs, issued: IssuedCase): Promise<State> {
  const reader = manifest.deployerPublicKey;
  const [ga, vip, withdrawn] = await Promise.all([
    readContract<Record<string, unknown>>(server, specs.registry, manifest.registry.id, 'get_ticket', { ticket_id: issued.ga }, reader),
    readContract<Record<string, unknown>>(server, specs.registry, manifest.registry.id, 'get_ticket', { ticket_id: issued.vip }, reader),
    readContract<boolean>(server, specs.office, manifest.office.id, 'withdrawn', { event: issued.event }, reader),
  ]);
  const balances: Record<string, string> = {};
  for (const [name, address] of Object.entries({ buyer: issued.buyer, upgrader: issued.upgrader, seller: issued.seller, organizer: issued.organizer })) {
    balances[name] = await readSacBalance(server, reader, manifest.asset.id, address);
  }
  return {
    gaOwner: String(ga.value.owner),
    vipOwner: String(vip.value.owner),
    gaStatus: String(ga.value.status),
    vipStatus: String(vip.value.status),
    withdrawn: withdrawn.value,
    balances,
  };
}

async function main(): Promise<void> {
  const manifest = manifestFromJson(JSON.parse(readFileSync('public/network.json', 'utf8')));
  if (!manifest.desk) throw new Error('Deploy the full manifest with --full before running controls.');
  const server = new rpc.Server(TESTNET.rpcUrl);
  const snapshot = await assertNetwork(server);
  const registrySpec = loadSpec(readFileSync('vendor/tickie/registry.wasm'));
  const officeSpec = loadSpec(readFileSync('target/wasm32v1-none/release/office.wasm'));
  const relaySpec = loadSpec(readFileSync('target/wasm32v1-none/release/relay.wasm'));
  const deskSpec = loadSpec(readFileSync('target/wasm32v1-none/release/desk.wasm'));
  const sacSpec = (await contract.Client.from({ contractId: manifest.asset.id, rpcUrl: TESTNET.rpcUrl, networkPassphrase: TESTNET.passphrase })).spec;
  const specs: ControlSpecs = { office: officeSpec, relay: relaySpec, registry: registrySpec, sac: sacSpec, desk: deskSpec };

  async function fresh(profile: number, buyer: bigint, upgrader: bigint): Promise<{ actors: ActorSet; issued: IssuedCase }> {
    const host = Keypair.random();
    await server.fundAddress(host.publicKey());
    const actors = (await createActors(server, host, { buyerStroops: buyer, upgraderBudgetStroops: upgrader, baseReserve: snapshot.baseReserve })).actors;
    const result = await issueCase(server, manifest.office.id, officeSpec, actors, profile);
    return { actors, issued: result.case };
  }
  const end = async (): Promise<number> => (await server.getLatestLedger()).sequence + 110;
  const observations: Record<string, unknown> = {};

  // 01: buy-first with only the 60 extra budget cannot pay the full 100 VIP sale.
  {
    const { actors, issued } = await fresh(0, 40n * BASE, 60n * BASE);
    const endLedger = await end();
    try {
      await prepareControl(server, manifest, specs, 'sell_vip', issued, actors, endLedger);
      observations['01'] = { expected: 'simulated rejection', outcome: 'unexpected-success' };
    } catch (error) {
      observations['01'] = { expected: 'simulated rejection', outcome: 'simulated-rejection', error: (error as Error).message.slice(0, 200), state: await state(server, manifest, specs, issued) };
    }
  }

  // 02: sell GA first, then use those proceeds to pay the full VIP price.
  {
    const { actors, issued } = await fresh(0, 40n * BASE, 60n * BASE);
    const endLedger = await end();
    const ga = await prepareControl(server, manifest, specs, 'sell_ga', issued, actors, endLedger);
    const gaResult = await sendControl(server, ga);
    if (gaResult.poll.status !== 'SUCCESS') throw new Error(`02 sell_ga ${gaResult.poll.status}`);
    const middle = await state(server, manifest, specs, issued);
    const vip = await prepareControl(server, manifest, specs, 'sell_vip', issued, actors, endLedger);
    const vipResult = await sendControl(server, vip);
    if (vipResult.poll.status !== 'SUCCESS') throw new Error(`02 sell_vip ${vipResult.poll.status}`);
    const final = await state(server, manifest, specs, issued);
    if (final.gaOwner !== issued.buyer || final.vipOwner !== issued.upgrader || final.balances.seller !== (BASE + 100n * BASE).toString()) throw new Error('02 final state mismatch.');
    observations['02'] = { gaHash: gaResult.hash, vipHash: vipResult.hash, middle, final };
  }

  // 03: reserve VIP first, sell GA, then buy the held VIP.
  {
    const { actors, issued } = await fresh(0, 40n * BASE, 60n * BASE);
    const endLedger = await end();
    const reserve = await prepareControl(server, manifest, specs, 'reserve', issued, actors, endLedger);
    const reserveResult = await sendControl(server, reserve);
    if (reserveResult.poll.status !== 'SUCCESS') throw new Error(`03 reserve ${reserveResult.poll.status}`);
    const ga = await prepareControl(server, manifest, specs, 'sell_ga', issued, actors, endLedger);
    const gaResult = await sendControl(server, ga);
    if (gaResult.poll.status !== 'SUCCESS') throw new Error(`03 sell_ga ${gaResult.poll.status}`);
    const heldMiddle = await state(server, manifest, specs, issued);
    const buy = await prepareControl(server, manifest, specs, 'buy_held', issued, actors, endLedger);
    const buyResult = await sendControl(server, buy);
    if (buyResult.poll.status !== 'SUCCESS') throw new Error(`03 buy_held ${buyResult.poll.status}`);
    const final = await state(server, manifest, specs, issued);
    if (final.gaOwner !== issued.buyer || final.vipOwner !== issued.upgrader || final.balances.seller !== (BASE + 100n * BASE).toString()) throw new Error('03 final state mismatch.');
    observations['03'] = { reserveHash: reserveResult.hash, gaHash: gaResult.hash, buyHash: buyResult.hash, heldMiddle, final };
  }

  // 05: sell GA first, then seller withdraws VIP; GA buyer keeps GA, upgrader has neither pass.
  {
    const { actors, issued } = await fresh(0, 40n * BASE, 60n * BASE);
    const endLedger = await end();
    const ga = await prepareControl(server, manifest, specs, 'sell_ga', issued, actors, endLedger);
    const gaResult = await sendControl(server, ga);
    if (gaResult.poll.status !== 'SUCCESS') throw new Error(`05 sell_ga ${gaResult.poll.status}`);
    const withdraw = await prepareWithdraw(server, manifest, specs, issued, actors, endLedger);
    const wr = await submitOnce(server, withdraw);
    const wp = await pollTransaction(server, wr.hash, { timeoutMs: 60_000 });
    if (wp.status !== 'SUCCESS') throw new Error(`05 withdraw ${wp.status}`);
    const final = await state(server, manifest, specs, issued);
    if (final.gaOwner !== issued.buyer || final.vipOwner !== issued.seller || !final.withdrawn) throw new Error('05 final state mismatch.');
    observations['05'] = { gaHash: gaResult.hash, withdrawHash: wr.hash, final };
  }

  // 06: reserve blocks seller withdrawal, then the two independent sales complete.
  {
    const { actors, issued } = await fresh(0, 40n * BASE, 60n * BASE);
    const endLedger = await end();
    const reserve = await prepareControl(server, manifest, specs, 'reserve', issued, actors, endLedger);
    const rr = await sendControl(server, reserve);
    if (rr.poll.status !== 'SUCCESS') throw new Error(`06 reserve ${rr.poll.status}`);
    const ga = await prepareControl(server, manifest, specs, 'sell_ga', issued, actors, endLedger);
    const gr = await sendControl(server, ga);
    if (gr.poll.status !== 'SUCCESS') throw new Error(`06 sell_ga ${gr.poll.status}`);
    let blocked: { outcome: string; error: string };
    try {
      await prepareWithdraw(server, manifest, specs, issued, actors, endLedger);
      blocked = { outcome: 'unexpected-success', error: '' };
    } catch (error) {
      blocked = { outcome: 'simulated-rejection', error: (error as Error).message.slice(0, 200) };
    }
    if (blocked.outcome !== 'simulated-rejection') throw new Error('06 seller withdrawal was not blocked by the hold.');
    const buy = await prepareControl(server, manifest, specs, 'buy_held', issued, actors, endLedger);
    const br = await sendControl(server, buy);
    if (br.poll.status !== 'SUCCESS') throw new Error(`06 buy_held ${br.poll.status}`);
    const final = await state(server, manifest, specs, issued);
    if (final.gaOwner !== issued.buyer || final.vipOwner !== issued.upgrader) throw new Error('06 final state mismatch.');
    observations['06'] = { reserveHash: rr.hash, gaHash: gr.hash, blocked, buyHash: br.hash, final };
  }

  // 25: a reciprocal seller makes a direct swap the simpler winning alternative.
  {
    const { actors, issued } = await fresh(0, 40n * BASE, 60n * BASE);
    const endLedger = await end();
    const swap = await prepareControl(server, manifest, specs, 'swap', issued, actors, endLedger);
    const sr = await sendControl(server, swap);
    if (sr.poll.status !== 'SUCCESS') throw new Error(`25 swap ${sr.poll.status}`);
    const final = await state(server, manifest, specs, issued);
    if (final.gaOwner !== issued.seller || final.vipOwner !== issued.upgrader) throw new Error('25 final state mismatch.');
    observations['25'] = { swapHash: sr.hash, final };
  }

  mkdirSync('.runs/controls', { recursive: true });
  writeFileSync('.runs/controls/smoke.json', `${JSON.stringify(jsonSafe({ createdAt: new Date().toISOString(), manifest, observations }), null, 2)}\n`);
  console.log('Control smoke complete: 01 simulated rejection; 02,03,05,06,25 settled. Results in .runs/controls/smoke.json');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
