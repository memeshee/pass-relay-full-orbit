import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { CaseStateView } from '../domain/state';
import type { IssuedCase } from '../stellar/issue';
import type { NetworkManifest } from '../stellar/read';

export interface EvidenceStep {
  name: string;
  layer: 'client-stop' | 'simulated-rejection' | 'rpc-rejected' | 'ledger-failed' | 'ledger-success' | 'unknown';
  hash?: string;
  sendStatus?: string;
  pollStatus?: 'SUCCESS' | 'FAILED' | 'UNKNOWN';
  ledger?: number;
  feeCharged?: string;
  error?: string;
  note?: string;
}

export interface CaseEvidence {
  version: 1;
  id: string;
  attempt: number;
  stage: 'wave1' | 'release';
  createdAt: string;
  family: string;
  title: string;
  profile: number;
  route: string;
  manifest: NetworkManifest;
  caseData: IssuedCase;
  actors: { host: string; buyer: string; upgrader: string; seller: string; organizer: string; expense?: string };
  before: CaseStateView;
  steps: EvidenceStep[];
  after: CaseStateView;
  checks: Record<string, boolean>;
  notes: string[];
  exclusions: string[];
  verdict: 'pass' | 'fail' | 'inconclusive';
}

export function jsonSafe(value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Uint8Array) return Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('');
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, valueAtKey] of Object.entries(value as Record<string, unknown>)) out[key] = jsonSafe(valueAtKey);
    return out;
  }
  return value;
}

export function sha256Text(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export function canonicalJson(value: unknown): string {
  return `${JSON.stringify(jsonSafe(value), null, 2)}\n`;
}

export function writeEvidenceFile(path: string, value: unknown): { path: string; sha256: string } {
  const text = canonicalJson(value);
  return { path, sha256: sha256Text(text) };
}

export function readJsonFile<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

export function reviveIssuedCase(raw: Record<string, unknown>): IssuedCase {
  const bytes = (value: unknown): Uint8Array => {
    if (value instanceof Uint8Array) return value;
    if (Array.isArray(value)) return Uint8Array.from(value as number[]);
    if (typeof value === 'string') {
      const out = new Uint8Array(value.length / 2);
      for (let i = 0; i < out.length; i += 1) out[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
      return out;
    }
    throw new Error('Invalid ticket ID bytes in evidence.');
  };
  return {
    event: BigInt(raw.event as string),
    ga: bytes(raw.ga),
    vip: bytes(raw.vip),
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
