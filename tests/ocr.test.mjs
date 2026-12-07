import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  extractWorkerSource,
  loadWorkerFunctions,
  classifyDigitCrops
} from '../scripts/calibration-runner.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const worker = loadWorkerFunctions(extractWorkerSource(HTML));

function blankMask(size = 100) {
  return { mask: new Uint8Array(size * size), size };
}

function paint(mask, size, x0, y0, x1, y1) {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) mask[y * size + x] = 1;
  }
}

function syntheticSectors(size = 100) {
  return {
    bbox: { x: 0, y: 0, w: size, h: size },
    splitX: Math.floor(size / 2),
    splitY: Math.floor(size / 2)
  };
}

function massCenter(crop) {
  let mass = 0, mx = 0, my = 0;
  for (let y = 0; y < 28; y++) {
    for (let x = 0; x < 28; x++) {
      const v = crop[y * 28 + x];
      if (!v) continue;
      mass += v;
      mx += x * v;
      my += y * v;
    }
  }
  return { mass, x: mass ? mx / mass : 0, y: mass ? my / mass : 0 };
}

test('segmentacao: dois digitos no quociente, nada nos setores vazios', () => {
  const { mask, size } = blankMask();
  // Setor do quociente comeca em split+2 = 52.
  paint(mask, size, 60, 60, 68, 80);
  paint(mask, size, 80, 60, 91, 80);

  const extracted = worker.extractSectorDigits(mask, size, size, syntheticSectors(size));

  assert.equal(extracted.dividend.digits.length, 0);
  assert.equal(extracted.divisor.digits.length, 0);
  assert.equal(extracted.quotient.digits.length, 2);

  for (const d of extracted.quotient.digits) {
    assert.equal(d.crop.length, 784);
    const center = massCenter(d.crop);
    assert.ok(center.mass > 40, 'crop normalizado precisa manter tinta');
    assert.ok(Math.abs(center.x - 13.5) < 2.5, `centro X fora do esperado: ${center.x}`);
    assert.ok(Math.abs(center.y - 13.5) < 2.5, `centro Y fora do esperado: ${center.y}`);
  }
});

test('segmentacao: pedacos do mesmo digito sao agrupados', () => {
  const { mask, size } = blankMask();
  paint(mask, size, 60, 60, 66, 80);
  paint(mask, size, 67, 60, 73, 80); // 1 px de folga: mesmo digito

  const extracted = worker.extractSectorDigits(mask, size, size, syntheticSectors(size));
  assert.equal(extracted.quotient.digits.length, 1);
});

test('segmentacao: resto fino da haste encostado na borda e descartado', () => {
  const { mask, size } = blankMask();
  paint(mask, size, 52, 60, 53, 80); // sliver de 1 px na borda esquerda do setor
  paint(mask, size, 60, 60, 68, 80);
  paint(mask, size, 80, 60, 91, 80);

  const extracted = worker.extractSectorDigits(mask, size, size, syntheticSectors(size));
  assert.equal(extracted.quotient.digits.length, 2, 'sliver de borda nao pode virar digito');
});

test('modelo ONNX versionado classifica amostras MNIST conhecidas', async () => {
  const fixturePath = path.join(ROOT, 'tests', 'fixtures', 'mnist-digits.json');
  const fixtures = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
  assert.equal(fixtures.samples.length, 20);

  const crops = fixtures.samples.map(s => Float32Array.from(s.pixels, v => v / 255));
  const predictions = await classifyDigitCrops(crops);

  assert.equal(predictions.length, crops.length);

  // A acuracia do modelo no MNIST completo e ~98,2%, entao uma amostra errada
  // em 20 e esperada. O teste protege contra regressao grosseira (modelo
  // trocado, pre-processamento invertido), nao contra o erro residual.
  const expectedHits = 18;
  let hits = 0;
  for (let i = 0; i < fixtures.samples.length; i++) {
    const expected = fixtures.samples[i].label;
    if (predictions[i].digit === expected) {
      hits++;
      assert.ok(
        predictions[i].confidence > 0.8,
        `amostra ${i}: acertou ${expected} com confianca baixa (${predictions[i].confidence})`
      );
    }
  }
  assert.ok(
    hits >= expectedHits,
    `acuracia nas fixtures abaixo do minimo: ${hits}/${fixtures.samples.length} (esperado >= ${expectedHits})`
  );
});
