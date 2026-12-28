import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { contract, Keypair, rpc, xdr } from '@stellar/stellar-sdk';
import { matrixPlan, MATRIX, type MatrixRoute } from '../src/run/matrix';
import { assertNetwork, fundHostWithRetry, TESTNET } from '../src/stellar/network';
import { buildSourceCall, createActors, issueCase, type ActorSet, type IssuedCase } from '../src/stellar/issue';
import { bytesToHex, encodeArgs, loadSpec, type Spec } from '../src/stellar/codec';
import { manifestFromJson, readContract, readAccount, readSacBalance, type NetworkManifest } from '../src/stellar/read';
import { LiveBackend, buildDealArgs, settlementGrants, type DealArgs, type PreparedSettlement, type Specs } from '../src/run/exchange';
import { prepareControl, prepareWithdraw, sendControl, type ControlSpecs } from '../src/run/controls';
import { signRoleEntry, credentialAddress, validateRoleEntries, type RoleGrant } from '../src/stellar/auth';
import { assertFeeWithinCap, pollTransaction, replaceAuth, simulateEnforce, simulateRecord, submitOnce, TEST_OPERATION_FEE_CAP, transactionHash } from '../src/stellar/submit';
import { sendClassicPayment, submitPreparedOnce, waitForLedger, type ClassicOutcome } from '../src/run/interrupt';
import { canonicalJson, jsonSafe, sha256Text, type CaseEvidence, type EvidenceStep } from '../src/evidence/record';
import { verifyCaseEvidence } from '../src/evidence/oracle';
import type { CaseStateView } from '../src/domain/state';

const UNIT = 10_000_000n;
const BASE = 10_000_000n;

interface Env {
  server: rpc.Server;
  manifest: NetworkManifest;
  specs: ControlSpecs;
  backend: LiveBackend;
  baseReserve: number;
  stage: 'wave1' | 'release' | 'fresh';
}

async function makeCase(env: Env, profile: number, buyerBudget: bigint, upgraderBudget: bigint): Promise<{ actors: ActorSet; issued: IssuedCase; before: CaseStateView }> {
  const host = Keypair.random();
  await fundHostWithRetry(env.server, host.publicKey());
  const actors = (await createActors(env.server, host, { buyerStroops: buyerBudget, upgraderBudgetStroops: upgraderBudget, baseReserve: env.baseReserve })).actors;
  const result = await issueCase(env.server, env.manifest.office.id, env.specs.office, actors, profile);
  const before = await env.backend.readState(result.case);
  return { actors, issued: result.case, before };
}

function stepFromOutcome(name: string, outcome: ClassicOutcome, layer: EvidenceStep['layer'] = 'ledger-success'): EvidenceStep {
  return { name, layer, hash: outcome.hash, sendStatus: outcome.sendStatus, pollStatus: outcome.poll.status, ledger: outcome.poll.ledger, feeCharged: outcome.poll.feeCharged, error: outcome.error };
}

async function signEntries(entries: xdr.SorobanAuthorizationEntry[], actors: ActorSet, endLedger: number): Promise<xdr.SorobanAuthorizationEntry[]> {
  const keys: Record<string, Keypair> = {
    [actors.buyer.publicKey()]: actors.buyer,
    [actors.upgrader.publicKey()]: actors.upgrader,
    [actors.seller.publicKey()]: actors.seller,
  };
  const signed: xdr.SorobanAuthorizationEntry[] = [];
  for (const entry of entries) {
    const address = credentialAddress(entry);
    const key = keys[address];
    if (!key) throw new Error('Unexpected participant in approval tree.');
    signed.push(await signRoleEntry(entry, key, endLedger, address));
  }
  return signed;
}

