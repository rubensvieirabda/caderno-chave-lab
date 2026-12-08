import { Injectable } from '@angular/core';
import { OEM, PSM, createWorker, type Page as TesseractPage, type Worker as TesseractWorker } from 'tesseract.js';
import { OCR_ACCEPT_CONFIDENCE } from '../domain/chave-engine';
import type {
  BoundingBox,
  CascadeRowReading,
  OcrDigitReading,
  VectorArtifact
} from '../domain/models';
import {
  buildCleanMaskSectorCrop,
  buildRgbaHighContrastSectorCrop,
  fuseSingleSector,
  makeFallbackDigitBoxes,
  needsTesseractRefinement,
  type TesseractGrayCrop,
  type TesseractSectorHit
} from './tesseract-fusion';

export { fuseSingleSector, needsTesseractRefinement, type TesseractSectorHit } from './tesseract-fusion';

function grayCropToCanvas(crop: TesseractGrayCrop): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = crop.width;
  canvas.height = crop.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const imgData = ctx.createImageData(crop.width, crop.height);
  const out = imgData.data;
  const gray = crop.gray;
  for (let i = 0; i < gray.length; i++) {
    const v = gray[i];
    const p = i * 4;
    out[p] = v;
    out[p + 1] = v;
    out[p + 2] = v;
    out[p + 3] = 255;
  }
  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

@Injectable({ providedIn: 'root' })
export class TesseractOcrService {
  private workerPromise: Promise<TesseractWorker> | null = null;
  private workerBase = '';

