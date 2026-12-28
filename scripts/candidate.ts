import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

function run(command: string, args: string[]): void {
  console.log(`\n$ ${command} ${args.join(' ')}`);
  execFileSync(command, args, { stdio: 'inherit' });
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function check(name: string, actual: string, expected: string): void {
  if (actual !== expected) throw new Error(`${name} digest mismatch: ${actual} != ${expected}`);
}

function main(): void {
  const manifest = JSON.parse(readFileSync('public/network.json', 'utf8')) as {
    registry: { wasmSha256: string }; office: { wasmSha256: string }; relay: { wasmSha256: string }; desk: { wasmSha256: string };
  };
  check('registry public WASM', sha256(readFileSync('public/contracts/registry.wasm')), manifest.registry.wasmSha256);
  check('office public WASM', sha256(readFileSync('public/contracts/office.wasm')), manifest.office.wasmSha256);
  check('relay public WASM', sha256(readFileSync('public/contracts/relay.wasm')), manifest.relay.wasmSha256);
  check('desk public WASM', sha256(readFileSync('public/contracts/desk.wasm')), manifest.desk.wasmSha256);
  check('office release WASM', sha256(readFileSync('target/wasm32v1-none/release/office.wasm')), manifest.office.wasmSha256);
  check('relay release WASM', sha256(readFileSync('target/wasm32v1-none/release/relay.wasm')), manifest.relay.wasmSha256);
  check('desk release WASM', sha256(readFileSync('target/wasm32v1-none/release/desk.wasm')), manifest.desk.wasmSha256);
  check('registry vendor WASM', sha256(readFileSync('vendor/tickie/registry.wasm')), manifest.registry.wasmSha256);
  run('pnpm', ['exec', 'tsc', '--noEmit']);
  run('pnpm', ['exec', 'vitest', 'run']);
  run('pnpm', ['run', 'build']);
  run('pnpm', ['run', 'stage', '--dry']);
  run('pnpm', ['guard']);
  run('pnpm', ['exec', 'playwright', 'test', 'tests/quote.spec.ts', 'tests/compare.spec.ts', 'tests/first-use.spec.ts', 'tests/visual.spec.ts', 'tests/access.spec.ts']);
  console.log('\nCandidate checks passed: toolchain, unit tests, pinned WASM parity, guarded static staging and local browser checks.');
}

try { main(); } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exit(1); }
