import { readFileSync } from 'node:fs';
import { contract, rpc } from '@stellar/stellar-sdk';
import { loadSpec, bytesToHex, hexToBytes } from '../stellar/codec';
import { manifestFromJson, readAccount, readContract, readSacBalance, type NetworkManifest } from '../stellar/read';
import { TESTNET } from '../stellar/network';
import { verifyCaseEvidence } from './oracle';
import { readJsonFile, reviveIssuedCase, sha256Text, type CaseEvidence } from './record';
import type { CaseStateView } from '../domain/state';
import type { IssuedCase } from '../stellar/issue';

export interface StageIndex {
  version: 1;
  stage: 'wave1' | 'release';
  createdAt: string;
  sourceRevision: string;
  manifest: NetworkManifest;
  files: Array<{ id: string; attempt: number; path: string; sha256: string; verdict: 'pass' | 'fail' | 'inconclusive' }>;
}

export interface VerificationReport {
  stage: string;
  mode: 'live' | 'offline';
  ok: boolean;
  checkedCases: number;
  errors: string[];
  notes: string[];
}

function fileHash(path: string): string {
  return sha256Text(readFileSync(path, 'utf8'));
}

async function readEvidenceState(server: rpc.Server, manifest: NetworkManifest, reader: string, issued: IssuedCase): Promise<CaseStateView> {
  const registrySpec = loadSpec(readFileSync('vendor/tickie/registry.wasm'));
  const officeSpec = loadSpec(readFileSync('target/wasm32v1-none/release/office.wasm'));
  const relaySpec = loadSpec(readFileSync('target/wasm32v1-none/release/relay.wasm'));
  const [ga, vip, withdrawn, receipt, gaValid, vipValid] = await Promise.all([
    readContract<Record<string, unknown>>(server, registrySpec, manifest.registry.id, 'get_ticket', { ticket_id: issued.ga }, reader),
    readContract<Record<string, unknown>>(server, registrySpec, manifest.registry.id, 'get_ticket', { ticket_id: issued.vip }, reader),
    readContract<boolean>(server, officeSpec, manifest.office.id, 'withdrawn', { event: issued.event }, reader),
    readContract<unknown>(server, relaySpec, manifest.relay.id, 'receipt', { event: issued.event }, reader),
    readContract<boolean>(server, registrySpec, manifest.registry.id, 'is_valid', { ticket_id: issued.ga }, reader),
    readContract<boolean>(server, registrySpec, manifest.registry.id, 'is_valid', { ticket_id: issued.vip }, reader),
  ]);
  const balances: CaseStateView['balances'] = {};
  for (const [name, address] of Object.entries({ buyer: issued.buyer, upgrader: issued.upgrader, seller: issued.seller, organizer: issued.organizer })) {
    balances[name] = { sac: await readSacBalance(server, reader, manifest.asset.id, address), native: await readAccount(server, address) };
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

function compareFinalState(errors: string[], id: string, recorded: CaseStateView, current: CaseStateView): void {
  const gaR = String(recorded.tickets.ga.owner);
  const gaC = String(current.tickets.ga.owner);
  const vipR = String(recorded.tickets.vip.owner);
  const vipC = String(current.tickets.vip.owner);
  if (gaR !== gaC) errors.push(`Cell ${id}: current GA owner ${gaC} differs from recorded ${gaR}.`);
  if (vipR !== vipC) errors.push(`Cell ${id}: current VIP owner ${vipC} differs from recorded ${vipR}.`);
  for (const role of ['buyer', 'upgrader', 'seller', 'organizer']) {
    const a = recorded.balances[role]?.sac;
    const b = current.balances[role]?.sac;
    if (a !== b) errors.push(`Cell ${id}: current ${role} balance ${b} differs from recorded ${a}.`);
  }
  if (String(recorded.tickets.vip.status) !== String(current.tickets.vip.status)) {
    errors.push(`Cell ${id}: current VIP status differs from recorded.`);
  }
}

async function verifySpike(mode: 'live' | 'offline'): Promise<VerificationReport> {
  const report: VerificationReport = { stage: 'spike', mode, ok: false, checkedCases: 2, errors: [], notes: [] };
  const raw = readJsonFile<Record<string, any>>('public/evidence/spike.json');
  const manifest = manifestFromJson(raw.manifest);
  if (mode === 'offline') {
    if (!/^[0-9a-f]{64}$/.test(raw.cases.linked.settlement.transaction.hash)) report.errors.push('Linked settlement hash malformed.');
    if (raw.cases.linked.settlement.transaction.status !== 'SUCCESS') report.errors.push('Linked settlement was not recorded successful.');
    if (raw.cases.withdrawal.withdrawal.transaction.status !== 'SUCCESS') report.errors.push('Seller withdrawal was not recorded successful.');
    if (raw.cases.withdrawal.staleSettlement.transaction.status !== 'FAILED') report.errors.push('Stale settlement was not recorded as an included failure.');
    report.notes.push('Offline mode checks archived consistency only; it does not verify live network records.');
  } else {
    const server = new rpc.Server(TESTNET.rpcUrl);
    const checks = [
      [raw.cases.linked.settlement.transaction.hash, 'SUCCESS'],
      [raw.cases.withdrawal.withdrawal.transaction.hash, 'SUCCESS'],
      [raw.cases.withdrawal.staleSettlement.transaction.hash, 'FAILED'],
    ] as const;
    for (const [hash, expected] of checks) {
      const tx = await server.getTransaction(hash);
      if (tx.status !== expected) report.errors.push(`Transaction ${hash} status ${tx.status}, expected ${expected}.`);
    }
    const linkedCase = reviveIssuedCase(raw.cases.linked.case);
    const state = await readEvidenceState(server, manifest, manifest.deployerPublicKey, linkedCase);
    if (String(state.tickets.ga.owner) !== linkedCase.buyer || String(state.tickets.vip.owner) !== linkedCase.upgrader) report.errors.push('Linked ownership mismatch.');
    const seller = state.balances.seller?.sac;
    if (seller !== '1010000000') report.errors.push(`Linked seller SAC balance mismatch: ${seller}.`);
    const withdrawalCase = reviveIssuedCase(raw.cases.withdrawal.case);
    const withdrawnState = await readEvidenceState(server, manifest, manifest.deployerPublicKey, withdrawalCase);
    if (!withdrawnState.withdrawn || String(withdrawnState.tickets.ga.owner) !== withdrawalCase.upgrader || String(withdrawnState.tickets.vip.owner) !== withdrawalCase.seller) report.errors.push('Withdrawal/stale ownership mismatch.');
    report.notes.push('Live mode checked archived hashes against current RPC and re-read current ownership and balances.');
  }
  report.ok = report.errors.length === 0;
  return report;
}

export async function verifyStage(stage: 'spike' | 'wave1' | 'release', mode: 'live' | 'offline'): Promise<VerificationReport> {
  if (stage === 'spike') return verifySpike(mode);
  const report: VerificationReport = { stage, mode, ok: false, checkedCases: 0, errors: [], notes: [] };
  const indexPath = `public/evidence/${stage}/index.json`;
  let index: StageIndex;
  try {
    index = readJsonFile<StageIndex>(indexPath);
  } catch {
    return { ...report, errors: [`Missing evidence index ${indexPath}.`] };
  }
  if (index.version !== 1 || index.stage !== stage) report.errors.push('Evidence index version or stage is invalid.');
  const manifest = manifestFromJson(index.manifest);
  const currentManifest = manifestFromJson(readJsonFile('public/network.json'));
  if (manifest.relay.id !== currentManifest.relay.id || manifest.office.id !== currentManifest.office.id || manifest.registry.id !== currentManifest.registry.id || manifest.desk?.id !== currentManifest.desk?.id) {
    report.errors.push('Evidence manifest does not match the current public/network.json deployment.');
  }
  const server = mode === 'live' ? new rpc.Server(TESTNET.rpcUrl) : null;
  const ids = new Set<string>();
  for (const file of index.files ?? []) {
    if (ids.has(file.id)) report.errors.push(`Duplicate cell ${file.id} in index.`);
    ids.add(file.id);
    if (!/^[0-9a-f]{64}$/.test(file.sha256)) report.errors.push(`Cell ${file.id} has malformed file digest.`);
    let evidence: CaseEvidence;
    try {
      evidence = readJsonFile<CaseEvidence>(file.path);
    } catch {
      report.errors.push(`Missing case file ${file.path}.`);
      continue;
    }
    if (fileHash(file.path) !== file.sha256) report.errors.push(`Cell ${file.id} file digest mismatch.`);
    if (evidence.id !== file.id || evidence.attempt !== file.attempt || evidence.stage !== stage) report.errors.push(`Cell ${file.id} identity mismatch.`);
    if (evidence.manifest.relay.id !== manifest.relay.id || evidence.manifest.office.id !== manifest.office.id) report.errors.push(`Cell ${file.id} manifest mismatch.`);
    const oracle = verifyCaseEvidence(evidence);
    if (!oracle.ok) report.errors.push(...oracle.errors.map((e) => `Cell ${file.id}: ${e}`));
    if (mode === 'live' && server) {
      for (const step of evidence.steps) {
        if (step.hash && (step.pollStatus === 'SUCCESS' || step.pollStatus === 'FAILED')) {
          const tx = await server.getTransaction(step.hash);
          if (tx.status !== step.pollStatus) report.errors.push(`Cell ${file.id} step ${step.name}: live status ${tx.status}, recorded ${step.pollStatus}.`);
        }
      }
      try {
        const issued = reviveIssuedCase(evidence.caseData as unknown as Record<string, unknown>);
        const current = await readEvidenceState(server, manifest, manifest.deployerPublicKey, issued);
        compareFinalState(report.errors, file.id, evidence.after, current);
      } catch (error) {
        report.errors.push(`Cell ${file.id}: could not re-read live state (${error instanceof Error ? error.message.slice(0, 100) : 'unknown'}).`);
      }
    }
    report.checkedCases += 1;
  }
  for (const id of ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23', '24', '25', '26', '27']) {
    if (!ids.has(id)) report.errors.push(`Cell ${id} is missing from the stage index.`);
  }
  if (mode === 'offline') report.notes.push('Offline mode validates JSON, file digests and the independent accounting oracle only; it is not a live network check.');
  else report.notes.push('Live mode rechecked archived transaction hashes and current Testnet ownership/balances; history outside the RPC retention window is reported as an error.');
  report.ok = report.errors.length === 0;
  return report;
}
