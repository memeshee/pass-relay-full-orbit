import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { stageRelease } from './stage';

function main(): void {
  const status = execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).trim();
  if (status) throw new Error('Refusing to publish from a dirty tracked working tree. Commit the reviewed source first.');
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const pushed = execFileSync('git', ['rev-parse', 'origin/main'], { encoding: 'utf8' }).trim();
  if (revision !== pushed) throw new Error('Local HEAD is not pushed to origin/main; publish public source first.');
  execFileSync('pnpm', ['run', 'build'], { stdio: 'inherit' });
  const staged = stageRelease(false);
  if (!existsSync('.out/pass-relay-full-orbit/vercel.json')) throw new Error('Static hosting config missing.');
  console.log(`Publishing ${staged.length} public files from ${revision.slice(0, 7)} to a fresh static Vercel project…`);
  const output = execFileSync('pnpm', ['dlx', 'vercel@66.5.0', 'deploy', '.out/pass-relay-full-orbit', '--prod', '--yes'], {
    encoding: 'utf8',
    env: { ...process.env, CI: '1' },
    maxBuffer: 8 * 1024 * 1024,
  });
  const matches = output.match(/https:\/\/[a-zA-Z0-9.-]+\.vercel\.app/g) ?? [];
  if (matches.length === 0) throw new Error(`Could not read the production URL from the deploy output:\n${output.slice(-800)}`);
  // Prefer the short production alias; deployment-specific URLs may be protected by Vercel Authentication.
  const liveUrl = [...matches].sort((a, b) => a.length - b.length)[0]!;
  mkdirSync('.out', { recursive: true });
  writeFileSync('.out/live-url.txt', `${liveUrl}\n`);
  console.log(`Live deployment: ${liveUrl} (source ${revision.slice(0, 7)})`);
}

main();
