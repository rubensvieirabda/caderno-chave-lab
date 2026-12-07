/**
 * Runner de calibragem local (nao vai para o navegador).
 *
 * Executa o MESMO codigo de visao computacional embutido em index.html contra
 * uma foto real de caderno. Serve para:
 *  - reproduzir o caso 001 (esperado: 84 / 2 = 42) sem enviar imagem para lugar nenhum;
 *  - medir ROI, bbox de tinta, hastes da chave e splits antes/depois de mudancas;
 *  - alimentar o teste tests/calibration/vision.test.mjs.
 *
 * A imagem fica em prints-calibragem/ (ignorada pelo git). Sem a imagem o runner
 * apenas informa "skip", preservando a privacidade do caderno.
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INDEX_PATH = path.join(ROOT, 'index.html');
const DEFAULT_IMAGE = path.join(ROOT, 'prints-calibragem', '001.jpeg');
const WORKER_MARKER = '<script id="vision-worker-source" type="text/plain">';

function readIndexHtml() {
  return fs.readFileSync(INDEX_PATH, 'utf8');
}

export function extractWorkerSource(html) {
  const start = html.indexOf(WORKER_MARKER);
  if (start < 0) throw new Error('vision-worker-source nao encontrado em index.html');
  const from = start + WORKER_MARKER.length;
  const end = html.indexOf('</script>', from);
  if (end < 0) throw new Error('fechamento do vision-worker-source nao encontrado');
  return html.slice(from, end);
}

function extractFunction(html, name) {
  const marker = `function ${name}(`;
  const start = html.indexOf(marker);
  if (start < 0) throw new Error(`funcao ${name} nao encontrada em index.html`);

  let brace = html.indexOf('{', start);
  if (brace < 0) throw new Error(`corpo de ${name} nao encontrado`);
  let depth = 0;
  let end = -1;
  for (let i = brace; i < html.length; i++) {
    const ch = html[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  if (end < 0) throw new Error(`fim de ${name} nao encontrado`);
  return html.slice(start, end);
}

export function loadWorkerFunctions(workerSource) {
  const context = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    self: { postMessage() {} }
  });
  vm.runInContext(workerSource, context, { filename: 'vision-worker-source.js' });
  const names = ['computeOtsuBinary', 'removeRuledLinesAndNoise', 'tracePolylines', 'calibrateSectors', 'extractSectorDigits', 'ocrSectorRects', 'collectInkComponents', 'filterDigitComponents', 'groupDigitComponents'];
  for (const name of names) {
    if (typeof context[name] !== 'function') {
      throw new Error(`funcao ${name} nao exportada pelo worker`);
    }
  }
  return context;
}

function loadDetectInkBlocks(html, debug = false) {
  let src = extractFunction(html, 'detectInkBlocks');
  if (debug) {
    src = src.replace(
      'const scored = merged.map',
      'globalThis.__cclDebugBlocks = { filtered, merged }; const scored = merged.map'
    );
  }
  const sandbox = { console };
  const fn = vm.runInNewContext(`(${src})`, sandbox, { filename: 'detectInkBlocks.js' });
  return { fn, sandbox };
}

function resizeArea(src, sw, sh, dw, dh) {
  if (sw === dw && sh === dh) return new Uint8ClampedArray(src);
  const out = new Uint8ClampedArray(dw * dh * 4);
  const scaleX = sw / dw;
  const scaleY = sh / dh;

  for (let dy = 0; dy < dh; dy++) {
    const y0 = dy * scaleY;
    const y1 = Math.min(sh, (dy + 1) * scaleY);
    const iy0 = Math.floor(y0);
    const iy1 = Math.ceil(y1);
    for (let dx = 0; dx < dw; dx++) {
      const x0 = dx * scaleX;
      const x1 = Math.min(sw, (dx + 1) * scaleX);
      const ix0 = Math.floor(x0);
      const ix1 = Math.ceil(x1);
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let sy = iy0; sy < iy1; sy++) {
        const wy = Math.min(sy + 1, y1) - Math.max(sy, y0);
        if (wy <= 0) continue;
        for (let sx = ix0; sx < ix1; sx++) {
          const wx = Math.min(sx + 1, x1) - Math.max(sx, x0);
          if (wx <= 0) continue;
          const wgt = wx * wy;
          const p = (sy * sw + sx) * 4;
          r += src[p] * wgt;
          g += src[p + 1] * wgt;
          b += src[p + 2] * wgt;
          a += src[p + 3] * wgt;
          n += wgt;
        }
      }
      const o = (dy * dw + dx) * 4;
      out[o] = n ? r / n : 0;
      out[o + 1] = n ? g / n : 0;
      out[o + 2] = n ? b / n : 0;
      out[o + 3] = n ? a / n : 255;
    }
  }
  return out;
}

function cropRgba(src, sw, sx, sy, cw, ch) {
  const out = new Uint8ClampedArray(cw * ch * 4);
  for (let y = 0; y < ch; y++) {
    const srcOff = ((sy + y) * sw + sx) * 4;
    out.set(src.subarray(srcOff, srcOff + cw * 4), y * cw * 4);
  }
  return out;
}

function fakeCanvas(width, height, data) {
  return {
    width,
    height,
    getContext() {
      return {
        getImageData() {
          return { data };
        }
      };
    }
  };
}

const OCR_MODEL_PATH = path.join(ROOT, 'public', 'models', 'mnist-digits.onnx');
let ortNodePromise = null;
let ocrSessionNode = null;

/**
 * Classifica crops 28x28 (Float32Array 784, tinta=1) com o modelo ONNX real.
 * Usa onnxruntime-node apenas para o harness local; o navegador usa ORT Web.
 */
