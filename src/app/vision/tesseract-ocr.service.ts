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

const MAX_SECTOR_DIM = 420;

/**
 * Converte um recorte RGBA de um setor em um canvas de alto contraste (tinta escura
 * sobre fundo branco com borda generosa) otimizado para o LSTM do Tesseract.js.
 */
function buildHighContrastSectorCanvas(
  rgba: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  rect: { x0: number; y0: number; x1: number; y1: number },
  scale = 2,
  pad = 24
): { canvas: HTMLCanvasElement; scale: number; pad: number; rx0: number; ry0: number } | null {
  if (typeof document === 'undefined') return null;
  const rx0 = Math.max(0, Math.min(imgW - 1, Math.floor(rect.x0)));
  const ry0 = Math.max(0, Math.min(imgH - 1, Math.floor(rect.y0)));
  const rx1 = Math.max(rx0 + 1, Math.min(imgW, Math.ceil(rect.x1)));
  const ry1 = Math.max(ry0 + 1, Math.min(imgH, Math.ceil(rect.y1)));
  const rw = rx1 - rx0;
  const rh = ry1 - ry0;
  if (rw < 4 || rh < 4) return null;

  const effectiveScale = Math.min(scale, MAX_SECTOR_DIM / Math.max(rw, rh, 1));
  const outScale = Math.max(1, effectiveScale);

  // Calcula luminância + percentis locais (5% e 92%) para normalizar sombra/papel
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

  const total = rw * rh;
  let acc = 0;
  let lo = 0;
  let hi = 255;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= total * 0.03) {
      lo = i;
      break;
    }
  }
  acc = 0;
  for (let i = 255; i >= 0; i--) {
    acc += hist[i];
    if (acc >= total * 0.1) {
      hi = i;
      break;
    }
  }
  const span = Math.max(24, hi - lo);

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = rw;
  srcCanvas.height = rh;
  const srcCtx = srcCanvas.getContext('2d');
  if (!srcCtx) return null;

  const imgData = srcCtx.createImageData(rw, rh);
  const out = imgData.data;
  for (let i = 0; i < gray.length; i++) {
    // Normaliza contraste preservando anti-aliasing natural dos dígitos manuscritos
    let norm = Math.round(((gray[i] - lo) * 255) / span);
    if (norm < 0) norm = 0;
    if (norm > 255) norm = 255;
    if (norm > 185) norm = 255; // limpa fundo do papel para branco puro
    const p = i * 4;
    out[p] = norm;
    out[p + 1] = norm;
    out[p + 2] = norm;
    out[p + 3] = 255;
  }
  srcCtx.putImageData(imgData, 0, 0);

  const cw = Math.round(rw * outScale) + pad * 2;
  const ch = Math.round(rh * outScale) + pad * 2;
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
  ctx.drawImage(srcCanvas, pad, pad, Math.round(rw * outScale), Math.round(rh * outScale));

  srcCanvas.width = 1;
  srcCanvas.height = 1;
  return { canvas, scale: outScale, pad, rx0, ry0 };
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

      await worker.setParameters({
        tessedit_char_whitelist: '0123456789',
        tessedit_pageseg_mode: PSM.SINGLE_LINE
      });

      for (const name of ['dividend', 'divisor', 'quotient'] as const) {
        const current = nextSectors[name];
        if (!current.rect) continue;
        if (current.text && current.confidence >= OCR_ACCEPT_CONFIDENCE) continue;

        const hit = await this.recognizeLineRect(
          worker,
          roiRgba,
          artifact.width,
          artifact.height,
          current.rect
        );
        const fused = fuseSingleSector(current, hit);
        if (fused.upgraded) {
          nextSectors[name] = fused.sector;
          upgradedAny = true;
          onLog?.(
            `[TESS] Setor ${name} refinado: "${fused.sector.text}" (${Math.round(fused.sector.confidence * 100)}%).`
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
          cascadeRect
        );
        if (tessRows.length > 0) {
          if (nextCascadeRows.length === 0) {
            nextCascadeRows = tessRows;
            upgradedAny = true;
            onLog?.(
              `[TESS] Cascata recuperada (${tessRows.length} linha(s)): ${tessRows.map((r) => r.text).join(' · ')}.`
            );
          } else {
            // Atualiza linhas individuais cuja confiança ONNX ficou abaixo de 0.78
            const tessAvg =
              tessRows.reduce((acc, r) => acc + r.confidence, 0) / Math.max(1, tessRows.length);
            const onnxAvg =
              nextCascadeRows.reduce((acc, r) => acc + r.confidence, 0) /
              Math.max(1, nextCascadeRows.length);
            if (tessRows.length >= 2 && tessAvg > onnxAvg + 0.08 && tessAvg >= 0.7) {
              nextCascadeRows = tessRows;
              upgradedAny = true;
              onLog?.(
                `[TESS] Cascata refinada por bloco: ${tessRows.map((r) => r.text).join(' · ')}.`
              );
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
    rect: { x0: number; y0: number; x1: number; y1: number }
  ): Promise<TesseractSectorHit | null> {
    const built = buildHighContrastSectorCanvas(rgba, w, h, rect, 2, 24);
    if (!built) return null;
    try {
      const res = await worker.recognize(built.canvas, undefined, { text: true, blocks: true });
      const rawDigits = (res.data.text || '').replace(/\D+/g, '');
      if (!rawDigits) return null;
      const conf = Number(Math.max(0, Math.min(0.99, (res.data.confidence || 0) / 100)).toFixed(4));
      const digits = this.extractSymbolDigits(res.data, rawDigits, conf, built, rect);
      return { text: rawDigits, confidence: conf, digits };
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
    rect: { x0: number; y0: number; x1: number; y1: number }
  ): Promise<CascadeRowReading[]> {
    const built = buildHighContrastSectorCanvas(rgba, w, h, rect, 2, 24);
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