  private ensureWorker(assetBase: string): Promise<TesseractWorker> {
    if (this.workerPromise && this.workerBase === assetBase) {
      return this.workerPromise;
    }
    this.workerBase = assetBase;
    const tessBase = `${assetBase}vendor/tesseract/`;
    this.workerPromise = (async () => {
      const worker = await createWorker('eng', OEM.LSTM_ONLY, {
        workerPath: `${tessBase}worker.min.js`,
        corePath: tessBase,
        langPath: tessBase,
        workerBlobURL: false,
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
      this.workerPromise = null;
      throw err;
    });
    return this.workerPromise;
  }

  async enhanceArtifact(
    artifact: VectorArtifact,
    roiRgba: Uint8ClampedArray,
    assetBase: string,
    onLog?: (msg: string) => void,
    cleanedMask?: Uint8Array | null
  ): Promise<VectorArtifact> {
    if (!needsTesseractRefinement(artifact)) {
      return artifact;
    }
    if (typeof document === 'undefined' || typeof Worker === 'undefined') {
      return artifact;
    }

    try {
      onLog?.(
        cleanedMask
          ? '[TESS] Acionando conjunto OCR Tesseract.js WASM local (máscara limpa OpenCV + fallback RGBA) para setores incertos...'
          : '[TESS] Acionando conjunto OCR Tesseract.js WASM local para setores incertos...'
      );
      const worker = await this.ensureWorker(assetBase);

      const nextSectors = {
        dividend: { ...artifact.ocr.sectors.dividend },
        divisor: { ...artifact.ocr.sectors.divisor },
        quotient: { ...artifact.ocr.sectors.quotient },
        cascade: { ...artifact.ocr.sectors.cascade }
      };
      let upgradedAny = false;

      for (const name of ['dividend', 'divisor', 'quotient'] as const) {
        const current = nextSectors[name];
        if (!current.rect) continue;
        if (current.text && current.confidence >= OCR_ACCEPT_CONFIDENCE) continue;

        const hit = await this.recognizeLineRect(
          worker,
          roiRgba,
          cleanedMask ?? null,
          artifact.width,
          artifact.height,
          current.rect,
          current.digits
        );
        onLog?.(
          `[TESS] ${name}: ONNX="${current.text || '—'}"(${Math.round(current.confidence * 100)}%) | Tesseract="${hit?.text || '—'}"(${Math.round((hit?.confidence ?? 0) * 100)}%).`
        );
        const fused = fuseSingleSector(current, hit);
        if (fused.upgraded) {
          nextSectors[name] = fused.sector;
          upgradedAny = true;
          onLog?.(
            `[TESS] Setor ${name} atualizado para "${fused.sector.text}" (${Math.round(fused.sector.confidence * 100)}%).`
          );
        }
      }

      let nextCascadeRows = artifact.ocr.cascadeRows.slice();
      const cascadeRect = nextSectors.cascade.rect;
      const cascadeNeedsWork =
        nextCascadeRows.length === 0 ||
        nextCascadeRows.some((r) => r.confidence < OCR_ACCEPT_CONFIDENCE) ||
        nextCascadeRows.length >= 5;

      if (cascadeRect && cascadeNeedsWork) {
        if (nextCascadeRows.length > 0) {
          // Refina individualmente cada linha incerta da cascata (evita erro de bloco multi-linha em escrita desalinhada)
          for (let idx = 0; idx < nextCascadeRows.length; idx++) {
            const row = nextCascadeRows[idx];
            if (row.confidence >= OCR_ACCEPT_CONFIDENCE || row.digits.length === 0) continue;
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
            const hit = await this.recognizeLineRect(
              worker,
              roiRgba,
              cleanedMask ?? null,
              artifact.width,
              artifact.height,
              rowRect,
              row.digits
            );
            const fused = fuseSingleSector(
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
              onLog?.(
                `[TESS] Cascata linha #${idx + 1} atualizada: "${row.text}"(${Math.round(row.confidence * 100)}%) -> "${fused.sector.text}"(${Math.round(fused.sector.confidence * 100)}%).`
              );
            }
          }
        }

        const stillNeedsBlock =
          nextCascadeRows.length === 0 ||
          nextCascadeRows.some((r) => r.confidence < OCR_ACCEPT_CONFIDENCE) ||
          nextCascadeRows.length >= 5;
        if (stillNeedsBlock) {
          const tessRows = await this.recognizeCascadeBlock(
            worker,
            roiRgba,
            cleanedMask ?? null,
            artifact.width,
            artifact.height,
            cascadeRect,
            nextSectors.cascade.digits
          );
          if (tessRows.length > 0) {
            onLog?.(
              `[TESS] Cascata Tesseract (${tessRows.length} linha(s)): ${tessRows.map((r) => `${r.text}(${Math.round(r.confidence * 100)}%)`).join(' · ')}.`
            );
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
                nextCascadeRows.length >= 5 && tessRows.length >= 2 && tessRows.length < nextCascadeRows.length && tessAvg >= 0.85;
              if ((tessRows.length >= 2 && tessAvg > onnxAvg + 0.05 && tessAvg >= 0.65) || fragmentedResolved) {
                nextCascadeRows = tessRows;
                upgradedAny = true;
              }
            }
          }
        }
      }

      if (!upgradedAny) {
        return artifact;
      }

      return {
        ...artifact,
        ocr: {
          ...artifact.ocr,
          model: 'mnist-digits.onnx + tesseract.js-7',
          sectors: nextSectors,
          cascadeRows: nextCascadeRows
        }
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onLog?.(`[TESS] Fallback Tesseract indisponível (${msg}); mantendo leitura ONNX.`);
      return artifact;
    }
  }

  private isBetterHit(
    candidate: TesseractSectorHit,
    current: TesseractSectorHit | null,
    expectedDigits: number
  ): boolean {
    if (!current) return true;
    if (expectedDigits >= 2) {
      const candMatches = candidate.text.length >= expectedDigits;
      const curMatches = current.text.length >= expectedDigits;
      if (candMatches && !curMatches && candidate.confidence >= 0.55) return true;
      if (!candMatches && curMatches && current.confidence >= 0.55) return false;
    }
    return candidate.confidence > current.confidence;
  }

  private async recognizeGrayCropLine(
    worker: TesseractWorker,
    crop: TesseractGrayCrop,
    rect: { x0: number; y0: number; x1: number; y1: number },
    expectedDigits: number
  ): Promise<TesseractSectorHit | null> {
    const canvas = grayCropToCanvas(crop);
    if (!canvas) return null;
    try {
      let best: TesseractSectorHit | null = null;
      for (const psm of [PSM.SINGLE_LINE, PSM.SINGLE_WORD, PSM.SPARSE_TEXT]) {
        await worker.setParameters({
          tessedit_char_whitelist: '0123456789',
          tessedit_pageseg_mode: psm
        });
        const res = await worker.recognize(canvas, undefined, { text: true, blocks: true });
        const rawDigits = (res.data.text || '').replace(/\D+/g, '');
        if (!rawDigits) continue;
        const conf = Number(Math.max(0, Math.min(0.99, (res.data.confidence || 0) / 100)).toFixed(4));
        const candidate: TesseractSectorHit = {
          text: rawDigits,
          confidence: conf,
          digits: this.extractSymbolDigits(res.data, rawDigits, conf, crop, rect)
        };
        if (this.isBetterHit(candidate, best, expectedDigits)) {
          best = candidate;
        }
        if (conf >= 0.82 && (expectedDigits <= 1 || rawDigits.length >= expectedDigits)) break;
      }
      return best;
    } finally {
      canvas.width = 1;
      canvas.height = 1;
    }
  }

  private async recognizeLineRect(
    worker: TesseractWorker,
    rgba: Uint8ClampedArray,
    cleanedMask: Uint8Array | null,
    w: number,
    h: number,
    rect: { x0: number; y0: number; x1: number; y1: number },
    digitHints: readonly OcrDigitReading[]
  ): Promise<TesseractSectorHit | null> {
    const expectedDigits = digitHints.length;
    let best: TesseractSectorHit | null = null;

    if (cleanedMask) {
      const cleanCrop = buildCleanMaskSectorCrop(cleanedMask, w, h, rect, digitHints, 28);
      if (cleanCrop) {
        best = await this.recognizeGrayCropLine(worker, cleanCrop, rect, expectedDigits);
        if (best && best.confidence >= 0.82 && (expectedDigits <= 1 || best.text.length >= expectedDigits)) {
          return best;
        }
      }
    }

    const rgbaCrop = buildRgbaHighContrastSectorCrop(rgba, w, h, rect, digitHints, 28);
    if (rgbaCrop) {
      const rgbaHit = await this.recognizeGrayCropLine(worker, rgbaCrop, rect, expectedDigits);
      if (rgbaHit && this.isBetterHit(rgbaHit, best, expectedDigits)) {
        best = rgbaHit;
      }
    }
    return best;
  }

  private async recognizeCascadeBlock(
    worker: TesseractWorker,
    rgba: Uint8ClampedArray,
    cleanedMask: Uint8Array | null,
    w: number,
    h: number,
    rect: { x0: number; y0: number; x1: number; y1: number },
    digitHints: readonly OcrDigitReading[]
  ): Promise<CascadeRowReading[]> {
    const crop =
      (cleanedMask ? buildCleanMaskSectorCrop(cleanedMask, w, h, rect, digitHints, 28) : null) ??
      buildRgbaHighContrastSectorCrop(rgba, w, h, rect, digitHints, 28);
    if (!crop) return [];
    const canvas = grayCropToCanvas(crop);
    if (!canvas) return [];
    try {
      await worker.setParameters({
        tessedit_char_whitelist: '0123456789',
        tessedit_pageseg_mode: PSM.SINGLE_BLOCK
      });
      const res = await worker.recognize(canvas, undefined, { text: true, blocks: true });
      const rows: CascadeRowReading[] = [];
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
              digits: makeFallbackDigitBoxes(clean, lineConf, lineRect)
            });
          }
        }
      }
      return rows;
    } finally {
      canvas.width = 1;
      canvas.height = 1;
    }
  }

  private extractSymbolDigits(
    page: TesseractPage,
    fallbackDigits: string,
    fallbackConf: number,
    built: { scale: number; pad: number; rx0: number; ry0: number },
    rect: { x0: number; y0: number; x1: number; y1: number }
  ): OcrDigitReading[] {
    const out: OcrDigitReading[] = [];
    for (const blk of page.blocks ?? []) {
      for (const para of blk.paragraphs ?? []) {
        for (const line of para.lines ?? []) {
          for (const word of line.words ?? []) {
            for (const sym of word.symbols ?? []) {
              const ch = (sym.text || '').replace(/\D/g, '');
              if (ch.length !== 1) continue;
              const bbox: BoundingBox = {
                x: Math.round(built.rx0 + Math.max(0, sym.bbox.x0 - built.pad) / built.scale),
                y: Math.round(built.ry0 + Math.max(0, sym.bbox.y0 - built.pad) / built.scale),
                w: Math.max(4, Math.round((sym.bbox.x1 - sym.bbox.x0) / built.scale)),
                h: Math.max(6, Math.round((sym.bbox.y1 - sym.bbox.y0) / built.scale))
              };
              out.push({
                digit: Number(ch),
                confidence: Number(Math.max(0, Math.min(0.99, (sym.confidence || 0) / 100)).toFixed(4)),
                bbox
              });
            }
          }
        }
      }
    }
    return out.length === fallbackDigits.length
      ? out
      : makeFallbackDigitBoxes(fallbackDigits, fallbackConf, rect);
  }
}
