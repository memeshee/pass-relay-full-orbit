import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

function main(): void {
  if (!existsSync('dist/index.html') || !existsSync('public/network.json')) {
    throw new Error('Run the production build before writing the revision record.');
  }
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const dirty = execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).trim().length > 0;
  const networkBytes = readFileSync('public/network.json');
  const network = JSON.parse(networkBytes.toString('utf8')) as { office?: { id?: string }; relay?: { id?: string } };
  const revision = {
    version: 1,
    commit,
    dirty,
    builtAt: new Date().toISOString(),
    networkSha256: createHash('sha256').update(networkBytes).digest('hex'),
    office: network.office?.id,
    relay: network.relay?.id,
  };
  writeFileSync('dist/revision.json', `${JSON.stringify(revision, null, 2)}\n`);
  console.log(`Revision record: ${commit.slice(0, 7)}${dirty ? ' (dirty working tree)' : ''}`);
}

main();
