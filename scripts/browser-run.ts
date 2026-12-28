import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function reachable(url: string): Promise<boolean> {
  try {
    const response = await fetch(url);
    return response.ok;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const hosted = args.includes('--hosted');
  const liveIndex = args.indexOf('--live-spec');
  let spec = 'tests/core.spec.ts';
  let stage = 'core';
  if (liveIndex >= 0) {
    const given = args[liveIndex + 1];
    if (!given) throw new Error('Provide a spec path after --live-spec.');
    spec = given;
    stage = spec.split('/').pop()?.replace('.spec.ts', '') ?? 'live';
  } else {
    const given = args.find((arg) => !arg.startsWith('--'));
    if (!given) throw new Error('Provide a stage: core, wave1, candidate or release.');
    stage = given;
  }
  let baseUrl = process.env.PASS_RELAY_URL ?? 'http://127.0.0.1:4173';
  if (hosted || liveIndex < 0) {
    if (!existsSync('.out/live-url.txt')) throw new Error('No checked live URL is available. Run pnpm ship first.');
    baseUrl = readFileSync('.out/live-url.txt', 'utf8').trim();
    if (!/^https:\/\/[a-z0-9.-]+\.vercel\.app$/.test(baseUrl)) throw new Error('The live URL is not an HTTPS Vercel deployment.');
  }
  const uiOut = ['core', 'candidate'].includes(stage) || liveIndex >= 0 ? `.runs/ui/${stage}.json` : `public/evidence/${stage}/ui.json`;
  mkdirSync(dirname(uiOut), { recursive: true });
  let preview: ReturnType<typeof spawn> | null = null;
  if (!baseUrl.startsWith('https://')) {
    if (!(await reachable(`${baseUrl}/`))) {
      preview = spawn('pnpm', ['exec', 'vite', 'preview', '--host', '127.0.0.1', '--port', '4173', '--strictPort'], { stdio: 'ignore' });
      let ready = false;
      for (let i = 0; i < 40; i += 1) {
        await wait(500);
        if (await reachable(`${baseUrl}/`)) { ready = true; break; }
      }
      if (!ready) throw new Error('The local preview server did not become ready.');
    }
  }
  try {
    const result = spawnSync('pnpm', ['exec', 'playwright', 'test', spec], {
      stdio: 'inherit',
      env: { ...process.env, PASS_RELAY_URL: baseUrl, PASS_RELAY_STAGE: stage, PASS_RELAY_UI_OUT: uiOut, CI: '1' },
    });
    if (result.status !== 0) throw new Error(`Browser run failed for ${spec}.`);
    console.log(`Browser run passed for stage ${stage}; observations at ${uiOut}.`);
  } finally {
    if (preview) preview.kill('SIGTERM');
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