export async function classifyDigitCrops(crops) {
  if (!crops.length) return [];
  if (!fs.existsSync(OCR_MODEL_PATH)) throw new Error('modelo ONNX ausente (public/models/mnist-digits.onnx)');
  if (!ortNodePromise) ortNodePromise = import('onnxruntime-node');
  const ort = await ortNodePromise;
  if (!ocrSessionNode) ocrSessionNode = await ort.InferenceSession.create(OCR_MODEL_PATH);

  const data = new Float32Array(crops.length * 784);
  for (let i = 0; i < crops.length; i++) data.set(crops[i], i * 784);
  const inputName = ocrSessionNode.inputNames[0];
  const outputName = ocrSessionNode.outputNames[0];
  const feeds = {};
  feeds[inputName] = new ort.Tensor('float32', data, [crops.length, 784]);
  const output = await ocrSessionNode.run(feeds);
  const probs = output[outputName].data;

  const results = [];
  for (let i = 0; i < crops.length; i++) {
    let best = 0;
    let bestP = -1;
    for (let k = 0; k < 10; k++) {
      const p = probs[i * 10 + k];
      if (p > bestP) { bestP = p; best = k; }
    }
    results.push({ digit: best, confidence: Number(bestP.toFixed(4)) });
  }
  return results;
}

function assembleOcrReading(extracted, flat, predictions) {
  const names = ['dividend', 'divisor', 'quotient', 'cascade'];
  const reading = { available: true, model: 'mnist-digits.onnx', sectors: {} };
  for (const name of names) {
    const digits = extracted[name] ? extracted[name].digits : [];
    reading.sectors[name] = {
      rect: extracted[name] ? extracted[name].rect : null,
      candidateCount: digits.length,
      boxes: digits.map(d => d.bbox),
      digits: [],
      text: '',
      confidence: 0
    };
  }
  flat.forEach((item, i) => {
    reading.sectors[item.name].digits.push(predictions[i]);
  });
  for (const name of names) {
    const sector = reading.sectors[name];
    if (!sector.digits.length) continue;
    sector.text = sector.digits.map(d => String(d.digit)).join('');
    sector.confidence = Math.min(...sector.digits.map(d => d.confidence));
  }
  return reading;
}

function asciiCrop(crop) {
  const rows = [];
  for (let y = 0; y < 28; y++) {
    let line = '';
    for (let x = 0; x < 28; x++) {
      const v = crop[y * 28 + x];
      line += v > 0.55 ? '#' : v > 0.18 ? '+' : '.';
    }
    rows.push(line);
  }
  return rows;
}

