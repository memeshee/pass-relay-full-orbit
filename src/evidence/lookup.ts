import { contract, rpc } from '@stellar/stellar-sdk';
import type { CaseEvidence } from './record';
import { loadSpec, type Spec } from '../stellar/codec';
import { hashWasm, manifestFromJson, readContract, type NetworkManifest } from '../stellar/read';
import { LiveBackend } from '../run/exchange';
import type { CaseStateView } from '../domain/state';
import type { IssuedCase } from '../stellar/issue';

export interface EvidenceHit {
  stage: 'wave1' | 'release';
  evidence: CaseEvidence;
}

export function parseProofHash(value: string): string | null {
  return /^[0-9a-f]{64}$/.test(value) ? value : null;
}

export function parseCaseEvent(value: string): string | null {
  return /^(0|[1-9][0-9]{0,19})$/.test(value) ? value : null;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function loadStage(stage: 'wave1' | 'release'): Promise<{ index: { files: Array<{ path: string; sha256: string }> }; cases: CaseEvidence[] } | null> {
  const indexResponse = await fetch(`/evidence/${stage}/index.json`, { headers: { Accept: 'application/json' } });
  if (!indexResponse.ok) return null;
  const index = await indexResponse.json() as { version?: number; files?: Array<{ path: string; sha256: string }> };
  if (index.version !== 1 || !Array.isArray(index.files)) return null;
  const files = index.files;
  const cases: CaseEvidence[] = [];
  for (const file of files) {
    const response = await fetch(`/${file.path.replace(/^public\//, '')}`, { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`Saved evidence file is unavailable: ${file.path}`);
    const text = await response.text();
    if (await sha256Hex(text) !== file.sha256) throw new Error(`Saved evidence digest mismatch for ${file.path}`);
    const evidence = JSON.parse(text) as CaseEvidence;
    if (evidence.version !== 1 || evidence.verdict !== 'pass') throw new Error('Saved evidence is not a passing versioned case.');
    cases.push(evidence);
  }
  return { index: { files }, cases };
}

/** Resolve a public transaction hash or event id against committed evidence, newest stage first. */
export async function lookupEvidence(kind: 'hash' | 'event', value: string): Promise<EvidenceHit | null> {
  if (kind === 'hash' && !parseProofHash(value)) throw new Error('A proof link needs a 64-character lowercase transaction hash.');
  if (kind === 'event' && !parseCaseEvent(value)) throw new Error('A case link needs a canonical unsigned event number.');
  for (const stage of ['release', 'wave1'] as const) {
    let loaded;
    try { loaded = await loadStage(stage); } catch { continue; }
    if (!loaded) continue;
    const evidence = loaded.cases.find((item) => kind === 'hash' ? item.steps.some((step) => step.hash === value) : String(item.caseData.event) === value);
    if (evidence) return { stage, evidence };
  }
  return null;
}

export function proofPath(hash: string): string {
  return `#proof/${hash}`;
}

export function casePath(event: string): string {
  return `#case/${event}`;
}

export interface LiveCaseHit {
  manifest: NetworkManifest;
  issued: IssuedCase;
  state: CaseStateView;
}

async function loadSpecFromUrl(path: string, expected: string): Promise<Spec> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`Contract interface ${path} is unavailable.`);
  const wasm = new Uint8Array(await response.arrayBuffer());
  if (hashWasm(wasm) !== expected) throw new Error(`Contract interface ${path} does not match the manifest.`);
  return loadSpec(wasm);
}

function asBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (Array.isArray(value)) return Uint8Array.from(value as number[]);
  if (typeof value === 'string') {
    const out = new Uint8Array(value.length / 2);
    for (let i = 0; i < out.length; i += 1) out[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
    return out;
  }
  throw new Error('Invalid ticket identifier in live case.');
}

/** Fresh read-only lookup of an issued fictional case by its public event number. */
async function lookupLiveCaseOnce(event: string): Promise<LiveCaseHit | null> {
  const parsed = parseCaseEvent(event);
  if (!parsed) throw new Error('A case link needs a canonical unsigned event number.');
  const response = await fetch('/network.json', { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error('The live deployment manifest is unavailable.');
  const manifest = manifestFromJson(await response.json());
  if (!manifest.desk) throw new Error('The live comparison deployment is incomplete.');
  const [office, relay, registry] = await Promise.all([
    loadSpecFromUrl('/contracts/office.wasm', manifest.office.wasmSha256),
    loadSpecFromUrl('/contracts/relay.wasm', manifest.relay.wasmSha256),
    loadSpecFromUrl('/contracts/registry.wasm', manifest.registry.wasmSha256),
  ]);
  const server = new rpc.Server(manifest.rpcUrl);
  const reader = manifest.deployerPublicKey;
  let raw: Record<string, unknown>;
  try {
    const result = await readContract<Record<string, unknown>>(server, office, manifest.office.id, 'get_case', { event: BigInt(parsed) }, reader);
    raw = result.value;
  } catch {
    return null;
  }
  const issued: IssuedCase = {
    event: BigInt(String(raw.event)), ga: asBytes(raw.ga), vip: asBytes(raw.vip),
    host: String(raw.host), buyer: String(raw.buyer), upgrader: String(raw.upgrader), seller: String(raw.seller), organizer: String(raw.organizer),
    profile: Number(raw.profile), ga_face: BigInt(String(raw.ga_face)), vip_face: BigInt(String(raw.vip_face)), royalty: Number(raw.royalty), cap_bps: Number(raw.cap_bps), from: BigInt(String(raw.from)), until: BigInt(String(raw.until)),
  };
  const sac = await contract.Client.from({ contractId: manifest.asset.id, rpcUrl: manifest.rpcUrl, networkPassphrase: manifest.passphrase });
  const backend = new LiveBackend(server, manifest, { office, relay, registry, sac: sac.spec });
  const state = await backend.readState(issued);
  return { manifest, issued, state };
}

/** Retry the read-only live lookup; transient RPC/Horizon fetch failures must not become a verdict. */
export async function lookupLiveCase(event: string): Promise<LiveCaseHit | null> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await lookupLiveCaseOnce(event);
    } catch (error) {
      lastError = error;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 1_000 * (attempt + 1)));
    }
  }
  throw lastError;
}
