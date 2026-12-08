import { Injectable } from '@angular/core';
import { OEM, PSM, createWorker, type Page as TesseractPage, type Worker as TesseractWorker } from 'tesseract.js';
import { OCR_ACCEPT_CONFIDENCE } from '../domain/chave-engine';
import type {
  BoundingBox,
  CascadeRowReading,
  OcrDigitReading,
  SectorOcrReading,
  VectorArtifact
} from '../domain/models';

export interface TesseractSectorHit {
  text: string;
  confidence: number;
  digits: OcrDigitReading[];
}

const MAX_SECTOR_DIM = 460;

function computeOtsuThreshold(hist: Int32Array, total: number): number {
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let thresh = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > maxVar) {
      maxVar = between;
      thresh = t;
    }
  }
  return thresh;
}

/**
 * Converte um recorte RGBA de um setor em um canvas tight-cropped de alto contraste
 * (binarização Otsu local + margem branca generosa) otimizado para o LSTM do Tesseract.js.
 */
function buildHighContrastSectorCanvas(
  rgba: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  rect: { x0: number; y0: number; x1: number; y1: number },
  digitHints: readonly OcrDigitReading[] = [],
  pad = 28
): { canvas: HTMLCanvasElement; scale: number; pad: number; rx0: number; ry0: number } | null {
  if (typeof document === 'undefined') return null;

  let rx0 = Math.max(0, Math.min(imgW - 1, Math.floor(rect.x0)));
  let ry0 = Math.max(0, Math.min(imgH - 1, Math.floor(rect.y0)));
  let rx1 = Math.max(rx0 + 1, Math.min(imgW, Math.ceil(rect.x1)));
  let ry1 = Math.max(ry0 + 1, Math.min(imgH, Math.ceil(rect.y1)));

  // Se o OpenCV já localizou caixas candidatas no setor, faz tight-crop ao redor delas
  // para eliminar bordas de folha, pautas distantes e grandes áreas vazias.
  if (digitHints.length > 0) {
    let hx0 = Infinity;
    let hy0 = Infinity;
    let hx1 = -Infinity;
    let hy1 = -Infinity;
    for (const d of digitHints) {
      hx0 = Math.min(hx0, d.bbox.x);
      hy0 = Math.min(hy0, d.bbox.y);
      hx1 = Math.max(hx1, d.bbox.x + d.bbox.w);
      hy1 = Math.max(hy1, d.bbox.y + d.bbox.h);
    }
    const margin = 10;
    rx0 = Math.max(rx0, Math.floor(hx0 - margin));
    ry0 = Math.max(ry0, Math.floor(hy0 - margin));
    rx1 = Math.min(rx1, Math.ceil(hx1 + margin));
    ry1 = Math.min(ry1, Math.ceil(hy1 + margin));
  }

  const rw = rx1 - rx0;
  const rh = ry1 - ry0;
  if (rw < 4 || rh < 4) return null;

  // Luminância local + Otsu para separar tinta escura de papel pautado/sombreado
  const gray = new Uint8Array(rw * rh);
  const hist = new Int32Array(256);
  for (let y = 0; y < rh; y++) {
    const srcRow = (ry0 + y) * imgW;
    const dstRow = y * rw;
    for (let x = 0; x < rw; x++) {
      const p = (srcRow + rx0 + x) * 4;
      const g = Math.round(0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]);
      gray[dstRow + x] = g;
      hist[g]++;
    }
  }

  const otsuT = computeOtsuThreshold(hist, rw * rh);
  const cutoff = Math.max(40, Math.min(210, Math.round(otsuT * 0.96)));

  // Encontra bbox real da tinta binarizada para remover margens mortas adicionais
  let ix0 = rw;
  let iy0 = rh;
  let ix1 = 0;
  let iy1 = 0;
  let inkPixels = 0;
  for (let y = 0; y < rh; y++) {
    const row = y * rw;
    for (let x = 0; x < rw; x++) {
      if (gray[row + x] <= cutoff) {
        inkPixels++;
        if (x < ix0) ix0 = x;
        if (y < iy0) iy0 = y;
        if (x > ix1) ix1 = x;
        if (y > iy1) iy1 = y;
      }
    }
  }
  if (inkPixels < 8) return null;

  const tx0 = Math.max(0, ix0 - 4);
  const ty0 = Math.max(0, iy0 - 4);
  const tx1 = Math.min(rw, ix1 + 5);
  const ty1 = Math.min(rh, iy1 + 5);
  const tw = Math.max(4, tx1 - tx0);
  const th = Math.max(4, ty1 - ty0);

  // Escala ideal para Tesseract LSTM (~68-90px de altura dos dígitos)
  const desiredScale = th < 56 ? 72 / Math.max(12, th) : 1.5;
  const outScale = Math.max(1, Math.min(3.5, desiredScale, MAX_SECTOR_DIM / Math.max(tw, th, 1)));

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = tw;
  srcCanvas.height = th;
  const srcCtx = srcCanvas.getContext('2d');
  if (!srcCtx) return null;

  const imgData = srcCtx.createImageData(tw, th);
  const out = imgData.data;
  for (let y = 0; y < th; y++) {
    const srcRow = (ty0 + y) * rw;
    for (let x = 0; x < tw; x++) {
      const g = gray[srcRow + tx0 + x];
      // Tinta preta pura, papel branco puro, com leve transição para manter bordas suaves
      const val = g <= cutoff ? 0 : g <= cutoff + 24 ? Math.round(((g - cutoff) / 24) * 255) : 255;
      const p = (y * tw + x) * 4;
      out[p] = val;
      out[p + 1] = val;
      out[p + 2] = val;
      out[p + 3] = 255;
    }
  }
  srcCtx.putImageData(imgData, 0, 0);

  const cw = Math.round(tw * outScale) + pad * 2;
  const ch = Math.round(th * outScale) + pad * 2;
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    srcCanvas.width = 1;
    srcCanvas.height = 1;
    return null;
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, cw, ch);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(srcCanvas, pad, pad, Math.round(tw * outScale), Math.round(th * outScale));

  srcCanvas.width = 1;
  srcCanvas.height = 1;
  return { canvas, scale: outScale, pad, rx0: rx0 + tx0, ry0: ry0 + ty0 };
}

