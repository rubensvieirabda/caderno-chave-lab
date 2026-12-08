/// <reference lib="webworker" />

import * as ort from 'onnxruntime-web';
import { PIPELINE_VERSION } from '../domain/chave-engine';
import type { OcrReading } from '../domain/models';
import { validateImageMagicBytes } from './magic-bytes';
import {
  assembleOcrReading,
  calibrateChaveWithOpenCv,
  extractSectorDigits,
  preprocessAndBinarizeWithOpenCv
} from './opencv-pipeline';
import {
  OCR_MODEL_VERSION,
  OPENCV_BUILD_VERSION,
  OPENCV_PREPROCESSING_VERSION,
  loadOpenCvInWorker
} from './opencv-runtime';
import type { VisionWorkerRequest, VisionWorkerResponse } from './worker-protocol';

let ocrSessionPromise: Promise<ort.InferenceSession> | null = null;
const cancelledRunIds = new Set<string>();

function ensureOcrSession(assetBase: string): Promise<ort.InferenceSession> {
  if (ocrSessionPromise) return ocrSessionPromise;
  ocrSessionPromise = (async () => {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = `${assetBase}vendor/`;
    return ort.InferenceSession.create(`${assetBase}models/mnist-digits.onnx`, {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all'
    });
  })().catch((err) => {
    ocrSessionPromise = null;
    throw err;
  });
  return ocrSessionPromise;
}

function post(msg: VisionWorkerResponse): void {
  self.postMessage(msg);
}

