// Constrói dist/github-pages duas vezes e compara o SHA256SUMS gerado para garantir reprodutibilidade.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHA_PATH = path.join(ROOT, 'dist', 'github-pages', 'SHA256SUMS');

execSync('npm run build:pages', { cwd: ROOT, stdio: 'inherit' });
const first = fs.readFileSync(SHA_PATH, 'utf8');

execSync('npm run build:pages', { cwd: ROOT, stdio: 'inherit' });
const second = fs.readFileSync(SHA_PATH, 'utf8');

if (first !== second) {
  console.error('[repro] FAIL: SHA256SUMS divergiu entre builds consecutivos.');
  process.exit(1);
}

console.log('[repro] OK: builds consecutivos de dist/github-pages/ são idênticos.');
