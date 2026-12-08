/**
 * Copia os artefatos locais do onnxruntime-web, OpenCV.js/WASM e Tesseract.js
 * (worker + core WASM + modelo eng.traineddata.gz) para public/vendor/,
 * evitando qualquer dependência de CDN em runtime.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ORT_DIST = path.join(ROOT, 'node_modules', 'onnxruntime-web', 'dist');
const OPENCV_DIST = path.join(ROOT, 'node_modules', '@techstark', 'opencv-js', 'dist');
const TESS_DIST = path.join(ROOT, 'node_modules', 'tesseract.js', 'dist');
const TESS_CORE = path.join(ROOT, 'node_modules', 'tesseract.js-core');
const TESS_DATA = path.join(ROOT, 'node_modules', '@tesseract.js-data', 'eng', '4.0.0_best_int');
const DEST = path.join(ROOT, 'public', 'vendor');
const TESS_DEST = path.join(DEST, 'tesseract');

const ORT_FILES = [
  'ort.wasm.min.js',
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm',
  'ort-wasm-simd-threaded.jsep.mjs',
  'ort-wasm-simd-threaded.jsep.wasm'
];

const TESS_CORE_FILES = [
  'tesseract-core-relaxedsimd-lstm.wasm.js',
  'tesseract-core-relaxedsimd-lstm.wasm',
  'tesseract-core-simd-lstm.wasm.js',
  'tesseract-core-simd-lstm.wasm',
  'tesseract-core-lstm.wasm.js',
  'tesseract-core-lstm.wasm'
];

fs.mkdirSync(DEST, { recursive: true });
fs.mkdirSync(TESS_DEST, { recursive: true });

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

const tessWorkerSrc = path.join(TESS_DIST, 'worker.min.js');
if (!fs.existsSync(tessWorkerSrc)) {
  console.error(`[assets] arquivo Tesseract worker ausente: ${path.relative(ROOT, tessWorkerSrc)}`);
  process.exit(1);
}
fs.copyFileSync(tessWorkerSrc, path.join(TESS_DEST, 'worker.min.js'));

for (const file of TESS_CORE_FILES) {
  const src = path.join(TESS_CORE, file);
  if (!fs.existsSync(src)) {
    console.error(`[assets] arquivo Tesseract core ausente: ${path.relative(ROOT, src)}`);
    process.exit(1);
  }
  fs.copyFileSync(src, path.join(TESS_DEST, file));
}

const langSrc = path.join(TESS_DATA, 'eng.traineddata.gz');
if (!fs.existsSync(langSrc)) {
  console.error(`[assets] modelo eng.traineddata.gz ausente: ${path.relative(ROOT, langSrc)}`);
  process.exit(1);
}
fs.copyFileSync(langSrc, path.join(TESS_DEST, 'eng.traineddata.gz'));

const opencvPkg = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'node_modules', '@techstark', 'opencv-js', 'package.json'), 'utf8')
);
const tessPkg = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'node_modules', 'tesseract.js', 'package.json'), 'utf8')
);
const opencvSha = crypto.createHash('sha256').update(fs.readFileSync(opencvDest)).digest('hex');

console.log(
  `[assets] ORT + OpenCV.js ${opencvPkg.version} (sha256:${opencvSha.slice(0, 12)}...) + Tesseract.js ${tessPkg.version} (WASM + eng.traineddata.gz) copiados para public/vendor`
);
