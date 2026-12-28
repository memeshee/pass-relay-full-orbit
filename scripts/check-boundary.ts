import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';

const FORBIDDEN_NAMES = [/^\.env$/, /\.key$/, /\.pem$/, /(^|\/)operator-resolver\.key$/];
const TEXT_EXT = new Set(['.ts', '.tsx', '.js', '.mjs', '.json', '.md', '.css', '.html', '.rs', '.toml', '.yaml', '.yml', '.sh', '.txt', '']);
const findings: string[] = [];

function scan(path: string): void {
  const name = relative('.', path);
  if (FORBIDDEN_NAMES.some((pattern) => pattern.test(name) || pattern.test(`/${name}`))) {
    findings.push(`${name}: forbidden filename`);
    return;
  }
  if (!existsSync(path) || statSync(path).isDirectory()) return;
  if (!TEXT_EXT.has(extname(path)) || statSync(path).size > 2_000_000) return;
  let text: string;
  try { text = readFileSync(path, 'utf8'); } catch { return; }
  const secretPatterns: Array<[string, RegExp]> = [
    ['Stellar secret seed', new RegExp('\\bS[A-Z2-7]{55}\\b')],
    ['GitHub token', new RegExp('(?:gh' + 'p_|github_' + 'pat_)[A-Za-z0-9_]{20,}')],
    ['private key block', new RegExp('-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE ' + 'KEY-----')],
    ['assigned token', new RegExp('(?:GITHUB_' + 'TOKEN|VERCEL_' + 'TOKEN|NETLIFY_' + 'AUTH_TOKEN|SANDBASE_' + 'API_KEY)\\s*=\\s*[^\\s#]{12,}')],
    ['generic API secret', new RegExp('\\b(?:sk|rk)-[A-Za-z0-9]{24,}')],
  ];
  for (const [label, pattern] of secretPatterns) {
    if (pattern.test(text)) findings.push(`${name}: credential-shaped content (${label})`);
  }
}

function walk(dir: string): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    if (['node_modules', 'target', '.git', '.runs', '.out'].includes(entry)) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path);
    else scan(path);
  }
}

const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
for (const file of tracked) scan(file);
const staged = execFileSync('git', ['diff', '--cached', '--name-only', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
for (const file of staged) scan(file);
walk('public');
walk('dist');
const historyNames = execFileSync('git', ['log', '--all', '--pretty=format:', '--name-only'], { encoding: 'utf8' }).split('\n').filter(Boolean);
for (const name of new Set(historyNames)) {
  if (FORBIDDEN_NAMES.some((pattern) => pattern.test(name))) findings.push(`${name}: forbidden filename in git history`);
}

if (findings.length > 0) {
  console.error('Boundary guard failed (filenames/categories only):');
  for (const finding of [...new Set(findings)]) console.error(`- ${finding}`);
  process.exit(1);
}
console.log(`Boundary guard passed: ${tracked.length} tracked files, ${staged.length} staged files, public evidence and dist contain no forbidden names or credential-shaped content.`);