self.onmessage = async (event: MessageEvent<VisionWorkerRequest>) => {
  const req = event.data;
  if (req.type === 'cancel') {
    cancelledRunIds.add(req.runId);
    return;
  }

  const { runId, rawBytesBuffer, rgbaBuffer, width, height, roiLabel, assetBase } = req;
  const rawBytes = new Uint8Array(rawBytesBuffer);
  const rgba = new Uint8ClampedArray(rgbaBuffer);
  let cleanedBuffer: Uint8Array | null = null;
  let deskewedBuffer: Uint8Array | null = null;
  const flatCropsToWipe: Float32Array[] = [];

  const wipeBuffers = (): number => {
    const total =
      rawBytes.byteLength +
      rgba.byteLength +
      (cleanedBuffer?.byteLength ?? 0) +
      (deskewedBuffer?.byteLength ?? 0);
    rawBytes.fill(0);
    rgba.fill(0);
    cleanedBuffer?.fill(0);
    deskewedBuffer?.fill(0);
    for (const crop of flatCropsToWipe) crop.fill(0);
    return total;
  };

  try {
    post({
      type: 'progress',
      runId,
      percent: 10,
      stage: 'CDR',
      log: '[CDR] Validando Magic Bytes do container e descartando metadados EXIF/ancilares...'
    });

    const magic = validateImageMagicBytes(rawBytes);
    if (!magic.valid) {
      const wiped = wipeBuffers();
      post({
        type: 'error',
        runId,
        wipedBytesCount: wiped,
        log: '[SEC] Magic Bytes inválidos detectados no Web Worker. Operação abortada.',
        errorMessage: 'Arquivo inválido: Magic Bytes não correspondem a PNG ou JPEG real.'
      });
      return;
    }

    if (cancelledRunIds.has(runId)) {
      const wiped = wipeBuffers();
      post({
        type: 'cancelled',
        runId,
        wipedBytesCount: wiped,
        log: '[SEC] Processamento cancelado pelo usuário; buffers descartados.'
      });
      return;
    }

    post({
      type: 'log',
      runId,
      log: `[CDR] Assinatura binária validada (${magic.label}). Payload: ${rawBytes.length} bytes.`
    });

    post({
      type: 'progress',
      runId,
      percent: 28,
      stage: 'CV',
      log: `[CV] Inicializando OpenCV.js (${OPENCV_BUILD_VERSION}) e normalizando iluminação em ${width}x${height}px...`
    });

    const cv = await loadOpenCvInWorker(assetBase);
    if (cancelledRunIds.has(runId)) {
      const wiped = wipeBuffers();
      post({
        type: 'cancelled',
        runId,
        wipedBytesCount: wiped,
        log: '[SEC] Processamento cancelado após carga do OpenCV; buffers descartados.'
      });
      return;
    }

    const prep = preprocessAndBinarizeWithOpenCv(cv, rgba, width, height);
    cleanedBuffer = prep.cleaned;

    post({
      type: 'progress',
      runId,
      percent: 50,
      stage: 'ROI',
      log: `[ROI] Área ${roiLabel} | Otsu=${prep.threshold} | Pautas removidas=${prep.removedLinePixels}px | Ruído=${prep.noiseRemoved}px.`
    });

    post({
      type: 'progress',
      runId,
      percent: 70,
      stage: 'VEC',
      log: '[VEC] Extraindo contornos OpenCV, pontuando hastes da chave e corrigindo inclinação...'
    });

    const geom = calibrateChaveWithOpenCv(cv, prep.cleaned, width, height);
    deskewedBuffer = geom.cleaned;

    if (cancelledRunIds.has(runId)) {
      const wiped = wipeBuffers();
      post({
        type: 'cancelled',
        runId,
        wipedBytesCount: wiped,
        log: '[SEC] Processamento cancelado antes da inferência ONNX; buffers descartados.'
      });
      return;
    }

    post({
      type: 'progress',
      runId,
      percent: 88,
      stage: 'OCR',
      log: '[OCR] Segmentando dígitos por setor e classificando localmente com ONNX Runtime Web/WASM...'
    });

    const extracted = extractSectorDigits(geom.cleaned, width, height, geom.sectors);
    const flat = (['dividend', 'divisor', 'quotient', 'cascade'] as const).flatMap((name) =>
      extracted[name].digits.map((digit) => {
        flatCropsToWipe.push(digit.crop);
        return { name, ...digit };
      })
    );

    let ocr: OcrReading;
    if (flat.length === 0) {
      ocr = assembleOcrReading(extracted, [], []);
    } else {
      try {
        const session = await ensureOcrSession(assetBase);
        const inputName = session.inputNames?.[0] || 'input';
        const outputName = session.outputNames?.[0] || 'probs';
        const data = new Float32Array(flat.length * 784);
        for (let i = 0; i < flat.length; i++) {
          data.set(flat[i].crop, i * 784);
        }

        const feeds: Record<string, ort.Tensor> = {};
        feeds[inputName] = new ort.Tensor('float32', data, [flat.length, 784]);
        const output = await session.run(feeds).finally(() => {
          data.fill(0);
        });
        const probs = output[outputName].data as Float32Array;
        const predictions = flat.map((_, i) => {
          let best = 0;
          let bestP = -1;
          for (let k = 0; k < 10; k++) {
            const p = probs[i * 10 + k];
            if (p > bestP) {
              bestP = p;
              best = k;
            }
          }
          return { digit: best, confidence: Number(bestP.toFixed(4)) };
        });
        ocr = assembleOcrReading(extracted, flat, predictions);
      } catch (err) {
        ocr = {
          available: false,
          reason: err instanceof Error ? err.message : 'Falha ao carregar ou executar o modelo ONNX local.',
          model: 'mnist-digits.onnx',
          modelVersion: OCR_MODEL_VERSION,
          preprocessingVersion: OPENCV_PREPROCESSING_VERSION,
          sectors: {
            dividend: { rect: extracted.dividend.rect, candidateCount: 0, digits: [], text: '', confidence: 0 },
            divisor: { rect: extracted.divisor.rect, candidateCount: 0, digits: [], text: '', confidence: 0 },
            quotient: { rect: extracted.quotient.rect, candidateCount: 0, digits: [], text: '', confidence: 0 },
            cascade: { rect: extracted.cascade.rect, candidateCount: 0, digits: [], text: '', confidence: 0 }
          },
          cascadeRows: []
        };
      }
    }

    const wipedBytesCount = wipeBuffers();

    post({
      type: 'progress',
      runId,
      percent: 100,
      stage: 'EVAL',
      log: `[SEC] Zero-retention concluído (${wipedBytesCount} bytes zerados). Inclinação corrigida: ${geom.deskewAngleDeg}°. Artefato pronto.`
    });

    post({
      type: 'done',
      runId,
      payload: {
        polylines: geom.polylines,
        width,
        height,
        sectors: geom.sectors,
        ocr,
        wipedBytesCount,
        otsuThreshold: prep.threshold,
        rawVertices: geom.rawVertices,
        rdpVertices: geom.rdpVertices,
        pipelineVersion: PIPELINE_VERSION,
        opencvVersion: OPENCV_BUILD_VERSION
      }
    });
  } catch (err) {
    const wipedBytesCount = wipeBuffers();
    const errorMessage = err instanceof Error ? err.message : 'Erro desconhecido no pipeline OpenCV/OCR.';
    post({
      type: 'error',
      runId,
      wipedBytesCount,
      log: `[ERR] Falha interna no Web Worker: ${errorMessage}`,
      errorMessage
    });
  } finally {
    cancelledRunIds.delete(runId);
    wipeBuffers();
  }
};