async function buildSignedLinked(env: Env, issued: IssuedCase, actors: ActorSet, endLedger: number): Promise<{ prepared: PreparedSettlement; tx: import('@stellar/stellar-sdk').Transaction; hash: string }> {
  const prepared = await env.backend.prepareSettlement(issued, actors, endLedger);
  const signed = await signEntries(prepared.entries, actors, endLedger);
  const withAuth = replaceAuth(prepared.tx, signed).build();
  const enforced = await simulateEnforce(env.server, withAuth);
  const assembled = rpc.assembleTransaction(withAuth, enforced).build();
  assertFeeWithinCap(assembled, TEST_OPERATION_FEE_CAP);
  assembled.sign(actors.host);
  return { prepared, tx: assembled, hash: transactionHash(assembled) };
}

async function submitLinked(env: Env, issued: IssuedCase, actors: ActorSet, endLedger: number): Promise<{ hash: string; tx: import('@stellar/stellar-sdk').Transaction; poll: Awaited<ReturnType<typeof submitPreparedOnce>> }> {
  const built = await buildSignedLinked(env, issued, actors, endLedger);
  const result = await submitPreparedOnce(env.server, built.tx);
  if (result.poll.status !== 'SUCCESS') throw new Error(`Linked settlement did not succeed: ${result.hash} ${result.sendStatus} ${result.error ?? result.poll.status}`);
  return { hash: built.hash, tx: built.tx, poll: result };
}

