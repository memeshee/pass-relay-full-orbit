import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const OUT = '.out/pass-relay-full-orbit';
const ALLOWED_TOP = new Set(['index.html', 'assets', 'contracts', 'network.json', 'evidence', 'demo', 'revision.json', 'logo.svg', 'logo.png', 'logo-square.svg', 'logo-square.png', 'favicon.svg', 'favicon.png', 'apple-touch-icon.png']);

function walk(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry.startsWith('.')) throw new Error(`Refusing hidden file or directory in release output: ${relative(base, join(dir, entry))}`);
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...walk(path, base));
    else out.push(relative(base, path));
  }
  return out;
}

function staticHeaders() {
  const root = JSON.parse(readFileSync('vercel.json', 'utf8')) as { headers: unknown[] };
  return {
    version: 2,
    framework: null,
    buildCommand: null,
    installCommand: null,
    headers: root.headers,
  };
}

export function stageRelease(dry = false): string[] {
  if (!existsSync('dist/index.html') || !existsSync('dist/revision.json')) throw new Error('Build the release before staging.');
  const entries = readdirSync('dist');
  for (const entry of entries) {
    if (!ALLOWED_TOP.has(entry)) throw new Error(`Unexpected top-level release entry: ${entry}`);
  }
  const files = walk('dist');
  for (const file of files) {
    if (/(^|\/)\.env|\.key$|\.pem$|^\.git|node_modules|\.runs|\.out/.test(file)) throw new Error(`Disallowed release file: ${file}`);
  }
  if (dry) {
    console.log(`Stage dry run: ${files.length} public files would be copied to ${OUT}/`);
    for (const file of files.slice(0, 30)) console.log(`  ${file}`);
    if (files.length > 30) console.log(`  … ${files.length - 30} more`);
    console.log('  vercel.json (static headers, no build)');
    return files;
  }
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  for (const file of files) {
    const target = join(OUT, file);
    mkdirSync(join(target, '..'), { recursive: true });
    cpSync(join('dist', file), target);
  }
  writeFileSync(join(OUT, 'vercel.json'), `${JSON.stringify(staticHeaders(), null, 2)}\n`);
  console.log(`Staged ${files.length} public files plus static vercel.json in ${OUT}/`);
  return files;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    stageRelease(process.argv.includes('--dry'));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
