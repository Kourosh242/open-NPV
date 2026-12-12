// SPDX-License-Identifier: AGPL-3.0-only
// Dependency-free secret scanner. Fails when a private key, access token, or a forbidden key file
// would be committed. It never prints a matched value, only file, line and rule.
//   node scripts/scan-secrets.mjs              scan the repository
//   node scripts/scan-secrets.mjs --staged     scan only files staged for commit (pre-commit hook)
import { readdir, readFile, stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const SKIP_DIRS = new Set(['node_modules', 'site', '.test-build', '.git', 'playwright-report', 'test-results', 'release']);
// Synthetic fixtures are random bytes by design; generated tables are public format constants.
const SKIP_FILES = [/^tests\/fixtures\//, /^src\/generated\//, /^vendor\//, /^package-lock\.json$/, /\.(png|woff2|bin|z|zip|npvt|npvs)$/i];
const BAD_NAMES = [/\.(pem|key|p12|pfx|jks|keystore|ppk|kdbx)$/i, /(^|\/)id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i, /(^|\/)\.env(\..+)?$/i, /(^|\/)\.npmrc$/i, /(^|\/)\.netrc$/i, /(^|\/)credentials(\.json)?$/i];
const ALLOWED_NAMES = [/(^|\/)\.env\.example$/i];

// Rules are assembled from fragments so this file does not match itself.
const J = (...parts) => parts.join('');
export const RULES = [
  ['private key block', new RegExp(J('-----BEGIN ', '(?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY', '(?: BLOCK)?-----'))],
  ['GitHub token', new RegExp(J('\\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_', '[A-Za-z0-9_]{50,})\\b'))],
  ['AWS access key id', new RegExp(J('\\b(?:AKIA|ASIA)', '[0-9A-Z]{16}\\b'))],
  ['Google API key', new RegExp(J('\\bAIza', '[0-9A-Za-z_-]{35}\\b'))],
  ['Slack token', new RegExp(J('\\bxox[abprs]-', '[0-9A-Za-z-]{10,}'))],
  ['npm token', new RegExp(J('\\bnpm_', '[A-Za-z0-9]{36}\\b'))],
  ['Stripe/Twilio-style secret', new RegExp(J('\\b(?:sk_live_|rk_live_|SK)', '[0-9a-zA-Z]{24,}\\b'))],
  ['credentials in URL', /\bhttps?:\/\/[^\s/:@]{2,}:[^\s/@]{6,}@[a-z0-9.-]+/i],
  ['hard-coded secret assignment', /\b(?:api[_-]?key|secret|passw(?:or)?d|token)\b["']?\s*[:=]\s*["'][A-Za-z0-9+/_=-]{24,}["']/i],
];

/** Returns [{line, rule}] for one text. Exported for the self-test. */
export function scanText(text) {
  const hits = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length > 4000) continue; // minified or binary-looking line
    for (const [rule, pattern] of RULES) if (pattern.test(line)) hits.push({ line: i + 1, rule });
  }
  return hits;
}
export function badName(path) {
  const normalised = path.split(sep).join('/');
  if (ALLOWED_NAMES.some(rx => rx.test(normalised))) return false;
  return BAD_NAMES.some(rx => rx.test(normalised));
}

function selfTest() {
  const samples = [
    [J('-----BEGIN ', 'OPENSSH PRIVATE KEY', '-----'), 'private key block'],
    [J('ghp_', 'a'.repeat(36)), 'GitHub token'],
    [J('AKIA', 'A'.repeat(16)), 'AWS access key id'],
    [J('const apiKey = "', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4', '";'), 'hard-coded secret assignment'],
    [J('https://user:', 'hunter2hunter2', '@example.invalid/x'), 'credentials in URL'],
  ];
  for (const [text, rule] of samples) {
    if (!scanText(text).some(hit => hit.rule === rule)) { console.error(`self-test failed: "${rule}" was not detected`); process.exit(2); }
  }
  for (const clean of ['vless://00000000-0000-4000-8000-000000000000@example.invalid:443', 'const key = derive(salt)', 'sha256: 6e61f062abcdef']) {
    if (scanText(clean).length) { console.error('self-test failed: false positive on clean text'); process.exit(2); }
  }
  for (const name of ['server.pem', 'keys/id_rsa', '.env', '.env.local', '.npmrc']) if (!badName(name)) { console.error(`self-test failed: ${name} should be forbidden`); process.exit(2); }
  if (badName('.env.example')) { console.error('self-test failed: .env.example is allowed'); process.exit(2); }
}

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) yield* walk(join(dir, entry.name)); }
    else if (entry.isFile()) yield join(dir, entry.name);
  }
}
function stagedFiles() {
  const out = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'], { encoding: 'utf8' });
  return out.split('\0').filter(Boolean);
}

async function main() {
  selfTest();
  const files = process.argv.includes('--staged') ? stagedFiles() : (await Array.fromAsync(walk('.'))).map(f => relative('.', f));
  const findings = [];
  for (const file of files) {
    const normalised = file.split(sep).join('/');
    if (badName(normalised)) { findings.push(`${normalised}: forbidden file type (keys, .env and token files must never be committed)`); continue; }
    if (SKIP_FILES.some(rx => rx.test(normalised))) continue;
    let info; try { info = await stat(file); } catch { continue; }
    if (!info.isFile() || info.size > 2 * 1024 * 1024) continue;
    const text = await readFile(file, 'utf8').catch(() => '');
    if (text.includes('\0')) continue;
    for (const hit of scanText(text)) findings.push(`${normalised}:${hit.line}: ${hit.rule}`);
  }
  if (findings.length) {
    console.error('Secret scan FAILED. Values are intentionally not printed:\n' + findings.map(f => '  ' + f).join('\n'));
    console.error('\nRemove the secret, rotate it if it was ever pushed, and use GitHub Actions secrets for CI. See SECURITY.md.');
    process.exit(1);
  }
  console.log(`Secret scan passed (${files.length} files, ${RULES.length} rules, no key files).`);
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