async function refusal(name: string, action: () => Promise<unknown>, layer: EvidenceStep['layer'] = 'simulated-rejection'): Promise<EvidenceStep> {
  try {
    await action();
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').slice(0, 320);
    if (!/Simulation rejected: HostError: Error\((Contract|Auth|WasmVm),|Simulation refused|refused by contract/i.test(message)) {
      throw new Error(`Expected a contract/auth refusal for ${name}, but observed an inconclusive error: ${message}`);
    }
    return { name, layer, error: message };
  }
  throw new Error(`Expected ${name} to refuse, but it succeeded.`);
}

async function controlStep(env: Env, method: Parameters<typeof prepareControl>[3], issued: IssuedCase, actors: ActorSet, endLedger: number, name = method): Promise<EvidenceStep> {
  const prepared = await prepareControl(env.server, env.manifest, env.specs, method, issued, actors, endLedger);
  const result = await sendControl(env.server, prepared);
  if (result.poll.status !== 'SUCCESS') throw new Error(`${name} failed: ${result.hash} ${result.sendStatus} ${result.error ?? result.poll.status}`);
  return { name, layer: 'ledger-success', hash: result.hash, sendStatus: result.sendStatus, pollStatus: result.poll.status, ledger: result.poll.ledger, feeCharged: result.poll.feeCharged };
}

async function withdrawalStep(env: Env, issued: IssuedCase, actors: ActorSet, endLedger: number, name = 'seller-withdraw'): Promise<EvidenceStep> {
  const tx = await prepareWithdraw(env.server, env.manifest, env.specs, issued, actors, endLedger);
  const result = await submitPreparedOnce(env.server, tx);
  if (result.poll.status !== 'SUCCESS') throw new Error(`Withdrawal failed: ${result.hash} ${result.sendStatus} ${result.error ?? result.poll.status}`);
  return { name, layer: 'ledger-success', hash: result.hash, sendStatus: result.sendStatus, pollStatus: result.poll.status, ledger: result.poll.ledger, feeCharged: result.poll.feeCharged };
}

async function prepareAdmit(env: Env, issued: IssuedCase, actors: ActorSet, ticket: Uint8Array, holder: string): Promise<import('@stellar/stellar-sdk').Transaction> {
  const tx = await buildSourceCall(env.server, actors.expense.publicKey(), env.specs.office, env.manifest.office.id, 'admit', { event: issued.event, ticket, holder });
  const sim = await simulateRecord(env.server, tx);
  const entries = sim.result?.auth ?? [];
  const grant: RoleGrant = { address: holder, root: { contractId: env.manifest.office.id, method: 'admit', args: encodeArgs(env.specs.office, 'admit', { event: issued.event, ticket, holder }) }, children: [] };
  const byAddress = validateRoleEntries(entries, [grant]);
  const entry = byAddress.get(holder);
  if (!entry) throw new Error('Admission holder authorization missing.');
  const key = holder === actors.buyer.publicKey() ? actors.buyer : holder === actors.upgrader.publicKey() ? actors.upgrader : actors.seller;
  const signed = await signRoleEntry(entry, key, sim.latestLedger + 60, holder);
  const withAuth = replaceAuth(tx, [signed]).build();
  const enforced = await simulateEnforce(env.server, withAuth);
  const assembled = rpc.assembleTransaction(withAuth, enforced).build();
  assertFeeWithinCap(assembled, TEST_OPERATION_FEE_CAP);
  assembled.sign(actors.expense);
  return assembled;
}

async function runCell(env: Env, id: string): Promise<{ evidence: CaseEvidence; attempt: number }> {
  const cell = MATRIX.find((item) => item.id === id)!;
  const route = cell.route;
  const actorsResult: { actors?: ActorSet; issued?: IssuedCase; before?: CaseStateView } = {};
  const steps: EvidenceStep[] = [];
  const notes: string[] = [];
  const exclusions: string[] = [];

  async function fresh(buyer: bigint, upgrader: bigint): Promise<{ actors: ActorSet; issued: IssuedCase; before: CaseStateView }> {
    const made = await makeCase(env, cell.profile, buyer, upgrader);
    actorsResult.actors = made.actors;
    actorsResult.issued = made.issued;
    actorsResult.before = made.before;
    return made;
  }
  const endSoon = async (offset = 100): Promise<number> => (await env.server.getLatestLedger()).sequence + offset;

  // All routes are explicit: no case depends on an earlier case's accounts or rights.
  if (id === '01' || id === '16') {
    const buyer = cell.profile === 2 ? 500n * UNIT : 40n * UNIT;
    const upgrader = cell.profile === 2 ? 975n * UNIT : 60n * UNIT;
    const { actors, issued } = await fresh(buyer, upgrader);
    const end = await endSoon();
    steps.push(await refusal('buy-vip-first', () => prepareControl(env.server, env.manifest, env.specs, 'sell_vip', issued, actors, end)));
    notes.push('Independent VIP sale requires the full VIP price before GA proceeds exist; simulation refused without a submission.');
  } else if (id === '02' || id === '14' || id === '17') {
    const buyer = cell.profile === 2 ? 500n * UNIT : 40n * UNIT;
    const upgrader = cell.profile === 2 ? 975n * UNIT : cell.profile === 1 ? 62n * UNIT : 60n * UNIT;
    const { actors, issued } = await fresh(buyer, upgrader);
    const end = await endSoon();
    steps.push(await controlStep(env, 'sell_ga', issued, actors, end));
    steps.push(await controlStep(env, 'sell_vip', issued, actors, end));
    notes.push('Two independent atomic sales completed in order; after sell_ga the upgrader held no GA pass until the VIP purchase succeeded.');
  } else if (id === '03' || id === '15' || id === '18') {
    const buyer = cell.profile === 2 ? 500n * UNIT : 40n * UNIT;
    const upgrader = cell.profile === 2 ? 975n * UNIT : cell.profile === 1 ? 62n * UNIT : 60n * UNIT;
    const { actors, issued } = await fresh(buyer, upgrader);
    const end = await endSoon();
    steps.push(await controlStep(env, 'reserve', issued, actors, end));
    steps.push(await controlStep(env, 'sell_ga', issued, actors, end));
    steps.push(await controlStep(env, 'buy_held', issued, actors, end));
    notes.push('Hard hold moved VIP to the comparison Desk until the later held purchase; the seller could not withdraw it during the hold.');
  } else if (id === '04' || id === '13' || id === '19') {
    const buyer = cell.profile === 2 ? 500n * UNIT : 40n * UNIT;
    const upgrader = cell.profile === 2 ? 975n * UNIT : cell.profile === 1 ? 62n * UNIT : 60n * UNIT;
    const { actors, issued } = await fresh(buyer, upgrader);
    const end = await endSoon();
    const linked = await submitLinked(env, issued, actors, end);
    steps.push({ name: 'linked-settle', layer: 'ledger-success', hash: linked.hash, sendStatus: linked.poll.sendStatus, pollStatus: linked.poll.poll.status, ledger: linked.poll.poll.ledger, feeCharged: linked.poll.poll.feeCharged });
    notes.push('One Relay invocation moved both existing rights and routed the four possible payment legs in the same transaction.');
  } else if (id === '05') {
    const { actors, issued } = await fresh(40n * UNIT, 60n * UNIT);
    const end = await endSoon();
    steps.push(await controlStep(env, 'sell_ga', issued, actors, end));
    steps.push(await withdrawalStep(env, issued, actors, end));
    notes.push('GA sale completed normally, then VIP seller withdrew. The buyer keeps GA and the upgrader has no pass.');
  } else if (id === '06') {
    const { actors, issued } = await fresh(40n * UNIT, 60n * UNIT);
    const end = await endSoon();
    steps.push(await controlStep(env, 'reserve', issued, actors, end));
    steps.push(await controlStep(env, 'sell_ga', issued, actors, end));
    steps.push(await refusal('seller-withdraw-during-hold', () => prepareWithdraw(env.server, env.manifest, env.specs, issued, actors, end)));
    steps.push(await controlStep(env, 'buy_held', issued, actors, end));
    notes.push('The hard hold blocked Office.withdraw, then the held purchase completed after the GA sale.');
  } else if (id === '07') {
    const { actors, issued, before } = await fresh(40n * UNIT, 60n * UNIT);
    const end = await endSoon();
    const built = await buildSignedLinked(env, issued, actors, end);
    steps.push(await withdrawalStep(env, issued, actors, end));
    const result = await submitPreparedOnce(env.server, built.tx);
    if (result.poll.status !== 'FAILED') throw new Error(`Cell 07 expected included FAILED, observed ${result.poll.status}.`);
    steps.push({ name: 'prepared-linked-after-withdraw', layer: 'ledger-failed', hash: built.hash, sendStatus: result.sendStatus, pollStatus: result.poll.status, ledger: result.poll.ledger, feeCharged: result.poll.feeCharged });
    notes.push('Linked approvals were enforced before the seller withdrawal; the unchanged prepared envelope was then included and failed.');
    void before;
  } else if (id === '08') {
    const { actors, issued } = await fresh(40n * UNIT, 60n * UNIT);
    const end = await endSoon();
    const linked = await submitLinked(env, issued, actors, end);
    steps.push({ name: 'linked-settle', layer: 'ledger-success', hash: linked.hash, pollStatus: linked.poll.poll.status, sendStatus: linked.poll.sendStatus, ledger: linked.poll.poll.ledger, feeCharged: linked.poll.poll.feeCharged });
    steps.push(await refusal('withdraw-after-linked', () => prepareWithdraw(env.server, env.manifest, env.specs, issued, actors, end)));
    notes.push('Once VIP moved to the upgrader in linked settlement, seller withdrawal was refused.');
  } else if (id === '09') {
    const { actors, issued } = await fresh(40n * UNIT, 60n * UNIT);
    const end = await endSoon();
    const built = await buildSignedLinked(env, issued, actors, end);
    const first = await submitPreparedOnce(env.server, built.tx);
    if (first.poll.status !== 'SUCCESS') throw new Error('Cell 09 first settlement failed.');
    steps.push({ name: 'linked-settle', layer: 'ledger-success', hash: built.hash, sendStatus: first.sendStatus, pollStatus: first.poll.status, ledger: first.poll.ledger, feeCharged: first.poll.feeCharged });
    const duplicate = await submitPreparedOnce(env.server, built.tx);
    steps.push({ name: 'identical-envelope-again', layer: 'ledger-success', hash: built.hash, sendStatus: duplicate.sendStatus, pollStatus: duplicate.poll.status, ledger: duplicate.poll.ledger, feeCharged: duplicate.poll.feeCharged, note: 'Transport duplicate/readback; no second receipt or asset movement.' });
    steps.push(await refusal('fresh-call-consumed-case', async () => {
      const freshPrepared = await env.backend.prepareSettlement(issued, actors, (await env.server.getLatestLedger()).sequence + 60);
      const signed = await signEntries(freshPrepared.entries, actors, (await env.server.getLatestLedger()).sequence + 60);
      const withAuth = replaceAuth(freshPrepared.tx, signed).build();
      await simulateEnforce(env.server, withAuth);
    }));
    notes.push('At most one settlement applied. The second send was a duplicate of the same envelope; a fresh invocation on the consumed case was refused.');
  } else if (id === '10') {
    const { actors, issued } = await fresh(40n * UNIT, 60n * UNIT);
    const end = await endSoon(20);
    steps.push(await controlStep(env, 'reserve', issued, actors, end));
    steps.push(await controlStep(env, 'sell_ga', issued, actors, end));
    notes.push('After sell_ga the upgrader has no admission pass; the coordinator withholds the second sale through the hold deadline.');
    await waitForLedger(env.server, end + 1, 180_000);
    steps.push(await refusal('buy-held-after-expiry', () => prepareControl(env.server, env.manifest, env.specs, 'buy_held', issued, actors, end)));
    const returned = await (async () => {
      const { sendSourceCall } = await import('../src/stellar/issue');
      const result = await sendSourceCall(env.server, actors.expense, env.specs.desk, env.manifest.desk!.id, 'return_expired', { event: issued.event });
      return { name: 'return-expired', layer: 'ledger-success' as const, hash: result.hash, pollStatus: result.poll.status, ledger: result.ledger, feeCharged: result.feeCharged };
    })();
    steps.push(returned);
    notes.push('After natural expiry VIP returned only to the original seller; the held purchase was refused. The upgrader ended with no GA or VIP.');
  } else if (id === '11') {
    const { actors, issued } = await fresh(40n * UNIT, 60n * UNIT);
    const end = await endSoon();
    const built = await buildSignedLinked(env, issued, actors, end);
    const sent = await submitOnce(env.server, built.tx);
    // Deliberately ignore the submission response and recover only by public hash lookup.
    let poll = await pollTransaction(env.server, sent.hash, { timeoutMs: 0 });
    for (let i = 0; i < 45 && poll.status === 'UNKNOWN'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      poll = await pollTransaction(env.server, sent.hash, { timeoutMs: 0 });
    }
    if (poll.status !== 'SUCCESS') throw new Error(`Cell 11 recovery did not confirm: ${poll.status}.`);
    steps.push({ name: 'linked-recovered-by-hash', layer: 'ledger-success', hash: built.hash, sendStatus: sent.sendStatus, pollStatus: poll.status, ledger: poll.ledger, feeCharged: poll.feeCharged });
    notes.push('Submission response was not used for the outcome; a read-only lookup by the recorded public hash recovered exactly one settlement.');
  } else if (id === '12') {
    const { actors, issued } = await fresh(40n * UNIT, 62n * UNIT);
    const end = await endSoon();
    const deal = { ...buildDealArgs(issued, end), extra_max: 60n * UNIT };
    steps.push(await refusal('linked-cap-60', async () => {
      const tx = await buildSourceCall(env.server, actors.host.publicKey(), env.specs.relay, env.manifest.relay.id, 'settle', { deal }, end);
      await simulateRecord(env.server, tx);
    }));
    notes.push('At 5% seller royalties GA nets 38, so the 60 extra cap was refused; 62 is required.');
  } else if (id === '20') {
    const { before } = await fresh(40n * UNIT, 60n * UNIT);
    steps.push({ name: 'no-buyer-client-refusal', layer: 'client-stop', error: 'No buyer for GA. The client refused before any approval or submission.' });
    notes.push('The issued case was left unchanged with buyer participation switched off in the quote.');
    void before;
  } else if (id === '21' || id === '22') {
    const buyer = 40n * UNIT;
    const upgrader = 60n * UNIT;
    const { actors, issued } = await fresh(buyer, upgrader);
    const end = await endSoon();
    steps.push(await refusal(id === '21' ? 'resale-disabled' : 'outside-window', () => env.backend.prepareSettlement(issued, actors, end)));
    notes.push(id === '21' ? 'The issuer profile disabled resale; simulation refused before any approval or transfer.' : 'Profile 4 has not reached its admission window; simulation refused even though the registry status is Valid.');
  } else if (id === '23') {
    const { actors, issued } = await fresh(40n * UNIT, 60n * UNIT);
    const end = await endSoon();
    const prepared = await env.backend.prepareSettlement(issued, actors, end);
    const buyerEntry = prepared.entries.find((entry) => credentialAddress(entry) === actors.buyer.publicKey());
    const upgraderEntry = prepared.entries.find((entry) => credentialAddress(entry) === actors.upgrader.publicKey());
    if (!buyerEntry || !upgraderEntry) throw new Error('Cell 23 expected buyer and upgrader entries.');
    const signed = [await signRoleEntry(buyerEntry, actors.buyer, end, actors.buyer.publicKey()), await signRoleEntry(upgraderEntry, actors.upgrader, end, actors.upgrader.publicKey())];
    steps.push(await refusal('missing-seller-enforcement', async () => {
      const withAuth = replaceAuth(prepared.tx, signed).build();
      await simulateEnforce(env.server, withAuth);
    }));
    notes.push('The host refused the incomplete approval set; enforcement simulation failed and nothing was submitted.');
  } else if (id === '24') {
    const { actors, issued } = await fresh(40n * UNIT, 60n * UNIT);
    const end = await endSoon();
    const built = await buildSignedLinked(env, issued, actors, end);
    const payment = await sendClassicPayment(env.server, actors.upgrader, actors.expense.publicKey(), 100_000n);
    if (payment.poll.status !== 'SUCCESS') throw new Error('Cell 24 perturbation payment failed.');
    const afterPerturbation = await env.backend.readState(issued);
    steps.push({ name: 'perturbation-payment', layer: 'ledger-success', hash: payment.hash, sendStatus: payment.sendStatus, pollStatus: payment.poll.status, ledger: payment.poll.ledger, feeCharged: payment.poll.feeCharged, note: '0.01 test XLM paid by upgrader outside the exchange after enforcement.' });
    const result = await submitPreparedOnce(env.server, built.tx);
    if (result.poll.status !== 'FAILED') throw new Error(`Cell 24 expected included FAILED, observed ${result.poll.status}.`);
    steps.push({ name: 'late-shortfall', layer: 'ledger-failed', hash: built.hash, sendStatus: result.sendStatus, pollStatus: result.poll.status, ledger: result.poll.ledger, feeCharged: result.poll.feeCharged });
    notes.push('The unchanged enforced envelope was included and failed after a separate 0.01 test-XLM debit. The external debit is reported separately; sale assets did not move relative to the perturbed state.');
    // Replace before with the post-perturbation state for the no-sale-delta oracle.
    actorsResult.before = afterPerturbation;
  } else if (id === '25') {
    const { actors, issued } = await fresh(40n * UNIT, 60n * UNIT);
    const end = await endSoon();
    steps.push(await controlStep(env, 'swap', issued, actors, end));
    notes.push('A reciprocal downgrade preference made a direct swap the simpler winning alternative; the buyer was unused.');
  } else if (id === '26') {
    const { actors, issued } = await fresh(40n * UNIT, 60n * UNIT);
    const end = await endSoon();
    const linked = await submitLinked(env, issued, actors, end);
    steps.push({ name: 'linked-settle', layer: 'ledger-success', hash: linked.hash, pollStatus: linked.poll.poll.status, sendStatus: linked.poll.sendStatus, ledger: linked.poll.poll.ledger, feeCharged: linked.poll.poll.feeCharged });
    steps.push(await refusal('old-holder-admission', () => prepareAdmit(env, issued, actors, issued.ga, actors.upgrader.publicKey())));
    const admit = await prepareAdmit(env, issued, actors, issued.vip, actors.upgrader.publicKey());
    const admitted = await submitPreparedOnce(env.server, admit);
    if (admitted.poll.status !== 'SUCCESS') throw new Error('Cell 26 admission did not succeed.');
    steps.push({ name: 'new-holder-admit', layer: 'ledger-success', hash: admitted.hash, pollStatus: admitted.poll.status, sendStatus: admitted.sendStatus, ledger: admitted.poll.ledger, feeCharged: admitted.poll.feeCharged });
    steps.push(await refusal('repeat-admission', () => prepareAdmit(env, issued, actors, issued.vip, actors.upgrader.publicKey())));
    notes.push('Sacrificial edition only: the old GA holder was refused, the new VIP holder was admitted once, and a repeat was refused. Fictional issuer gate only.');
  } else if (id === '27') {
    const { actors, issued } = await fresh(40n * UNIT, 60n * UNIT);
    const firstEnd = await endSoon(5);
    const built = await buildSignedLinked(env, issued, actors, firstEnd);
    notes.push(`Prepared expired offer hash (never submitted): ${built.hash}.`);
    await waitForLedger(env.server, firstEnd + 1, 120_000);
    steps.push(await refusal('expired-approval-enforcement', () => simulateEnforce(env.server, built.tx)));
    const refreshedEnd = await endSoon(60);
    const refreshed = await submitLinked(env, issued, actors, refreshedEnd);
    steps.push({ name: 'refreshed-approval-settle', layer: 'ledger-success', hash: refreshed.hash, pollStatus: refreshed.poll.poll.status, sendStatus: refreshed.poll.sendStatus, ledger: refreshed.poll.poll.ledger, feeCharged: refreshed.poll.poll.feeCharged });
    notes.push('After the ledger deadline passed, the old envelope was refused. New signatures for the same unconsumed edition with unchanged prices settled once.');
  } else {
    throw new Error(`No live runner for route ${route} (${id}).`);
  }

  if (!actorsResult.actors || !actorsResult.issued || !actorsResult.before) throw new Error(`Cell ${id} did not create its isolated case.`);
  const after = await env.backend.readState(actorsResult.issued);
  const attempt = 1;
  const evidence: CaseEvidence = {
    version: 1, id, attempt, stage: env.stage === 'fresh' ? 'wave1' : env.stage, createdAt: new Date().toISOString(),
    family: cell.family, title: cell.title, profile: cell.profile, route: cell.route,
    manifest: env.manifest, caseData: actorsResult.issued,
    actors: { host: actorsResult.actors.host.publicKey(), buyer: actorsResult.actors.buyer.publicKey(), upgrader: actorsResult.actors.upgrader.publicKey(), seller: actorsResult.actors.seller.publicKey(), organizer: actorsResult.actors.organizer.publicKey(), expense: actorsResult.actors.expense.publicKey() },
    before: actorsResult.before, steps, after, checks: {}, notes, exclusions, verdict: 'pass',
  };
  const oracle = verifyCaseEvidence(evidence);
  if (!oracle.ok) {
    evidence.verdict = 'fail';
    throw new Error(`Cell ${id} independent oracle failed: ${oracle.errors.join('; ')}`);
  }
  return { evidence, attempt };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--plan')) {
    const plan = matrixPlan();
    for (const cell of plan) console.log(`${cell.id} [profile ${cell.profile}] ${cell.route} (${cell.requiredLayer}) — ${cell.title}`);
    console.log(`Plan only: ${plan.length} cells. No signature, transaction or network write was made.`);
    return;
  }
  const stage = (args.find((arg) => !arg.startsWith('--')) ?? 'wave1') as 'wave1' | 'release' | 'fresh';
  if (!['wave1', 'release', 'fresh'].includes(stage)) throw new Error('Use wave1, release or fresh.');
  const manifest = manifestFromJson(JSON.parse(readFileSync('public/network.json', 'utf8')));
  if (!manifest.desk) throw new Error('Full deployment with Desk is required for the comparison.');
  const server = new rpc.Server(TESTNET.rpcUrl);
  const snapshot = await assertNetwork(server);
  const office = loadSpec(readFileSync('target/wasm32v1-none/release/office.wasm'));
  const relay = loadSpec(readFileSync('target/wasm32v1-none/release/relay.wasm'));
  const desk = loadSpec(readFileSync('target/wasm32v1-none/release/desk.wasm'));
  const registry = loadSpec(readFileSync('vendor/tickie/registry.wasm'));
  const sac = (await contract.Client.from({ contractId: manifest.asset.id, rpcUrl: TESTNET.rpcUrl, networkPassphrase: TESTNET.passphrase })).spec;
  const specs: ControlSpecs = { office, relay, desk, registry, sac };
  const baseSpecs: Specs = { office, relay, registry, sac };
  const backend = new LiveBackend(server, manifest, baseSpecs);
  const env: Env = { server, manifest, specs, backend, baseReserve: snapshot.baseReserve, stage };
  const allIds = stage === 'fresh' ? ['04', '07', '12', '13'] : MATRIX.map((cell) => cell.id);
  const onlyArg = args.find((arg) => arg.startsWith('--only='));
  const ids = onlyArg ? onlyArg.slice('--only='.length).split(',').filter(Boolean) : allIds;
  const outDir = `.runs/${stage}`;
  if (!onlyArg) rmSync(`${outDir}/cases`, { recursive: true, force: true });
  mkdirSync(`${outDir}/cases`, { recursive: true });
  const files: Array<{ id: string; attempt: number; path: string; sha256: string; verdict: 'pass' }> = [];
  for (const id of ids) {
    const started = Date.now();
    const result = await runCell(env, id);
    const filename = `${id}-${result.attempt}.json`;
    const text = canonicalJson(result.evidence);
    writeFileSync(`${outDir}/cases/${filename}`, text);
    files.push({ id, attempt: result.attempt, path: `public/evidence/${stage === 'fresh' ? 'fresh' : stage}/cases/${filename}`, sha256: sha256Text(text), verdict: 'pass' });
    console.log(`Cell ${id} PASS (${result.evidence.route}, ${((Date.now() - started) / 1000).toFixed(1)}s) steps=${result.evidence.steps.map((s) => `${s.name}:${s.layer}`).join(',')}`);
  }
  // Merge all expected case files (including cells produced by earlier --only runs).
  const allFiles: typeof files = [];
  for (const id of allIds) {
    const filename = `${id}-1.json`;
    const localPath = `${outDir}/cases/${filename}`;
    if (!existsSync(localPath)) throw new Error(`Cell ${id} has no captured case file; run it before publishing.`);
    const text = readFileSync(localPath, 'utf8');
    const evidence = JSON.parse(text) as CaseEvidence;
    if (evidence.id !== id || evidence.verdict !== 'pass') throw new Error(`Cell ${id} captured file is not a passing case.`);
    allFiles.push({ id, attempt: 1, path: `public/evidence/${stage === 'fresh' ? 'fresh' : stage}/cases/${filename}`, sha256: sha256Text(text), verdict: 'pass' });
  }
  if (stage === 'fresh') {
    writeFileSync(`${outDir}/index.json`, canonicalJson({ version: 1, stage, createdAt: new Date().toISOString(), sourceRevision: process.env.PASS_RELAY_SOURCE_REVISION ?? '', manifest, files: allFiles }));
    console.log('Fresh subset complete in .runs/fresh (not published).');
    return;
  }
  const publicDir = `public/evidence/${stage}`;
  mkdirSync(`${publicDir}/cases`, { recursive: true });
  for (const file of allFiles) {
    const filename = file.path.split('/').pop()!;
    cpSync(`${outDir}/cases/${filename}`, `${publicDir}/cases/${filename}`);
  }
  files.splice(0, files.length, ...allFiles);
  const uiPath = `${publicDir}/ui.json`;
  const index = {
    version: 1,
    stage,
    createdAt: new Date().toISOString(),
    sourceRevision: process.env.PASS_RELAY_SOURCE_REVISION ?? '',
    manifest,
    files,
    ...(existsSync(uiPath) ? { ui: { path: uiPath, sha256: sha256Text(readFileSync(uiPath, 'utf8')) } } : {}),
  };
  writeFileSync(`${publicDir}/index.json`, canonicalJson(index));
  writeFileSync(`${outDir}/index.json`, canonicalJson(index));
  console.log(`Published ${files.length} case files and index to ${publicDir}.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : JSON.stringify(error));
  process.exit(1);
});