function makeFallbackDigitBoxes(
  digitsStr: string,
  confidence: number,
  rect: { x0: number; y0: number; x1: number; y1: number }
): OcrDigitReading[] {
  const n = Math.max(1, digitsStr.length);
  const totalW = Math.max(n * 8, rect.x1 - rect.x0);
  const stepW = Math.max(6, Math.floor(totalW / n));
  const h = Math.max(12, rect.y1 - rect.y0);
  return digitsStr.split('').map((ch, idx) => ({
    digit: Number(ch),
    confidence,
    bbox: {
      x: Math.round(rect.x0 + idx * stepW),
      y: Math.round(rect.y0),
      w: stepW,
      h: Math.round(h)
    }
  }));
}

export function fuseSingleSector(
  onnx: SectorOcrReading,
  tess: TesseractSectorHit | null
): { sector: SectorOcrReading; upgraded: boolean } {
  if (!tess || !tess.text) {
    return { sector: onnx, upgraded: false };
  }

  // Consenso entre dois motores independentes (ONNX MLP + Tesseract LSTM)
  if (onnx.text && onnx.text === tess.text) {
    const boosted = Number(Math.min(0.99, Math.max(onnx.confidence, tess.confidence) + 0.14).toFixed(4));
    if (boosted > onnx.confidence) {
      return {
        sector: {
          ...onnx,
          confidence: boosted,
          digits: onnx.digits.map((d) => ({
            ...d,
            confidence: Number(Math.min(0.99, Math.max(d.confidence, boosted)).toFixed(4))
          }))
        },
        upgraded: true
      };
    }
    return { sector: onnx, upgraded: false };
  }

  // Se ONNX ficou abaixo do limiar ou vazio e Tesseract leu dígitos com confiança superior
  if (
    (!onnx.text || onnx.confidence < OCR_ACCEPT_CONFIDENCE) &&
    tess.confidence >= 0.6 &&
    tess.confidence > onnx.confidence + 0.04
  ) {
    return {
      sector: {
        rect: onnx.rect,
        candidateCount: tess.digits.length,
        digits: tess.digits,
        text: tess.text,
        confidence: tess.confidence
      },
      upgraded: true
    };
  }

  return { sector: onnx, upgraded: false };
}

