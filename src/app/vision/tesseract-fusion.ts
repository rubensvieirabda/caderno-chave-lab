import { OCR_ACCEPT_CONFIDENCE } from '../domain/chave-engine';
import type { OcrDigitReading, SectorOcrReading, VectorArtifact } from '../domain/models';

export interface TesseractSectorHit {
  text: string;
  confidence: number;
  digits: OcrDigitReading[];
}

export interface TesseractGrayCrop {
  gray: Uint8Array;
  width: number;
  height: number;
  rx0: number;
  ry0: number;
  scale: number;
  pad: number;
}

const MAX_SECTOR_DIM = 460;

export function computeOtsuThreshold(hist: Int32Array, total: number): number {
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

function tightenRectWithHints(
  imgW: number,
  imgH: number,
  rect: { x0: number; y0: number; x1: number; y1: number },
  digitHints: readonly OcrDigitReading[]
): { rx0: number; ry0: number; rx1: number; ry1: number } {
  let rx0 = Math.max(0, Math.min(imgW - 1, Math.floor(rect.x0)));
  let ry0 = Math.max(0, Math.min(imgH - 1, Math.floor(rect.y0)));
  let rx1 = Math.max(rx0 + 1, Math.min(imgW, Math.ceil(rect.x1)));
  let ry1 = Math.max(ry0 + 1, Math.min(imgH, Math.ceil(rect.y1)));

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

  return { rx0, ry0, rx1, ry1 };
}

function scaleAndPadGray(
  src: Uint8Array,
  tw: number,
  th: number,
  rx0: number,
  ry0: number,
  pad: number
): TesseractGrayCrop {
  const desiredScale = th < 56 ? 72 / Math.max(12, th) : 1.5;
  const outScale = Math.max(1, Math.min(3.5, desiredScale, MAX_SECTOR_DIM / Math.max(tw, th, 1)));
  const sw = Math.max(4, Math.round(tw * outScale));
  const sh = Math.max(4, Math.round(th * outScale));
  const cw = sw + pad * 2;
  const ch = sh + pad * 2;
  const out = new Uint8Array(cw * ch);
  out.fill(255);

  // Reamostragem bilinear limpa (funciona igualmente em Browser e Node sem depender de DOM)
  for (let y = 0; y < sh; y++) {
    const sy = ((y + 0.5) / outScale) - 0.5;
    const y0 = Math.max(0, Math.min(th - 1, Math.floor(sy)));
    const y1 = Math.max(0, Math.min(th - 1, y0 + 1));
    const fy = Math.max(0, Math.min(1, sy - y0));
    const dstOff = (y + pad) * cw + pad;
    const row0 = y0 * tw;
    const row1 = y1 * tw;
    for (let x = 0; x < sw; x++) {
      const sx = ((x + 0.5) / outScale) - 0.5;
      const x0 = Math.max(0, Math.min(tw - 1, Math.floor(sx)));
      const x1 = Math.max(0, Math.min(tw - 1, x0 + 1));
      const fx = Math.max(0, Math.min(1, sx - x0));
      const top = src[row0 + x0] * (1 - fx) + src[row0 + x1] * fx;
      const bot = src[row1 + x0] * (1 - fx) + src[row1 + x1] * fx;
      out[dstOff + x] = Math.round(top * (1 - fy) + bot * fy);
    }
  }

  return { gray: out, width: cw, height: ch, rx0, ry0, scale: outScale, pad };
}

/**
 * Gera um recorte em tons de cinza de alto contraste diretamente da máscara binária
 * limpa e sem inclinação (`geom.cleaned`) produzida pelo OpenCV (ISS-006).
 */
export function buildCleanMaskSectorCrop(
  cleanedMask: Uint8Array,
  imgW: number,
  imgH: number,
  rect: { x0: number; y0: number; x1: number; y1: number },
  digitHints: readonly OcrDigitReading[] = [],
  pad = 28
): TesseractGrayCrop | null {
  if (cleanedMask.length < imgW * imgH) return null;
  const { rx0, ry0, rx1, ry1 } = tightenRectWithHints(imgW, imgH, rect, digitHints);
  const rw = rx1 - rx0;
  const rh = ry1 - ry0;
  if (rw < 4 || rh < 4) return null;

  let ix0 = rw;
  let iy0 = rh;
  let ix1 = 0;
  let iy1 = 0;
  let inkPixels = 0;
  for (let y = 0; y < rh; y++) {
    const srcRow = (ry0 + y) * imgW + rx0;
    for (let x = 0; x < rw; x++) {
      if (cleanedMask[srcRow + x]) {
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

  // Converte 0/1 para preto-no-branco com leve espessamento se traço for muito fino
  const local = new Uint8Array(tw * th);
  let tightInk = 0;
  for (let y = 0; y < th; y++) {
    const srcRow = (ry0 + ty0 + y) * imgW + rx0 + tx0;
    const dstRow = y * tw;
    for (let x = 0; x < tw; x++) {
      const bit = cleanedMask[srcRow + x] ? 1 : 0;
      local[dstRow + x] = bit;
      tightInk += bit;
    }
  }

  const fillRatio = tightInk / Math.max(1, tw * th);
  const srcGray = new Uint8Array(tw * th);
  if (fillRatio < 0.08 && Math.max(tw, th) >= 36) {
    for (let y = 0; y < th; y++) {
      for (let x = 0; x < tw; x++) {
        const i = y * tw + x;
        const hit =
          local[i] ||
          (x > 0 && local[i - 1]) ||
          (x + 1 < tw && local[i + 1]) ||
          (y > 0 && local[i - tw]) ||
          (y + 1 < th && local[i + tw]);
        srcGray[i] = hit ? 0 : 255;
      }
    }
  } else {
    for (let i = 0; i < local.length; i++) {
      srcGray[i] = local[i] ? 0 : 255;
    }
  }

  return scaleAndPadGray(srcGray, tw, th, rx0 + tx0, ry0 + ty0, pad);
}

/**
 * Converte um recorte RGBA de um setor em imagem de alto contraste (Otsu local + margem branca)
 * otimizada para o LSTM do Tesseract.js (funciona em Browser e Node).
 */
export function buildRgbaHighContrastSectorCrop(
  rgba: Uint8ClampedArray,
  imgW: number,
  imgH: number,
  rect: { x0: number; y0: number; x1: number; y1: number },
  digitHints: readonly OcrDigitReading[] = [],
  pad = 28
): TesseractGrayCrop | null {
  const { rx0, ry0, rx1, ry1 } = tightenRectWithHints(imgW, imgH, rect, digitHints);
  const rw = rx1 - rx0;
  const rh = ry1 - ry0;
  if (rw < 4 || rh < 4) return null;

  const gray = new Uint8Array(rw * rh);
  const hist = new Int32Array(256);
  for (let y = 0; y < rh; y++) {
    const srcRow = (ry0 + y) * imgW;
    const dstRow = y * rw;
    for (let x = 0; x < rw; x++) {
      const p = (srcRow + rx0 + x) * 4;
      const r = rgba[p];
      const gCh = rgba[p + 1];
      const b = rgba[p + 2];
      // Também neutraliza destaques laranja/vermelho vivo no fallback RGBA (ISS-004)
      const isHighlight = (r >= 175 && b <= 95 && r - b >= 85) || (r >= 185 && gCh <= 90 && b <= 90 && r - gCh >= 95);
      const g = isHighlight ? 255 : Math.round(0.299 * r + 0.587 * gCh + 0.114 * b);
      gray[dstRow + x] = g;
      hist[g]++;
    }
  }

  const otsuT = computeOtsuThreshold(hist, rw * rh);
  const cutoff = Math.max(40, Math.min(210, Math.round(otsuT * 0.96)));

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

  const srcGray = new Uint8Array(tw * th);
  for (let y = 0; y < th; y++) {
    const srcRow = (ty0 + y) * rw;
    const dstRow = y * tw;
    for (let x = 0; x < tw; x++) {
      const g = gray[srcRow + tx0 + x];
      srcGray[dstRow + x] = g <= cutoff ? 0 : g <= cutoff + 24 ? Math.round(((g - cutoff) / 24) * 255) : 255;
    }
  }

  return scaleAndPadGray(srcGray, tw, th, rx0 + tx0, ry0 + ty0, pad);
}

export function makeFallbackDigitBoxes(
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

  // Se ONNX ficou abaixo do limiar ou vazio e Tesseract leu dígitos com confiança superior.
  // Proteção contra truncamento: se o ONNX já segmentou >= 2 dígitos distintos, não aceita
  // substituir por uma leitura mais curta do Tesseract (ex.: "32" -> "3"), salvo caso extremo.
  const losesDigits =
    onnx.digits.length >= 2 &&
    tess.text.length < onnx.digits.length &&
    !(onnx.confidence < 0.45 && tess.confidence >= 0.92);

  if (
    !losesDigits &&
    (!onnx.text || onnx.confidence < OCR_ACCEPT_CONFIDENCE) &&
    tess.confidence >= 0.62 &&
    tess.confidence > onnx.confidence + 0.02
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
