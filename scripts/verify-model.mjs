/**
 * Confere o SHA-256 do modelo ONNX versionado.
 *
 * O build falha se o artefato estiver ausente ou diferente do hash registrado em
 * models/mnist-digits.onnx.sha256. Assim o deploy publicado e exatamente o
 * modelo que foi treinado/avaliado, sem depender de CDN em runtime.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHA_FILE = path.join(ROOT, 'models', 'mnist-digits.onnx.sha256');
const MODEL_FILE = path.join(ROOT, 'public', 'models', 'mnist-digits.onnx');

function fail(message) {
  console.error(`[model] ${message}`);
  process.exit(1);
}

if (!fs.existsSync(SHA_FILE)) fail(`arquivo de hash ausente: ${path.relative(ROOT, SHA_FILE)}`);
if (!fs.existsSync(MODEL_FILE)) fail(`modelo ausente: ${path.relative(ROOT, MODEL_FILE)} (rode ml/train_digits.py)`);

const expected = fs.readFileSync(SHA_FILE, 'utf8').trim().split(/\s+/)[0].toLowerCase();
const actual = crypto.createHash('sha256').update(fs.readFileSync(MODEL_FILE)).digest('hex');

if (!/^[0-9a-f]{64}$/.test(expected)) fail(`hash registrado invalido em ${path.relative(ROOT, SHA_FILE)}`);
if (actual !== expected) {
  fail(`SHA-256 do modelo diverge: esperado ${expected}, obtido ${actual}`);
}

console.log(`[model] OK ${path.relative(ROOT, MODEL_FILE)} (${actual.slice(0, 12)}...)`);