export function needsTesseractRefinement(artifact: VectorArtifact): boolean {
  if (!artifact.sectors.chaveGeometryDetected || artifact.sectors.inkTotal < 40) {
    return false;
  }
  const s = artifact.ocr.sectors;
  const coreUncertain = (['dividend', 'divisor', 'quotient'] as const).some(
    (name) => !s[name].text || s[name].confidence < OCR_ACCEPT_CONFIDENCE
  );
  const cascadeUncertain =
    artifact.ocr.cascadeRows.length === 0 ||
    artifact.ocr.cascadeRows.some((row) => row.confidence < OCR_ACCEPT_CONFIDENCE);
  return coreUncertain || cascadeUncertain;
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
    onLog?: (msg: string) => void
  ): Promise<VectorArtifact> {
    if (!needsTesseractRefinement(artifact)) {
      return artifact;
    }
    if (typeof document === 'undefined' || typeof Worker === 'undefined') {
      return artifact;
    }

    try {
      onLog?.('[TESS] Acionando conjunto OCR Tesseract.js WASM local para setores incertos...');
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
        nextCascadeRows.some((r) => r.confidence < OCR_ACCEPT_CONFIDENCE);

      if (cascadeRect && cascadeNeedsWork) {
        const tessRows = await this.recognizeCascadeBlock(
          worker,
          roiRgba,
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
            if (tessRows.length >= 2 && tessAvg > onnxAvg + 0.05 && tessAvg >= 0.65) {
              nextCascadeRows = tessRows;
              upgradedAny = true;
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

  private async recognizeLineRect(
    worker: TesseractWorker,
    rgba: Uint8ClampedArray,
    w: number,
    h: number,
    rect: { x0: number; y0: number; x1: number; y1: number },
    digitHints: readonly OcrDigitReading[]
  ): Promise<TesseractSectorHit | null> {
    const built = buildHighContrastSectorCanvas(rgba, w, h, rect, digitHints, 28);
    if (!built) return null;
    try {
      let best: TesseractSectorHit | null = null;
      for (const psm of [PSM.SINGLE_LINE, PSM.SINGLE_WORD, PSM.SPARSE_TEXT]) {
        await worker.setParameters({
          tessedit_char_whitelist: '0123456789',
          tessedit_pageseg_mode: psm
        });
        const res = await worker.recognize(built.canvas, undefined, { text: true, blocks: true });
        const rawDigits = (res.data.text || '').replace(/\D+/g, '');
        if (!rawDigits) continue;
        const conf = Number(Math.max(0, Math.min(0.99, (res.data.confidence || 0) / 100)).toFixed(4));
        if (!best || conf > best.confidence) {
          best = {
            text: rawDigits,
            confidence: conf,
            digits: this.extractSymbolDigits(res.data, rawDigits, conf, built, rect)
          };
        }
        if (conf >= 0.8) break;
      }
      return best;
    } finally {
      built.canvas.width = 1;
      built.canvas.height = 1;
    }
  }

  private async recognizeCascadeBlock(
    worker: TesseractWorker,
    rgba: Uint8ClampedArray,
    w: number,
    h: number,
    rect: { x0: number; y0: number; x1: number; y1: number },
    digitHints: readonly OcrDigitReading[]
  ): Promise<CascadeRowReading[]> {
    const built = buildHighContrastSectorCanvas(rgba, w, h, rect, digitHints, 28);
    if (!built) return [];
    try {
      await worker.setParameters({
        tessedit_char_whitelist: '0123456789',
        tessedit_pageseg_mode: PSM.SINGLE_BLOCK
      });
      const res = await worker.recognize(built.canvas, undefined, { text: true, blocks: true });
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
              x0: Math.round(built.rx0 + Math.max(0, line.bbox.x0 - built.pad) / built.scale),
              y0: Math.round(built.ry0 + Math.max(0, line.bbox.y0 - built.pad) / built.scale),
              x1: Math.round(built.rx0 + Math.max(1, line.bbox.x1 - built.pad) / built.scale),
              y1: Math.round(built.ry0 + Math.max(1, line.bbox.y1 - built.pad) / built.scale)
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
      built.canvas.width = 1;
      built.canvas.height = 1;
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
