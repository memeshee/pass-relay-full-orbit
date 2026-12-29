import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Read-only public release check. It never calls Friendbot, signs, deploys,
 * submits or opens registration/submission flows. Online mode only performs
 * HTTP GET reads against the checked public deployment and public links.
 */

const LIVE_URL = 'https://pass-relay-full-orbit.vercel.app';
const SAFE_EXTERNAL_HOSTS = new Set([
  'github.com',
  'stellar.org',
  'www.stellar.org',
  'developers.stellar.org',
  'stellar.expert',
  'bigearsfestival.org',
]);
const UNSAFE_URL = /(?:^|\/)(?:submit|submission|signup|sign-up|register|registration|login|signin|sign-in|logout|transfer|withdraw|delete|settings)(?:\/|$|\?)/i;

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

function fail(message: string): never {
  throw new Error(message);
}

function extractLinks(markdown: string): string[] {
  const links = new Set<string>();
  for (const match of markdown.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    if (match[1]) links.add(match[1]);
  }
  for (const match of markdown.matchAll(/https?:\/\/[^\s)>`"']+/g)) {
    const value = match[0];
    if (value) links.add(value.replace(/[.,;]+$/, ''));
  }
  return [...links];
}

function checkLinkSafety(urlText: string): void {
  if (urlText.startsWith('#')) return;
  if (urlText.startsWith('/') || (!/^[a-z]+:/i.test(urlText))) {
    const clean = urlText.split('#')[0]?.split('?')[0] ?? '';
    if (clean && !existsSync(resolve(clean))) fail(`Local link target is missing: ${urlText}`);
    return;
  }
  const url = new URL(urlText);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1')) {
    fail(`Unexpected link protocol: ${urlText}`);
  }
  if (url.hostname === '127.0.0.1') return;
  if (!SAFE_EXTERNAL_HOSTS.has(url.hostname) && url.hostname !== new URL(LIVE_URL).hostname) {
    fail(`External host is not allowlisted for read-only checks: ${url.hostname}`);
  }
  if (UNSAFE_URL.test(url.pathname)) fail(`Refusing to automate a write/signup/submission URL: ${urlText}`);
}

interface NetworkManifest {
  relay: { id: string; wasmSha256: string };
  office: { id: string; wasmSha256: string };
  registry: { id: string; wasmSha256: string };
  desk?: { id: string; wasmSha256: string };
  asset: { id: string };
}

interface StageIndex {
  version: number;
  stage: string;
  sourceRevision: string;
  manifest: NetworkManifest;
  files: Array<{ id: string; path: string; sha256: string }>;
  ui?: { path: string; sha256: string };
}

async function localChecks(): Promise<void> {
  const readme = readFileSync('README.md', 'utf8');
  const links = extractLinks(readme);
  if (!links.length) fail('README has no links.');
  for (const link of links) checkLinkSafety(link);
  for (const required of [LIVE_URL, '#compare', '#host', '#proof/', 'public/evidence/release/index.json', 'public/evidence/wave1/index.json']) {
    if (!readme.includes(required)) fail(`README is missing expected public reference: ${required}`);
  }
  if (!readme.includes('pnpm verify:proof release')) fail('README does not document release proof verification.');

  const network = readJson<NetworkManifest>('public/network.json');
  for (const [name, contract] of Object.entries({ office: network.office, relay: network.relay, registry: network.registry, desk: network.desk })) {
    if (!contract) fail(`Network manifest is missing ${name}.`);
    const wasmPath = `public/contracts/${name}.wasm`;
    if (!existsSync(wasmPath)) fail(`Pinned contract interface is missing: ${wasmPath}`);
    const digest = sha256(readFileSync(wasmPath));
    if (digest !== contract.wasmSha256) fail(`Contract interface digest mismatch for ${name}.`);
  }

  const release = readJson<StageIndex>('public/evidence/release/index.json');
  if (release.version !== 1 || release.stage !== 'release') fail('Release evidence index header is invalid.');
  if (!release.sourceRevision) fail('Release evidence has no source revision.');
  if (release.files.length !== 27) fail(`Release evidence has ${release.files.length} cases, expected 27.`);
  if (release.manifest.relay.id !== network.relay.id || release.manifest.office.id !== network.office.id || release.manifest.registry.id !== network.registry.id || release.manifest.desk?.id !== network.desk?.id) {
    fail('Release evidence manifest does not match public/network.json.');
  }
  const seen = new Set<string>();
  for (const file of release.files) {
    if (seen.has(file.id)) fail(`Duplicate release case ${file.id}.`);
    seen.add(file.id);
    if (!existsSync(file.path)) fail(`Release case file is missing: ${file.path}`);
    if (sha256(readFileSync(file.path)) !== file.sha256) fail(`Release case digest mismatch: ${file.path}`);
  }
  if (!release.ui) fail('Release index does not include the hosted browser run digest.');
  if (!existsSync(release.ui.path)) fail(`Release browser record is missing: ${release.ui.path}`);
  if (sha256(readFileSync(release.ui.path)) !== release.ui.sha256) fail('Release browser record digest mismatch.');
  if (!existsSync('public/demo/pass-relay-demo.mp4')) fail('Demo video is missing: public/demo/pass-relay-demo.mp4');
  if (!existsSync('public/demo/pass-relay-demo.srt')) fail('Demo subtitles are missing: public/demo/pass-relay-demo.srt');

  try {
    execFileSync('git', ['cat-file', '-e', `${release.sourceRevision}^{commit}`], { stdio: 'ignore' });
  } catch {
    fail(`Release source revision ${release.sourceRevision} is not present in this repository.`);
  }
  console.log(`Local public check passed: ${release.files.length} release cases, README links, manifest and pinned interfaces.`);
}

async function fetchChecked(url: string, expectedStatus = 200): Promise<Response> {
  const response = await fetch(url, { redirect: 'follow', headers: { Accept: '*/*', 'User-Agent': 'pass-relay-public-check/1.0' } });
  if (response.status !== expectedStatus) fail(`GET ${url} returned ${response.status}, expected ${expectedStatus}.`);
  return response;
}

async function onlineChecks(): Promise<void> {
  await localChecks();
  const base = existsSync('.out/live-url.txt') ? readFileSync('.out/live-url.txt', 'utf8').trim().replace(/\/$/, '') : LIVE_URL;
  if (!/^https:\/\/[a-z0-9.-]+\.vercel\.app$/.test(base)) fail('Public base URL is not an HTTPS Vercel deployment.');
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

  const revision = await (await fetchChecked(`${base}/revision.json`)).json() as { commit?: string; dirty?: boolean };
  if (revision.commit !== head) fail(`Live revision ${String(revision.commit).slice(0, 7)} does not match HEAD ${head.slice(0, 7)}.`);
  if (revision.dirty) fail('Live revision was built from a dirty working tree.');

  const localNetwork = readFileSync('public/network.json', 'utf8').trim();
  const remoteNetwork = (await (await fetchChecked(`${base}/network.json`)).text()).trim();
  if (remoteNetwork !== localNetwork) fail('Live network manifest differs from the local manifest.');

  const network = readJson<NetworkManifest>('public/network.json');
  for (const [name, contract] of Object.entries({ office: network.office, relay: network.relay, registry: network.registry, desk: network.desk })) {
    if (!contract) fail(`Network manifest is missing ${name}.`);
    const response = await fetchChecked(`${base}/contracts/${name}.wasm`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (sha256(bytes) !== contract.wasmSha256) fail(`Live contract interface digest mismatch for ${name}.`);
  }

  const localIndexText = readFileSync('public/evidence/release/index.json', 'utf8');
  const remoteIndexText = await (await fetchChecked(`${base}/evidence/release/index.json`)).text();
  if (remoteIndexText.trim() !== localIndexText.trim()) fail('Live release evidence index differs from the local file.');
  const release = JSON.parse(localIndexText) as StageIndex;
  for (const file of release.files) {
    const remotePath = file.path.replace(/^public\//, '');
    const bytes = new Uint8Array(await (await fetchChecked(`${base}/${remotePath}`)).arrayBuffer());
    if (sha256(bytes) !== file.sha256) fail(`Live evidence digest mismatch: ${remotePath}`);
  }
  if (release.ui) {
    const remotePath = release.ui.path.replace(/^public\//, '');
    const bytes = new Uint8Array(await (await fetchChecked(`${base}/${remotePath}`)).arrayBuffer());
    if (sha256(bytes) !== release.ui.sha256) fail(`Live browser evidence digest mismatch: ${remotePath}`);
  }

  const home = await fetchChecked(`${base}/`);
  const html = await home.text();
  if (!/<div id="root">/.test(html)) fail('Live home page does not contain the application mount point.');
  const video = await fetch(`${base}/demo/pass-relay-demo.mp4`, { method: 'HEAD' });
  if (video.status !== 200 || !String(video.headers.get('content-type')).includes('video/mp4')) {
    fail(`Live demo video is unavailable or not video/mp4 (status ${video.status}).`);
  }
  const subtitles = await fetchChecked(`${base}/demo/pass-relay-demo.srt`);
  if (!String(subtitles.headers.get('content-type')).match(/text\/plain|application\/octet-stream|application\/x-subrip/)) fail('Live demo subtitles have an unexpected content type.');

  const readme = readFileSync('README.md', 'utf8');
  const links = extractLinks(readme);
  const external = [...new Set(links.filter((link) => /^https?:\/\//.test(link) && !link.startsWith(base)))];
  for (const link of external) {
    if (link.startsWith('http://127.0.0.1')) continue;
    checkLinkSafety(link);
    const response = await fetch(link, { redirect: 'follow', headers: { Accept: '*/*', 'User-Agent': 'pass-relay-public-check/1.0' } });
    if (response.status >= 400) fail(`Public link ${link} returned ${response.status}.`);
  }
  for (const fragment of ['#compare', '#host', '#proof/a5c2af6740ca604b7e5bfd771a88b9d2044f73fa523ba14e515ac11eeb6d1682']) {
    const response = await fetchChecked(`${base}/${fragment}`);
    const body = await response.text();
    if (!/<div id="root">/.test(body)) fail(`Live fragment ${fragment} did not return the static app shell.`);
  }
  console.log(`Online public check passed: ${base} at ${head.slice(0, 7)}, ${release.files.length} evidence files, ${external.length} external links.`);
}

async function main(): Promise<void> {
  if (process.argv.includes('--local')) await localChecks();
  else await onlineChecks();
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
