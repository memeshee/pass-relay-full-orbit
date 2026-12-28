import type { CaseEvidence } from './record';

export interface ComparisonCatalog {
  stage: 'wave1' | 'release';
  createdAt: string;
  manifest: CaseEvidence['manifest'];
  cases: Record<string, CaseEvidence>;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function load(stage: 'wave1' | 'release'): Promise<ComparisonCatalog | null> {
  const response = await fetch(`/evidence/${stage}/index.json`, { headers: { Accept: 'application/json' } });
  if (!response.ok) return null;
  const index = await response.json() as { version?: number; createdAt?: string; manifest?: CaseEvidence['manifest']; files?: Array<{ id: string; path: string; sha256: string; verdict: string }> };
  if (index.version !== 1 || !Array.isArray(index.files) || !index.manifest) return null;
  const cases: Record<string, CaseEvidence> = {};
  for (const file of index.files) {
    const fileResponse = await fetch(`/${file.path.replace(/^public\//, '')}`, { headers: { Accept: 'application/json' } });
    if (!fileResponse.ok) throw new Error(`Saved evidence is unavailable for cell ${file.id}.`);
    const text = await fileResponse.text();
    if (await sha256Hex(text) !== file.sha256) throw new Error(`Saved evidence digest mismatch for cell ${file.id}.`);
    const evidence = JSON.parse(text) as CaseEvidence;
    if (evidence.version !== 1 || evidence.id !== file.id || evidence.verdict !== 'pass' || evidence.manifest.relay.id !== index.manifest.relay.id) {
      throw new Error(`Saved evidence for cell ${file.id} is inconsistent.`);
    }
    cases[file.id] = evidence;
  }
  return { stage, createdAt: index.createdAt ?? '', manifest: index.manifest, cases };
}

/** Prefer the release run when present; otherwise show the dated Wave 1 run. Never mixes deployments. */
export async function loadComparisonCatalog(): Promise<ComparisonCatalog> {
  const release = await load('release');
  if (release) return release;
  const wave1 = await load('wave1');
  if (!wave1) throw new Error('No saved comparison evidence is available in this deployment.');
  return wave1;
}