/**
 * Executa a calibragem completa sobre uma imagem.
 * @returns {Promise<object|null>} null quando a imagem local nao existe.
 */
export async function runCalibration({ imagePath = DEFAULT_IMAGE, maxDim = 960, silent = false, debug = false, runOcr = true } = {}) {
  if (!fs.existsSync(imagePath)) {
    if (!silent) console.log(`[calibration] skip: imagem local ausente (${path.relative(ROOT, imagePath)})`);
    return null;
  }

  const html = readIndexHtml();
  const worker = loadWorkerFunctions(extractWorkerSource(html));
  const { fn: detectInkBlocks, sandbox: blockSandbox } = loadDetectInkBlocks(html, debug);

  const decoded = jpeg.decode(fs.readFileSync(imagePath), { useTArray: true });
  const src = new Uint8ClampedArray(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength);
  const scale = Math.min(1, maxDim / Math.max(decoded.width, decoded.height));
  const width = Math.max(1, Math.round(decoded.width * scale));
  const height = Math.max(1, Math.round(decoded.height * scale));
  const rgba = resizeArea(src, decoded.width, decoded.height, width, height);

  const blocks = detectInkBlocks(fakeCanvas(width, height, rgba));
  const selectedBlock = blocks[0] || {
    x: 0,
    y: 0,
    w: Math.round(width / 2),
    h: Math.round(height / 2),
    label: 'Q1'
  };

  const rx = Math.max(0, Math.round(selectedBlock.x));
  const ry = Math.max(0, Math.round(selectedBlock.y));
  const rw = Math.max(24, Math.min(width - rx, Math.round(selectedBlock.w)));
  const rh = Math.max(24, Math.min(height - ry, Math.round(selectedBlock.h)));
  const roi = cropRgba(rgba, width, rx, ry, rw, rh);

  const otsu = worker.computeOtsuBinary(roi, rw, rh);
  const cleanedInfo = worker.removeRuledLinesAndNoise(otsu.binary, rw, rh);
  const vec = worker.tracePolylines(cleanedInfo.cleaned, rw, rh);
  const sectors = worker.calibrateSectors(vec.polylines, cleanedInfo.cleaned, rw, rh);

  // OCR local: mesmos cortes 28x28 do worker, classificados pelo modelo ONNX.
  const extracted = worker.extractSectorDigits(cleanedInfo.cleaned, rw, rh, sectors);
  const flatCrops = [];
  for (const name of ['dividend', 'divisor', 'quotient']) {
    const list = extracted[name] ? extracted[name].digits : [];
    for (const d of list) flatCrops.push({ name, crop: d.crop });
  }
  let ocr = { available: false, reason: 'OCR desativado' };
  if (runOcr && flatCrops.length > 0) {
    try {
      const predictions = await classifyDigitCrops(flatCrops.map(f => f.crop));
      ocr = assembleOcrReading(extracted, flatCrops, predictions);
    } catch (err) {
      ocr = { available: false, reason: err && err.message ? err.message : String(err) };
    }
  } else if (runOcr) {
    ocr = { available: false, reason: 'nenhum digito segmentado' };
  }

  const nonEmptySectors = Object.values(sectors.sectorInk).filter(v => v > 0).length;
  const checks = {
    hasBlocks: blocks.length > 0,
    selectedBlockHasArea: selectedBlock.w * selectedBlock.h > 0.05 * width * height,
    chaveGeometryDetected: sectors.chaveGeometryDetected === true,
    methodIsLLines: sectors.method === 'L-lines',
    splitXInsideInk: sectors.splitNorm.x > 0.35 && sectors.splitNorm.x < 0.65,
    splitYInsideInk: sectors.splitNorm.y > 0.15 && sectors.splitNorm.y < 0.45,
    fourSectorsHaveInk: nonEmptySectors === 4,
    ocrAvailable: ocr.available === true,
    ocrQuotientConfident: !!(ocr.available && ocr.sectors.quotient.text &&
      ocr.sectors.quotient.confidence >= 0.78)
  };

  const report = {
    image: path.relative(ROOT, imagePath),
    sourceSize: { width: decoded.width, height: decoded.height },
    workingSize: { width, height },
    blocks,
    selectedBlock,
    roi: { x: rx, y: ry, w: rw, h: rh },
    otsuThreshold: otsu.threshold,
    binaryInk: otsu.inkPixels,
    cleanedInk: sectors.inkTotal,
    removedLinePixels: cleanedInfo.removedLinePixels,
    noiseRemoved: cleanedInfo.noiseRemoved,
    polylines: vec.polylines.length,
    rdpVertices: vec.rdpVertices,
    sectors,
    ocr,
    checks
  };

  if (debug) {
    report.debugBlocks = blockSandbox.__cclDebugBlocks || null;
    report.debugCleaned = {
      width: rw,
      height: rh,
      base64: Buffer.from(cleanedInfo.cleaned).toString('base64')
    };
    report.debugCrops = {};
    for (const name of ['dividend', 'divisor', 'quotient']) {
      const list = extracted[name] ? extracted[name].digits : [];
      report.debugCrops[name] = list.map(d => ({ bbox: d.bbox, ascii: asciiCrop(d.crop) }));
    }
    const debugRects = worker.ocrSectorRects(sectors, rw, rh);
    report.debugComponents = {};
    for (const name of ['dividend', 'divisor', 'quotient', 'cascade']) {
      const rect = debugRects[name];
      if (!rect) { report.debugComponents[name] = null; continue; }
      const raw = worker.collectInkComponents(cleanedInfo.cleaned, rw, rect);
      const filtered = worker.filterDigitComponents(raw, rect);
      const brief = c => ({ x: c.minX, y: c.minY, w: c.w, h: c.h, area: c.area });
      report.debugComponents[name] = { rect, raw: raw.map(brief), filtered: filtered.map(brief) };
    }
  }

  if (!silent) {
    const fmt = v => JSON.stringify(v);
    console.log(`[calibration] ${report.image} ${report.sourceSize.width}x${report.sourceSize.height} -> ${width}x${height}`);
    console.log(`[calibration] blocos detectados: ${blocks.length} | selecionado: ${selectedBlock.label} @ (${rx},${ry}) ${rw}x${rh}`);
    console.log(`[calibration] Otsu=${otsu.threshold} tinta=${sectors.inkTotal}px polilinhas=${vec.polylines.length}`);
    console.log(`[calibration] bbox=${fmt(sectors.bbox)} H=${fmt(sectors.hLine)} V=${fmt(sectors.vLine)}`);
    console.log(`[calibration] split=(${sectors.splitX},${sectors.splitY}) norm=${fmt(sectors.splitNorm)} metodo=${sectors.method}`);
    console.log(`[calibration] setores=${fmt(sectors.sectorInk)} geometria=${sectors.chaveGeometryDetected ? 'OK' : 'PARCIAL'}`);
    if (ocr.available) {
      const s = name => {
        const v = ocr.sectors[name];
        return v.text ? `${v.text} (${v.confidence.toFixed(2)}, ${v.candidateCount} cand.)` : `nao lido (${v.candidateCount} cand.)`;
      };
      console.log(`[calibration] OCR local: dividendo=${s('dividend')} | divisor=${s('divisor')} | quociente=${s('quotient')}`);
    } else {
      console.log(`[calibration] OCR local indisponivel: ${ocr.reason}`);
    }
    console.log(`[calibration] checks=${fmt(checks)}`);
    const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
    console.log(failed.length === 0 ? '[calibration] RESULTADO: PASS' : `[calibration] RESULTADO: FAIL (${failed.join(', ')})`);
  }

  return report;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const arg = process.argv.find(a => !a.startsWith('-') && a !== process.argv[0] && a !== process.argv[1]);
  const imagePath = arg ? path.resolve(ROOT, arg) : DEFAULT_IMAGE;
  runCalibration({ imagePath }).then(report => {
    if (!report) process.exit(0);
    const failed = Object.values(report.checks).filter(ok => !ok);
    process.exit(failed.length === 0 ? 0 : 1);
  }).catch(err => {
    console.error('[calibration] erro:', err);
    process.exit(1);
  });
}
