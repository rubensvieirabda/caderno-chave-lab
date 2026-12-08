/// <reference lib="webworker" />

import * as ort from 'onnxruntime-web';
import { OCR_ACCEPT_CONFIDENCE, PIPELINE_VERSION } from '../domain/chave-engine';
import type { OcrReading } from '../domain/models';
import { validateImageMagicBytes } from './magic-bytes';
import { enhanceNotebookPhotoWithOpenCv } from './notebook-enhancer';
import {
  assembleOcrReading,
  calibrateChaveWithOpenCv,
  extractSectorDigits,
  pickBetterVisionPass,
  preprocessAdaptiveWithOpenCv,
  preprocessAndBinarizeWithOpenCv,
  shouldRetryAdaptivePass,
  type OpenCvGeometryResult,
  type OpenCvPreprocessResult
} from './opencv-pipeline';
import {
  OCR_MODEL_VERSION,
  OPENCV_BUILD_VERSION,
  OPENCV_PREPROCESSING_VERSION,
  loadOpenCvInWorker,
  type OpenCvNamespace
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

function post(msg: VisionWorkerResponse, transfer: Transferable[] = []): void {
  self.postMessage(msg, transfer);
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
  let enhancedBuffer: Uint8ClampedArray | null = null;
  let cleanedBuffer: Uint8Array | null = null;
  let deskewedBuffer: Uint8Array | null = null;
  const flatCropsToWipe: Float32Array[] = [];

  const wipeBuffers = (): number => {
    const total =
      rawBytes.byteLength +
      rgba.byteLength +
      (enhancedBuffer && enhancedBuffer !== rgba ? enhancedBuffer.byteLength : 0) +
      (cleanedBuffer?.byteLength ?? 0) +
      (deskewedBuffer?.byteLength ?? 0);
    rawBytes.fill(0);
    rgba.fill(0);
    if (enhancedBuffer && enhancedBuffer !== rgba) enhancedBuffer.fill(0);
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

    const enhanced = enhanceNotebookPhotoWithOpenCv(cv, rgba, width, height);
    enhancedBuffer = enhanced.rgba;
    const workingRgba = enhanced.rgba;

    post({
      type: 'progress',
      runId,
      percent: 38,
      stage: 'ENH',
      log: enhanced.report.applied
        ? `[ENH] Caderno/bloco manuscrito detectado (variação de luz=${enhanced.report.illuminationSpread}, fundo=${enhanced.report.medianPaperLuma}, pautas pastel=${enhanced.report.pastelLinePixelsSuppressed}px). Aplicado: ${enhanced.report.stepsApplied.join(', ')}.`
        : `[ENH] Entrada limpa/digital detectada (variação=${enhanced.report.illuminationSpread}, fundo=${enhanced.report.medianPaperLuma}); preservando nitidez original.`
    });

    const runVisionPass = async (
      prepFn: (c: OpenCvNamespace, buf: Uint8ClampedArray, w: number, h: number) => OpenCvPreprocessResult,
      sourceRgba: Uint8ClampedArray
    ): Promise<{ preprocessed: OpenCvPreprocessResult; geometry: OpenCvGeometryResult; ocr: OcrReading }> => {
      const preprocessed = prepFn(cv, sourceRgba, width, height);
      cleanedBuffer?.fill(0);
      cleanedBuffer = preprocessed.cleaned;

      const geometry = calibrateChaveWithOpenCv(cv, preprocessed.cleaned, width, height);
      deskewedBuffer?.fill(0);
      deskewedBuffer = geometry.cleaned;

      const extracted = extractSectorDigits(geometry.cleaned, width, height, geometry.sectors);
      const flat = (['dividend', 'divisor', 'quotient', 'cascade'] as const).flatMap((name) =>
        extracted[name].digits.map((digit) => {
          flatCropsToWipe.push(digit.crop);
          return { name, ...digit };
        })
      );

      let passOcr: OcrReading;
      if (flat.length === 0) {
        passOcr = assembleOcrReading(extracted, [], []);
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
          passOcr = assembleOcrReading(extracted, flat, predictions);
        } catch (err) {
          passOcr = {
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
      return { preprocessed, geometry, ocr: passOcr };
    };

    post({
      type: 'progress',
      runId,
      percent: 50,
      stage: 'ROI',
      log: `[ROI] Normalizando iluminação e removendo pautas em ${roiLabel}...`
    });

    const primaryPass = await runVisionPass(preprocessAndBinarizeWithOpenCv, workingRgba);

    if (cancelledRunIds.has(runId)) {
      const wiped = wipeBuffers();
      post({
        type: 'cancelled',
        runId,
        wipedBytesCount: wiped,
        log: '[SEC] Processamento cancelado após primeira passagem; buffers descartados.'
      });
      return;
    }

    let chosenPass = primaryPass;
    let usedAdaptiveFallback = false;

    if (shouldRetryAdaptivePass(primaryPass.geometry.sectors, primaryPass.ocr)) {
      post({
        type: 'progress',
        runId,
        percent: 74,
        stage: 'OCR',
        log: '[CV] Sombra ou contraste irregular detectado; tentando 2ª passagem adaptativa OpenCV...'
      });
      const adaptiveEnhanced = await runVisionPass(preprocessAdaptiveWithOpenCv, workingRgba);
      chosenPass = pickBetterVisionPass(primaryPass, adaptiveEnhanced);
      if (
        enhanced.report.applied &&
        shouldRetryAdaptivePass(chosenPass.geometry.sectors, chosenPass.ocr)
      ) {
        const adaptiveRaw = await runVisionPass(preprocessAdaptiveWithOpenCv, rgba);
        chosenPass = pickBetterVisionPass(chosenPass, adaptiveRaw);
      }
      usedAdaptiveFallback = chosenPass !== primaryPass;
    }

    const prep = chosenPass.preprocessed;
    const geom = chosenPass.geometry;
    const ocr = chosenPass.ocr;

    const needsMaskForTess =
      geom.sectors.chaveGeometryDetected &&
      geom.sectors.inkTotal >= 40 &&
      ocr.available &&
      ((['dividend', 'divisor', 'quotient'] as const).some(
        (name) => !ocr.sectors[name].text || ocr.sectors[name].confidence < OCR_ACCEPT_CONFIDENCE
      ) ||
        ocr.cascadeRows.length === 0 ||
        ocr.cascadeRows.some((row) => row.confidence < OCR_ACCEPT_CONFIDENCE));
    const cleanedMaskTransfer = needsMaskForTess ? new Uint8Array(geom.cleaned) : null;

    post({
      type: 'progress',
      runId,
      percent: 88,
      stage: 'OCR',
      log: `[OCR] ${usedAdaptiveFallback ? 'Passagem adaptativa selecionada' : 'Passagem padrão'} (threshold=${prep.threshold}) | Pautas removidas=${prep.removedLinePixels}px | Ruído=${prep.noiseRemoved}px.`
    });

    const wipedBytesCount = wipeBuffers();

    post({
      type: 'progress',
      runId,
      percent: 100,
      stage: 'EVAL',
      log: `[SEC] Zero-retention concluído (${wipedBytesCount} bytes zerados). Inclinação corrigida: ${geom.deskewAngleDeg}°. Artefato pronto.`
    });

    post(
      {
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
          opencvVersion: OPENCV_BUILD_VERSION,
          enhancement: enhanced.report,
          ...(cleanedMaskTransfer ? { cleanedMaskBuffer: cleanedMaskTransfer.buffer } : {})
        }
      },
      cleanedMaskTransfer ? [cleanedMaskTransfer.buffer] : []
    );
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
