/**
 * Copia os artefatos do onnxruntime-web para public/vendor/.
 *
 * O worker inline carrega o runtime via importScripts() e aponta
 * ort.env.wasm.wasmPaths para essa pasta. Assim nada vem de CDN e o site
 * funciona offline depois do primeiro carregamento, inclusive no subdiretorio
 * do GitHub Pages.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'node_modules', 'onnxruntime-web', 'dist');
const DEST = path.join(ROOT, 'public', 'vendor');

const FILES = [
  'ort.wasm.min.js',
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm'
];

fs.mkdirSync(DEST, { recursive: true });
for (const file of FILES) {
  const src = path.join(DIST, file);
  if (!fs.existsSync(src)) {
    console.error(`[assets] arquivo ausente: ${path.relative(ROOT, src)}`);
    process.exit(1);
  }
  fs.copyFileSync(src, path.join(DEST, file));
}
console.log(`[assets] ORT copiado para public/vendor (${FILES.join(', ')})`);
