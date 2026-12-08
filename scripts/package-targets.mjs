import { execSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_BROWSER_DIR = path.join(ROOT, 'dist', 'app', 'browser');
const PAGES_DIR = path.join(ROOT, 'dist', 'github-pages');
const APACHE_DIR = path.join(ROOT, 'dist', 'apache');
const HTACCESS_SRC = path.join(ROOT, 'deploy', 'apache', '.htaccess');

const ALLOWED_EXTENSIONS = new Set([
  '.html',
  '.js',
  '.mjs',
  '.css',
  '.woff',
  '.woff2',
  '.svg',
  '.png',
  '.ico',
  '.webp',
  '.wasm',
  '.onnx',
  '.gz',
  '.db',
  '.json',
  '.txt'
]);

const BLOCKED_EXTENSIONS = new Set([
  '.map',
  '.ts',
  '.mts',
  '.md',
  '.py',
  '.sql',
  '.jpeg',
  '.jpg',
  '.log'
]);

const BLOCKED_EXACT_PATHS = new Set([
  'data/caderno_chave.db.sha256'
]);

const ALLOWED_GENERATED_PATHS = new Set([
  'SHA256SUMS',
  'release-manifest.json'
]);

const BLOCKED_PREFIXES = [
  'prints-calibragem/',
  'docs/',
  'tests/',
  'scripts/',
  'ml/',
  '.git/',
  '.github/',
  'node_modules/'
];

function walkFiles(dir, baseDir = dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, baseDir));
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, full).replace(/\\/g, '/');
      results.push({ full, rel });
    }
  }
  return results.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function validateAllowedFile(relPath, allowHtaccess = false) {
  const lower = relPath.toLowerCase();
  if (allowHtaccess && lower === '.htaccess') return;
  if (ALLOWED_GENERATED_PATHS.has(relPath)) return;

  for (const prefix of BLOCKED_PREFIXES) {
    if (lower.startsWith(prefix)) {
      throw new Error(`Arquivo bloqueado no pacote por prefixo proibido: ${relPath}`);
    }
  }
  if (BLOCKED_EXACT_PATHS.has(lower)) {
    throw new Error(`Arquivo bloqueado no pacote: ${relPath}`);
  }
  const ext = path.extname(lower);
  if (BLOCKED_EXTENSIONS.has(ext)) {
    throw new Error(`Extensão proibida no pacote publicável (${ext}): ${relPath}`);
  }
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error(`Extensão não permitida pela allowlist (${ext || 'sem extensão'}): ${relPath}`);
  }
}

function getCommitSha() {
  try {
    return execSync('git rev-parse HEAD', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString('utf8')
      .trim();
  } catch {
    return 'unknown';
  }
}

function stageCleanTarget(targetDir, { includeHtaccess = false } = {}) {
  if (!fs.existsSync(SOURCE_BROWSER_DIR)) {
    throw new Error(`Build Angular não encontrado em ${path.relative(ROOT, SOURCE_BROWSER_DIR)}.`);
  }
  const stagingDir = `${targetDir}.staging`;
  fs.rmSync(stagingDir, { recursive: true, force: true });
  fs.mkdirSync(stagingDir, { recursive: true });

  const files = walkFiles(SOURCE_BROWSER_DIR);
  const manifestFiles = [];

  for (const file of files) {
    if (BLOCKED_EXACT_PATHS.has(file.rel)) continue;
    validateAllowedFile(file.rel, false);
    const dest = path.join(stagingDir, file.rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(file.full, dest);
    manifestFiles.push({
      path: file.rel,
      size: fs.statSync(dest).size,
      sha256: sha256File(dest)
    });
  }

  if (includeHtaccess) {
    if (!fs.existsSync(HTACCESS_SRC)) {
      throw new Error(`Arquivo .htaccess ausente em ${path.relative(ROOT, HTACCESS_SRC)}.`);
    }
    const htDest = path.join(stagingDir, '.htaccess');
    fs.copyFileSync(HTACCESS_SRC, htDest);
    manifestFiles.push({
      path: '.htaccess',
      size: fs.statSync(htDest).size,
      sha256: sha256File(htDest)
    });
  }

  // Valida que index.html aponta para o subcaminho esperado e não carrega assets proibidos.
  const indexHtml = fs.readFileSync(path.join(stagingDir, 'index.html'), 'utf8');
  if (!indexHtml.includes('<base href="/caderno-chave-lab/">')) {
    throw new Error('index.html empacotado não contém <base href="/caderno-chave-lab/">');
  }

  const shaLines = manifestFiles
    .slice()
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((f) => `${f.sha256}  ${f.path}`)
    .join('\n');
  fs.writeFileSync(path.join(stagingDir, 'SHA256SUMS'), `${shaLines}\n`);

  const manifest = {
    schemaVersion: 1,
    target: includeHtaccess ? 'apache' : 'github-pages',
    commitSha: getCommitSha(),
    fileCount: manifestFiles.length,
    files: manifestFiles
  };
  fs.writeFileSync(path.join(stagingDir, 'release-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.renameSync(stagingDir, targetDir);

  verifyPublishedDirectory(targetDir, { allowHtaccess: includeHtaccess });
  console.log(`[package] ${path.relative(ROOT, targetDir)} OK (${manifestFiles.length} arquivos, commit ${manifest.commitSha.slice(0, 8)})`);
}

export function verifyPublishedDirectory(dir, { allowHtaccess = false } = {}) {
  if (!fs.existsSync(dir)) {
    throw new Error(`Diretório de destino ausente: ${path.relative(ROOT, dir)}`);
  }
  const files = walkFiles(dir);
  const required = [
    'index.html',
    'data/caderno_chave.db',
    'models/mnist-digits.onnx',
    'wasm/sql-wasm.wasm',
    'wasm/sql-wasm.js',
    'vendor/ort.wasm.min.js',
    'vendor/ort-wasm-simd-threaded.mjs',
    'vendor/ort-wasm-simd-threaded.wasm',
    'vendor/ort-wasm-simd-threaded.jsep.mjs',
    'vendor/ort-wasm-simd-threaded.jsep.wasm',
    'vendor/opencv.js',
    'SHA256SUMS'
  ];
  if (allowHtaccess) required.push('.htaccess');

  const relSet = new Set(files.map((f) => f.rel));
  for (const req of required) {
    if (!relSet.has(req)) {
      throw new Error(`Ativo obrigatório ausente em ${path.relative(ROOT, dir)}: ${req}`);
    }
  }
  for (const f of files) {
    validateAllowedFile(f.rel, allowHtaccess);
  }
  if (!allowHtaccess && relSet.has('.htaccess')) {
    throw new Error('.htaccess não deve ser incluído em dist/github-pages/');
  }
  return files;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const verifyOnly = args.includes('--verify-only');
  const targetIdx = args.indexOf('--target');
  const target = targetIdx >= 0 ? args[targetIdx + 1] : 'all';

  if (verifyOnly) {
    if (fs.existsSync(PAGES_DIR)) verifyPublishedDirectory(PAGES_DIR, { allowHtaccess: false });
    if (fs.existsSync(APACHE_DIR)) verifyPublishedDirectory(APACHE_DIR, { allowHtaccess: true });
    console.log('[package] Verificação de artefatos OK.');
  } else {
    if (target === 'pages' || target === 'all') {
      stageCleanTarget(PAGES_DIR, { includeHtaccess: false });
    }
    if (target === 'apache' || target === 'all') {
      stageCleanTarget(APACHE_DIR, { includeHtaccess: true });
    }
  }
}
