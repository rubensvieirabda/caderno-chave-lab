/**
 * Copia os artefatos locais do onnxruntime-web e do OpenCV.js/WASM para
 * public/vendor/, evitando qualquer dependência de CDN em runtime.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORT_DIST = path.join(ROOT, 'node_modules', 'onnxruntime-web', 'dist');
const OPENCV_DIST = path.join(ROOT, 'node_modules', '@techstark', 'opencv-js', 'dist');
const DEST = path.join(ROOT, 'public', 'vendor');

const ORT_FILES = [
  'ort.wasm.min.js',
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm',
  'ort-wasm-simd-threaded.jsep.mjs',
  'ort-wasm-simd-threaded.jsep.wasm'
];

fs.mkdirSync(DEST, { recursive: true });

for (const file of ORT_FILES) {
  const src = path.join(ORT_DIST, file);
  if (!fs.existsSync(src)) {
    console.error(`[assets] arquivo ausente: ${path.relative(ROOT, src)}`);
    process.exit(1);
  }
  fs.copyFileSync(src, path.join(DEST, file));
}

const opencvSrc = path.join(OPENCV_DIST, 'opencv.js');
if (!fs.existsSync(opencvSrc)) {
  console.error(`[assets] arquivo OpenCV ausente: ${path.relative(ROOT, opencvSrc)}`);
  process.exit(1);
}
const opencvDest = path.join(DEST, 'opencv.js');
fs.copyFileSync(opencvSrc, opencvDest);

const opencvPkg = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'node_modules', '@techstark', 'opencv-js', 'package.json'), 'utf8')
);
const opencvSha = crypto.createHash('sha256').update(fs.readFileSync(opencvDest)).digest('hex');

console.log(
  `[assets] ORT (${ORT_FILES.join(', ')}) + OpenCV.js ${opencvPkg.version} (sha256:${opencvSha.slice(0, 12)}...) copiados para public/vendor`
);
