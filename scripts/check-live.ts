import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

async function main(): Promise<void> {
  const index = process.argv.indexOf('--url');
  const base = (index >= 0 ? process.argv[index + 1] : existsSync('.out/live-url.txt') ? readFileSync('.out/live-url.txt', 'utf8').trim() : undefined)?.replace(/\/$/, '');
  if (!base || !/^https:\/\/[a-z0-9.-]+\.vercel\.app$/.test(base)) throw new Error('Provide a deployed HTTPS Vercel URL or run pnpm ship first.');
  const revision = await fetch(`${base}/revision.json`, { headers: { Accept: 'application/json' } });
  if (!revision.ok) throw new Error(`revision.json unavailable (${revision.status}).`);
  const live = (await revision.json()) as { commit?: string; dirty?: boolean; networkSha256?: string };
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  if (live.commit !== head) throw new Error(`Deployed revision ${String(live.commit).slice(0, 7)} does not match HEAD ${head.slice(0, 7)}.`);
  if (live.dirty) throw new Error('Deployed revision was built from a dirty working tree.');
  const localNetwork = readFileSync('public/network.json', 'utf8');
  const remoteNetwork = await (await fetch(`${base}/network.json`, { headers: { Accept: 'application/json' } })).text();
  if (remoteNetwork.trim() !== localNetwork.trim()) throw new Error('Deployed network manifest does not match the local manifest.');
  for (const path of ['/', '/contracts/office.wasm', '/contracts/relay.wasm', '/contracts/registry.wasm', '/contracts/desk.wasm']) {
    const response = await fetch(`${base}${path}`);
    if (!response.ok) throw new Error(`Public asset ${path} unavailable (${response.status}).`);
  }
  const headers = await fetch(`${base}/`);
  if (headers.headers.get('x-content-type-options') !== 'nosniff') throw new Error('Static security headers were not applied.');
  console.log(`Live check passed: ${base} at ${head.slice(0, 7)} (clean build), manifest and contract interfaces match.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
