/**
 * Runner de calibragem local compartilhado (suporta JPEG e PNG, sem envio externo).
 *
 * Importa os mesmos módulos TypeScript (`src/app/vision/` e `src/app/domain/`)
 * executados pelo Web Worker Angular no navegador.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import jpeg from 'jpeg-js';
import { decodePng, encodeGrayPng } from './png-decoder.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_IMAGE = path.join(ROOT, 'prints-calibragem', '001.jpeg');
const OCR_MODEL_PATH = path.join(ROOT, 'public', 'models', 'mnist-digits.onnx');
const TESS_DATA_DIR = path.join(ROOT, 'public', 'vendor', 'tesseract');

let sharedModulesPromise = null;
let openCvPromise = null;
let ortNodePromise = null;
let ocrSessionNode = null;
let nodeTessWorkerPromise = null;

export async function loadSharedPipeline() {
  if (!sharedModulesPromise) {
    sharedModulesPromise = (async () => {
      const require = createRequire(import.meta.url);
      const esbuild = require('esbuild');
      const outDir = path.join(ROOT, 'out-tsc');
      fs.mkdirSync(outDir, { recursive: true });
      const outFile = path.join(outDir, `shared-pipeline-${process.pid}.mjs`);

      esbuild.buildSync({
        stdin: {
          contents: `
            export * from './src/app/vision/magic-bytes.ts';
            export * from './src/app/vision/ink-blocks.ts';
            export * from './src/app/vision/notebook-enhancer.ts';
            export * from './src/app/vision/opencv-runtime.ts';
            export * from './src/app/vision/opencv-pipeline.ts';
            export * from './src/app/vision/tesseract-fusion.ts';
            export * from './src/app/domain/chave-engine.ts';
            export * from './src/app/domain/cascade-parser.ts';
            export * from './src/app/domain/audit-policy.ts';
          `,
          resolveDir: ROOT,
          loader: 'ts'
        },
        bundle: true,
        format: 'esm',
        platform: 'node',
        target: 'node24',
        outfile: outFile
      });

      const mod = await import(`${pathToFileURL(outFile).href}?t=${Date.now()}`);
      try {
        fs.unlinkSync(outFile);
      } catch {
        // ignore cleanup errors on Windows
      }
      return mod;
    })();
  }
  return sharedModulesPromise;
}

export async function getOpenCv() {
  if (!openCvPromise) {
    openCvPromise = (async () => {
      const shared = await loadSharedPipeline();
      const mod = await import('@techstark/opencv-js');
      return shared.resolveOpenCvModule(mod.default);
    })();
  }
  return openCvPromise;
}

export async function classifyDigitCrops(crops) {
  if (!crops.length) return [];
  if (!fs.existsSync(OCR_MODEL_PATH)) {
    throw new Error('modelo ONNX ausente (public/models/mnist-digits.onnx)');
  }
  if (!ortNodePromise) ortNodePromise = import('onnxruntime-node');
  const ort = await ortNodePromise;
  if (!ocrSessionNode) {
    ocrSessionNode = await ort.InferenceSession.create(OCR_MODEL_PATH);
  }

  const data = new Float32Array(crops.length * 784);
  for (let i = 0; i < crops.length; i++) data.set(crops[i], i * 784);
  const inputName = ocrSessionNode.inputNames[0];
  const outputName = ocrSessionNode.outputNames[0];
  const feeds = { [inputName]: new ort.Tensor('float32', data, [crops.length, 784]) };
  const output = await ocrSessionNode.run(feeds);
  const probs = output[outputName].data;

  const results = [];
  for (let i = 0; i < crops.length; i++) {
    let best = 0;
    let bestP = -1;
    for (let k = 0; k < 10; k++) {
      const p = probs[i * 10 + k];
      if (p > bestP) {
        bestP = p;
        best = k;
      }
    }
    results.push({ digit: best, confidence: Number(bestP.toFixed(4)) });
  }
  return results;
}

function cropRgba(src, sw, sx, sy, cw, ch) {
  const out = new Uint8ClampedArray(cw * ch * 4);
  for (let y = 0; y < ch; y++) {
    const srcOff = ((sy + y) * sw + sx) * 4;
    out.set(src.subarray(srcOff, srcOff + cw * 4), y * cw * 4);
  }
  return out;
}

function decodeImageBuffer(rawBytes, shared) {
  const magic = shared.validateImageMagicBytes(rawBytes);
  if (!magic.valid) {
    throw new Error('Arquivo inválido pelos Magic Bytes (esperado PNG ou JPEG).');
  }
  if (magic.format === 'image/png') {
    const decoded = decodePng(rawBytes);
    return {
      format: magic.format,
      width: decoded.width,
      height: decoded.height,
      data: decoded.data
    };
  }
  const decoded = jpeg.decode(rawBytes, { useTArray: true });
  return {
    format: magic.format,
    width: decoded.width,
    height: decoded.height,
    data: new Uint8ClampedArray(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength)
  };
}

export async function terminateTesseractWorker() {
  if (!nodeTessWorkerPromise) return;
  const p = nodeTessWorkerPromise;
  nodeTessWorkerPromise = null;
  try {
    const worker = await p;
    await worker.terminate();
  } catch {
    // ignore
  }
}

async function getNodeTesseractWorker() {
  if (!nodeTessWorkerPromise) {
    nodeTessWorkerPromise = (async () => {
      const { createWorker, OEM, PSM } = await import('tesseract.js');
      const worker = await createWorker('eng', OEM.LSTM_ONLY, {
        langPath: TESS_DATA_DIR,
        gzip: true,
        cacheMethod: 'none'
      });
      await worker.setParameters({
        tessedit_char_whitelist: '0123456789',
        tessedit_pageseg_mode: PSM.SINGLE_LINE,
        user_defined_dpi: '180'
      });
      return worker;
    })().catch((err) => {
      nodeTessWorkerPromise = null;
      throw err;
    });
  }
  return nodeTessWorkerPromise;
}

function isBetterNodeHit(candidate, current, expectedDigits) {
  if (!current) return true;
  if (expectedDigits >= 2) {
    const candMatches = candidate.text.length >= expectedDigits;
    const curMatches = current.text.length >= expectedDigits;
    if (candMatches && !curMatches && candidate.confidence >= 0.55) return true;
    if (!candMatches && curMatches && current.confidence >= 0.55) return false;
  }
  return candidate.confidence > current.confidence;
}

async function recognizeNodeGrayCrop(worker, crop, rect, shared, expectedDigits = 1) {
  const { PSM } = await import('tesseract.js');
  const pngBuf = encodeGrayPng(crop.gray, crop.width, crop.height);
  let best = null;
  for (const psm of [PSM.SINGLE_LINE, PSM.SINGLE_WORD, PSM.SPARSE_TEXT]) {
    await worker.setParameters({
      tessedit_char_whitelist: '0123456789',
      tessedit_pageseg_mode: psm
    });
    const res = await worker.recognize(pngBuf, undefined, { text: true, blocks: true });
    const rawDigits = (res.data.text || '').replace(/\D+/g, '');
    if (!rawDigits) continue;
    const conf = Number(Math.max(0, Math.min(0.99, (res.data.confidence || 0) / 100)).toFixed(4));
    const candidate = {
      text: rawDigits,
      confidence: conf,
      digits: shared.makeFallbackDigitBoxes(rawDigits, conf, rect)
    };
    if (isBetterNodeHit(candidate, best, expectedDigits)) {
      best = candidate;
    }
    if (conf >= 0.82 && (expectedDigits <= 1 || rawDigits.length >= expectedDigits)) break;
  }
  return best;
}

async function recognizeNodeCascadeBlock(worker, roiRgba, cleanedMask, w, h, rect, hints, shared) {
  const { PSM } = await import('tesseract.js');
  const crop =
    (cleanedMask ? shared.buildCleanMaskSectorCrop(cleanedMask, w, h, rect, hints, 28) : null) ??
    shared.buildRgbaHighContrastSectorCrop(roiRgba, w, h, rect, hints, 28);
  if (!crop) return [];
  const pngBuf = encodeGrayPng(crop.gray, crop.width, crop.height);
  await worker.setParameters({
    tessedit_char_whitelist: '0123456789',
    tessedit_pageseg_mode: PSM.SINGLE_BLOCK
  });
  const res = await worker.recognize(pngBuf, undefined, { text: true, blocks: true });
  const rows = [];
  for (const blk of res.data.blocks ?? []) {
    for (const para of blk.paragraphs ?? []) {
      for (const line of para.lines ?? []) {
        const clean = (line.text || '').replace(/\D+/g, '');
        if (!clean) continue;
        const lineConf = Number(
          Math.max(0, Math.min(0.99, (line.confidence || res.data.confidence || 0) / 100)).toFixed(4)
        );
        const lineRect = {
          x0: Math.round(crop.rx0 + Math.max(0, line.bbox.x0 - crop.pad) / crop.scale),
          y0: Math.round(crop.ry0 + Math.max(0, line.bbox.y0 - crop.pad) / crop.scale),
          x1: Math.round(crop.rx0 + Math.max(1, line.bbox.x1 - crop.pad) / crop.scale),
          y1: Math.round(crop.ry0 + Math.max(1, line.bbox.y1 - crop.pad) / crop.scale)
        };
        rows.push({
          text: clean,
          confidence: lineConf,
          digits: shared.makeFallbackDigitBoxes(clean, lineConf, lineRect)
        });
      }
    }
  }
  return rows;
}

async function enhanceOcrWithNodeTesseract(artifact, roiRgba, cleanedMask, shared) {
  if (!shared.needsTesseractRefinement(artifact)) return artifact.ocr;
  if (!fs.existsSync(path.join(TESS_DATA_DIR, 'eng.traineddata.gz'))) return artifact.ocr;

  const worker = await getNodeTesseractWorker();
  const nextSectors = {
    dividend: { ...artifact.ocr.sectors.dividend },
    divisor: { ...artifact.ocr.sectors.divisor },
    quotient: { ...artifact.ocr.sectors.quotient },
    cascade: { ...artifact.ocr.sectors.cascade }
  };
  let upgradedAny = false;

  const runLine = async (rect, hints) => {
    const expectedDigits = hints?.length || 1;
    let best = null;
    if (cleanedMask) {
      const cleanCrop = shared.buildCleanMaskSectorCrop(
        cleanedMask,
        artifact.width,
        artifact.height,
        rect,
        hints,
        28
      );
      if (cleanCrop) {
        best = await recognizeNodeGrayCrop(worker, cleanCrop, rect, shared, expectedDigits);
        if (best && best.confidence >= 0.82 && (expectedDigits <= 1 || best.text.length >= expectedDigits)) {
          return best;
        }
      }
    }
    const rgbaCrop = shared.buildRgbaHighContrastSectorCrop(
      roiRgba,
      artifact.width,
      artifact.height,
      rect,
      hints,
      28
    );
    if (rgbaCrop) {
      const rgbaHit = await recognizeNodeGrayCrop(worker, rgbaCrop, rect, shared, expectedDigits);
      if (rgbaHit && isBetterNodeHit(rgbaHit, best, expectedDigits)) best = rgbaHit;
    }
    return best;
  };

  for (const name of ['dividend', 'divisor', 'quotient']) {
    const current = nextSectors[name];
    if (!current?.rect) continue;
    if (current.text && current.confidence >= shared.OCR_ACCEPT_CONFIDENCE) continue;
    const hit = await runLine(current.rect, current.digits);
    const fused = shared.fuseSingleSector(current, hit);
    if (fused.upgraded) {
      nextSectors[name] = fused.sector;
      upgradedAny = true;
    }
  }

  let nextCascadeRows = (artifact.ocr.cascadeRows || []).slice();
  const cascadeRect = nextSectors.cascade?.rect;
  const cascadeNeedsWork =
    nextCascadeRows.length === 0 ||
    nextCascadeRows.some((r) => r.confidence < shared.OCR_ACCEPT_CONFIDENCE) ||
    nextCascadeRows.length >= 5;

  if (cascadeRect && cascadeNeedsWork) {
    if (nextCascadeRows.length > 0) {
      for (let idx = 0; idx < nextCascadeRows.length; idx++) {
        const row = nextCascadeRows[idx];
        if (row.confidence >= shared.OCR_ACCEPT_CONFIDENCE || !row.digits?.length) continue;
        let x0 = Infinity;
        let y0 = Infinity;
        let x1 = -Infinity;
        let y1 = -Infinity;
        for (const d of row.digits) {
          x0 = Math.min(x0, d.bbox.x);
          y0 = Math.min(y0, d.bbox.y);
          x1 = Math.max(x1, d.bbox.x + d.bbox.w);
          y1 = Math.max(y1, d.bbox.y + d.bbox.h);
        }
        const rowRect = {
          x0: Math.max(cascadeRect.x0, x0 - 8),
          y0: Math.max(cascadeRect.y0, y0 - 8),
          x1: Math.min(cascadeRect.x1, x1 + 8),
          y1: Math.min(cascadeRect.y1, y1 + 8)
        };
        const hit = await runLine(rowRect, row.digits);
        const fused = shared.fuseSingleSector(
          {
            rect: rowRect,
            candidateCount: row.digits.length,
            digits: row.digits,
            text: row.text,
            confidence: row.confidence
          },
          hit
        );
        if (fused.upgraded) {
          nextCascadeRows[idx] = {
            text: fused.sector.text,
            confidence: fused.sector.confidence,
            digits: fused.sector.digits
          };
          upgradedAny = true;
        }
      }
    }

    const stillNeedsBlock =
      nextCascadeRows.length === 0 ||
      nextCascadeRows.some((r) => r.confidence < shared.OCR_ACCEPT_CONFIDENCE) ||
      nextCascadeRows.length >= 5;
    if (stillNeedsBlock) {
      const tessRows = await recognizeNodeCascadeBlock(
        worker,
        roiRgba,
        cleanedMask,
        artifact.width,
        artifact.height,
        cascadeRect,
        nextSectors.cascade.digits,
        shared
      );
      if (tessRows.length > 0) {
        if (nextCascadeRows.length === 0) {
          nextCascadeRows = tessRows;
          upgradedAny = true;
        } else {
          const tessAvg =
            tessRows.reduce((acc, r) => acc + r.confidence, 0) / Math.max(1, tessRows.length);
          const onnxAvg =
            nextCascadeRows.reduce((acc, r) => acc + r.confidence, 0) /
            Math.max(1, nextCascadeRows.length);
          const fragmentedResolved =
            nextCascadeRows.length >= 5 &&
            tessRows.length >= 2 &&
            tessRows.length < nextCascadeRows.length &&
            tessAvg >= 0.85;
          if ((tessRows.length >= 2 && tessAvg > onnxAvg + 0.05 && tessAvg >= 0.65) || fragmentedResolved) {
            nextCascadeRows = tessRows;
            upgradedAny = true;
          }
        }
      }
    }
  }

  if (!upgradedAny) return artifact.ocr;
  return {
    ...artifact.ocr,
    model: 'mnist-digits.onnx + tesseract.js-7',
    sectors: nextSectors,
    cascadeRows: nextCascadeRows
  };
}

export async function runCalibration({
  imagePath = DEFAULT_IMAGE,
  maxDim = 960,
  silent = false,
  runOcr = true,
  useTesseract = false,
  question = null
} = {}) {
  if (!fs.existsSync(imagePath)) {
    if (!silent) {
      console.log(`[calibration] skip: imagem local ausente (${path.relative(ROOT, imagePath)})`);
    }
    return null;
  }

  const shared = await loadSharedPipeline();
  const cv = await getOpenCv();

  const rawBytes = new Uint8Array(fs.readFileSync(imagePath));
  const decoded = decodeImageBuffer(rawBytes, shared);
  const resized = shared.resizeRgbaWithOpenCv(cv, decoded.data, decoded.width, decoded.height, maxDim);

  const blocks = shared.detectInkBlocks(resized.rgba, resized.width, resized.height);
  const selectedBlock = blocks[0] || {
    x: 0,
    y: 0,
    w: resized.width,
    h: resized.height,
    label: 'Folha inteira'
  };

  const rx = Math.max(0, Math.round(selectedBlock.x));
  const ry = Math.max(0, Math.round(selectedBlock.y));
  const rw = Math.max(24, Math.min(resized.width - rx, Math.round(selectedBlock.w)));
  const rh = Math.max(24, Math.min(resized.height - ry, Math.round(selectedBlock.h)));
  const roiRgba = cropRgba(resized.rgba, resized.width, rx, ry, rw, rh);

  const enhanced = shared.enhanceNotebookPhotoWithOpenCv(cv, roiRgba, rw, rh);
  const workingRgba = enhanced.rgba;

  const runPass = async (prepFn, sourceRgba) => {
    const preprocessed = prepFn(cv, sourceRgba, rw, rh);
    const geometry = shared.calibrateChaveWithOpenCv(cv, preprocessed.cleaned, rw, rh);
    const extracted = shared.extractSectorDigits(geometry.cleaned, rw, rh, geometry.sectors);
    const flatCrops = [];
    for (const name of ['dividend', 'divisor', 'quotient', 'cascade']) {
      for (const d of extracted[name].digits) {
        flatCrops.push({ name, ...d });
      }
    }

    let passOcr = { available: false, reason: 'OCR desativado', sectors: {}, cascadeRows: [] };
    if (runOcr && flatCrops.length > 0) {
      try {
        const predictions = await classifyDigitCrops(flatCrops.map((f) => f.crop));
        passOcr = shared.assembleOcrReading(extracted, flatCrops, predictions);
      } catch (err) {
        passOcr = {
          available: false,
          reason: err instanceof Error ? err.message : String(err),
          sectors: {},
          cascadeRows: []
        };
      }
    } else if (runOcr) {
      passOcr = { available: false, reason: 'nenhum dígito segmentado', sectors: {}, cascadeRows: [] };
    }
    return { preprocessed, geometry, ocr: passOcr };
  };

  let chosen = await runPass(shared.preprocessAndBinarizeWithOpenCv, workingRgba);
  if (shared.shouldRetryAdaptivePass(chosen.geometry.sectors, chosen.ocr)) {
    const adaptiveEnhanced = await runPass(shared.preprocessAdaptiveWithOpenCv, workingRgba);
    chosen = shared.pickBetterVisionPass(chosen, adaptiveEnhanced);
    if (
      enhanced.report.applied &&
      shared.shouldRetryAdaptivePass(chosen.geometry.sectors, chosen.ocr)
    ) {
      const adaptiveRaw = await runPass(shared.preprocessAdaptiveWithOpenCv, roiRgba);
      chosen = shared.pickBetterVisionPass(chosen, adaptiveRaw);
    }
  }

  const prep = chosen.preprocessed;
  const geom = chosen.geometry;
  const sectors = geom.sectors;
  let ocr = chosen.ocr;

  if (runOcr && useTesseract && ocr.available) {
    const baseArtifact = {
      roiLabel: selectedBlock.label,
      width: rw,
      height: rh,
      polylines: geom.polylines,
      sectors,
      ocr,
      wipedBytesCount: 0,
      otsuThreshold: prep.threshold,
      rawVertices: geom.rawVertices,
      rdpVertices: geom.rdpVertices,
      pipelineVersion: shared.PIPELINE_VERSION,
      enhancement: enhanced.report
    };
    const tessRgba = enhanced.report.applied
      ? shared.enhanceNotebookRgbaFast(roiRgba, rw, rh).rgba
      : roiRgba;
    ocr = await enhanceOcrWithNodeTesseract(baseArtifact, tessRgba, geom.cleaned, shared);
  }

  let audit = null;
  let diagnostic = null;
  if (question) {
    const artifact = {
      roiLabel: selectedBlock.label,
      width: rw,
      height: rh,
      polylines: geom.polylines,
      sectors,
      ocr,
      wipedBytesCount: 0,
      otsuThreshold: prep.threshold,
      rawVertices: geom.rawVertices,
      rdpVertices: geom.rdpVertices,
      pipelineVersion: shared.PIPELINE_VERSION
    };
    audit = shared.decideAudit(artifact, question);
    if (audit.kind === 'AUDITABLE') {
      const tree = shared.buildBrazilianChaveTree(question.dividend, question.divisor, question.mode);
      diagnostic = shared.evaluateChaveAttempt(tree, audit.extracted);
    } else {
      diagnostic = audit.diagnostic;
    }
  }

  const nonEmptySectors = Object.values(sectors.sectorInk).filter((v) => v > 0).length;
  const checks = {
    hasBlocks: blocks.length > 0,
    selectedBlockHasArea: selectedBlock.w * selectedBlock.h > 0.05 * resized.width * resized.height,
    chaveGeometryDetected: sectors.chaveGeometryDetected === true,
    methodIsLLines: sectors.method === 'L-lines',
    splitXInsideInk: sectors.splitNorm.x > 0.25 && sectors.splitNorm.x < 0.75,
    splitYInsideInk: sectors.splitNorm.y > 0.12 && sectors.splitNorm.y < 0.55,
    fourSectorsHaveInk: nonEmptySectors === 4,
    ocrAvailable: ocr.available === true,
    ocrQuotientConfident: !!(
      ocr.available &&
      ocr.sectors.quotient?.text &&
      ocr.sectors.quotient.confidence >= 0.78
    )
  };

  const report = {
    image: path.relative(ROOT, imagePath),
    format: decoded.format,
    sourceSize: { width: decoded.width, height: decoded.height },
    workingSize: { width: resized.width, height: resized.height },
    scale: resized.scale,
    blocks,
    selectedBlock,
    roi: { x: rx, y: ry, w: rw, h: rh },
    otsuThreshold: prep.threshold,
    binaryInk: prep.binaryInk,
    cleanedInk: sectors.inkTotal,
    removedLinePixels: prep.removedLinePixels,
    noiseRemoved: prep.noiseRemoved,
    polylines: geom.polylines.length,
    rawVertices: geom.rawVertices,
    rdpVertices: geom.rdpVertices,
    deskewAngleDeg: geom.deskewAngleDeg,
    sectors,
    ocr,
    audit,
    diagnostic,
    checks
  };

  if (!silent) {
    const fmt = (v) => JSON.stringify(v);
    console.log(`[calibration] ${report.image} (${report.format}) ${report.sourceSize.width}x${report.sourceSize.height} -> ${resized.width}x${resized.height} (scale=${resized.scale.toFixed(3)})`);
    console.log(`[calibration] blocos: ${blocks.length} | selecionado: ${selectedBlock.label} @ (${rx},${ry}) ${rw}x${rh}`);
    console.log(`[calibration] Otsu=${prep.threshold} tinta=${sectors.inkTotal}px polilinhas=${geom.polylines.length} deskew=${geom.deskewAngleDeg}°`);
    console.log(`[calibration] H=${fmt(sectors.hLine)} V=${fmt(sectors.vLine)} split=(${sectors.splitX},${sectors.splitY}) metodo=${sectors.method}`);
    if (ocr.available) {
      const s = (name) => {
        const v = ocr.sectors[name];
        return v?.text ? `${v.text} (${v.confidence.toFixed(2)}, ${v.candidateCount} cand.)` : `não lido (${v?.candidateCount ?? 0} cand.)`;
      };
      const rows = (ocr.cascadeRows || []).map((r) => `${r.text} (${r.confidence.toFixed(2)})`).join(' · ');
      console.log(`[calibration] OCR: dividendo=${s('dividend')} | divisor=${s('divisor')} | quociente=${s('quotient')} | cascata=[${rows}]`);
    } else {
      console.log(`[calibration] OCR indisponível: ${ocr.reason}`);
    }
    if (diagnostic) {
      console.log(`[calibration] Auditoria: ${diagnostic.status} — ${diagnostic.guidance}`);
    }
    const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
    console.log(failed.length === 0 ? '[calibration] RESULTADO: PASS' : `[calibration] RESULTADO: FAIL (${failed.join(', ')})`);
  }

  return report;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const arg = process.argv.find((a) => !a.startsWith('-') && a !== process.argv[0] && a !== process.argv[1]);
  const noTess = process.argv.includes('--no-tesseract');
  const imagePath = arg ? path.resolve(ROOT, arg) : DEFAULT_IMAGE;
  runCalibration({ imagePath, useTesseract: !noTess })
    .then(async (report) => {
      await terminateTesseractWorker();
      if (!report) process.exit(0);
      const failed = Object.values(report.checks).filter((ok) => !ok);
      process.exit(failed.length === 0 ? 0 : 1);
    })
    .catch(async (err) => {
      await terminateTesseractWorker();
      console.error('[calibration] erro:', err);
      process.exit(1);
    });
}
