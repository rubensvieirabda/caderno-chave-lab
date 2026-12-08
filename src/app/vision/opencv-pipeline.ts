import type {
  BoundingBox,
  CascadeRowReading,
  OcrDigitReading,
  OcrReading,
  SectorCalibration
} from '../domain/models';
import { isHighlightAnnotationPixel } from './notebook-enhancer';
import {
  OCR_MODEL_VERSION,
  OPENCV_PREPROCESSING_VERSION,
  type OpenCvNamespace
} from './opencv-runtime';

export interface InkComponent {
  id: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  w: number;
  h: number;
  area: number;
  pixels: number[];
}

export interface DigitGroup {
  components: InkComponent[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface ExtractedDigitCrop {
  bbox: BoundingBox;
  crop: Float32Array;
}

export interface SectorRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface ExtractedSectors {
  dividend: { rect: SectorRect | null; digits: ExtractedDigitCrop[] };
  divisor: { rect: SectorRect | null; digits: ExtractedDigitCrop[] };
  quotient: { rect: SectorRect | null; digits: ExtractedDigitCrop[] };
  cascade: { rect: SectorRect | null; digits: ExtractedDigitCrop[] };
}

export interface OpenCvPreprocessResult {
  cleaned: Uint8Array;
  threshold: number;
  binaryInk: number;
  removedLinePixels: number;
  noiseRemoved: number;
}

export interface VisionPassCandidate<G, O> {
  preprocessed: OpenCvPreprocessResult;
  geometry: G;
  ocr: O;
}

export interface OpenCvGeometryResult {
  cleaned: Uint8Array;
  polylines: number[][][];
  rawVertices: number;
  rdpVertices: number;
  sectors: SectorCalibration;
  deskewAngleDeg: number;
}

interface HorizontalCandidate {
  y: number;
  y0: number;
  y1: number;
  x0: number;
  x1: number;
  len: number;
  angleDeg: number;
  source: 'run' | 'hough' | 'poly';
}

interface VerticalCandidate {
  x: number;
  y0: number;
  y1: number;
  len: number;
  angleDeg: number;
  source: 'run' | 'hough' | 'poly';
}

function deleteOpenCvObjects(objects: Array<{ delete?: () => void } | null | undefined>): void {
  for (let i = objects.length - 1; i >= 0; i--) {
    const obj = objects[i];
    if (obj && typeof obj.delete === 'function') {
      try {
        obj.delete();
      } catch {
        // ignore double-delete
      }
    }
  }
}

/**
 * Redimensiona RGBA mantendo rastreabilidade de coordenadas via OpenCV `cv.resize`.
 */
export function resizeRgbaWithOpenCv(
  cv: OpenCvNamespace,
  srcRgba: Uint8ClampedArray,
  srcWidth: number,
  srcHeight: number,
  maxDim = 960
): { rgba: Uint8ClampedArray; width: number; height: number; scale: number } {
  const scale = Math.min(1, maxDim / Math.max(srcWidth, srcHeight));
  const width = Math.max(1, Math.round(srcWidth * scale));
  const height = Math.max(1, Math.round(srcHeight * scale));
  if (width === srcWidth && height === srcHeight) {
    return {
      rgba: new Uint8ClampedArray(srcRgba),
      width,
      height,
      scale: 1
    };
  }

  const mats: Array<{ delete?: () => void }> = [];
  try {
    const srcMat = cv['matFromArray'](srcHeight, srcWidth, cv['CV_8UC4'], srcRgba);
    mats.push(srcMat);
    const dstMat = new cv['Mat']();
    mats.push(dstMat);
    const dsize = new cv['Size'](width, height);
    cv['resize'](
      srcMat,
      dstMat,
      dsize,
      0,
      0,
      scale < 1 ? cv['INTER_AREA'] : cv['INTER_LINEAR']
    );
    const rgba = new Uint8ClampedArray(dstMat['data']);
    return { rgba, width, height, scale };
  } finally {
    deleteOpenCvObjects(mats);
  }
}

function buildInkGrayArray(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const total = width * height;
  const gray = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    if (isHighlightAnnotationPixel(r, g, b)) {
      gray[i] = 255;
    } else {
      gray[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    }
  }
  return gray;
}

/**
 * Normaliza iluminação desigual (sombras e papel escuro), binariza preservando
 * traços finos e remove pautas horizontais e ruído isolado usando OpenCV.js.
 */
export function preprocessAndBinarizeWithOpenCv(
  cv: OpenCvNamespace,
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): OpenCvPreprocessResult {
  const mats: Array<{ delete?: () => void }> = [];
  try {
    const grayBytes = buildInkGrayArray(rgba, width, height);
    const grayMat = cv['matFromArray'](height, width, cv['CV_8UC1'], grayBytes);
    mats.push(grayMat);

    // Binarização híbrida OpenCV:
    // 1) Otsu global na luminância preserva fielmente a espessura natural em cadernos comuns;
    // 2) Normalização local de iluminação (bg - gray) recupera traços em sombras e traços finos em fundo claro.
    const globalOtsuMat = new cv['Mat']();
    mats.push(globalOtsuMat);
    const globalOtsuT = Number(
      cv['threshold'](grayMat, globalOtsuMat, 0, 255, cv['THRESH_BINARY_INV'] | cv['THRESH_OTSU'])
    );

    const minSide = Math.min(width, height);
    let k = Math.max(41, Math.round(minSide * 0.16));
    if (k % 2 === 0) k += 1;
    const bgMat = new cv['Mat']();
    mats.push(bgMat);
    cv['GaussianBlur'](grayMat, bgMat, new cv['Size'](k, k), 0, 0, cv['BORDER_REPLICATE']);

    const grayData = grayMat['data'] as Uint8Array;
    const bgData = bgMat['data'] as Uint8Array;
    const normData = new Uint8Array(width * height);
    for (let i = 0; i < normData.length; i++) {
      const diff = bgData[i] - grayData[i];
      normData[i] = diff > 0 ? diff : 0;
    }

    const normMat = cv['matFromArray'](height, width, cv['CV_8UC1'], normData);
    mats.push(normMat);
    const normOtsuMat = new cv['Mat']();
    mats.push(normOtsuMat);
    const normOtsuT = Number(
      cv['threshold'](normMat, normOtsuMat, 0, 255, cv['THRESH_BINARY'] | cv['THRESH_OTSU'])
    );

    const globalData = globalOtsuMat['data'] as Uint8Array;
    let globalInk = 0;
    for (let i = 0; i < globalData.length; i++) {
      if (globalData[i] > 0) globalInk++;
    }
    const globalInkRatio = globalInk / Math.max(1, width * height);

    // Se Otsu global foi enganado por sombra/gradiente (>8.5% da ROI) ou em entrada
    // de alto contraste com traço fino (normOtsuT > 65), usa a resposta normalizada local.
    const binary = new Uint8Array(width * height);
    let binaryInk = 0;
    let otsuT = globalOtsuT;

    if (globalInkRatio > 0.085) {
      const shadowT = Math.max(16, Math.round(normOtsuT * 0.85));
      otsuT = shadowT;
      for (let i = 0; i < binary.length; i++) {
        if (normData[i] >= shadowT) {
          binary[i] = 1;
          binaryInk++;
        }
      }
    } else if (normOtsuT > 65) {
      const thinT = globalOtsuT > 155 ? Math.max(40, Math.round(normOtsuT * 0.6)) : Math.max(32, Math.round(normOtsuT * 0.32));
      for (let i = 0; i < binary.length; i++) {
        if ((globalOtsuT <= 155 && globalData[i] > 0) || normData[i] >= thinT) {
          binary[i] = 1;
          binaryInk++;
        }
      }
    } else {
      for (let i = 0; i < binary.length; i++) {
        if (globalData[i] > 0) {
          binary[i] = 1;
          binaryInk++;
        }
      }
    }

    const stripped = stripNotebookLinesAndSpeckles(cv, binary, width, height, 3);
    return {
      cleaned: stripped.cleaned,
      threshold: Math.round(otsuT),
      binaryInk,
      removedLinePixels: stripped.removedLinePixels,
      noiseRemoved: stripped.noiseRemoved
    };
  } finally {
    deleteOpenCvObjects(mats);
  }
}

/**
 * Segunda passagem com limiarização adaptativa gaussiana do OpenCV para quadros
 * com sombra acentuada ou iluminação muito desigual entre setores.
 */
export function preprocessAdaptiveWithOpenCv(
  cv: OpenCvNamespace,
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): OpenCvPreprocessResult {
  const mats: Array<{ delete?: () => void }> = [];
  try {
    const grayBytes = buildInkGrayArray(rgba, width, height);
    const grayMat = cv['matFromArray'](height, width, cv['CV_8UC1'], grayBytes);
    mats.push(grayMat);

    const blurMat = new cv['Mat']();
    mats.push(blurMat);
    cv['GaussianBlur'](grayMat, blurMat, new cv['Size'](3, 3), 0, 0, cv['BORDER_REPLICATE']);

    const minSide = Math.min(width, height);
    let blockSize = Math.max(21, Math.round(minSide * 0.08));
    if (blockSize % 2 === 0) blockSize += 1;

    const adaptMat = new cv['Mat']();
    mats.push(adaptMat);
    cv['adaptiveThreshold'](
      blurMat,
      adaptMat,
      255,
      cv['ADAPTIVE_THRESH_GAUSSIAN_C'],
      cv['THRESH_BINARY_INV'],
      blockSize,
      12
    );

    const adaptData = adaptMat['data'] as Uint8Array;
    const binary = new Uint8Array(width * height);
    let binaryInk = 0;
    for (let i = 0; i < adaptData.length; i++) {
      if (adaptData[i] > 0) {
        binary[i] = 1;
        binaryInk++;
      }
    }

    const stripped = stripNotebookLinesAndSpeckles(cv, binary, width, height, 4);
    return {
      cleaned: stripped.cleaned,
      threshold: blockSize,
      binaryInk,
      removedLinePixels: stripped.removedLinePixels,
      noiseRemoved: stripped.noiseRemoved
    };
  } finally {
    deleteOpenCvObjects(mats);
  }
}

function stripNotebookLinesAndSpeckles(
  cv: OpenCvNamespace,
  binary: Uint8Array,
  width: number,
  height: number,
  maxNoiseArea = 3
): { cleaned: Uint8Array; removedLinePixels: number; noiseRemoved: number } {
  const mats: Array<{ delete?: () => void }> = [];
  try {
    // Remoção de pautas horizontais contínuas de caderno (>= 72% da largura e finas)
    const cleaned = new Uint8Array(binary);
    let removedLinePixels = 0;
    const ruledRowThreshold = Math.floor(width * 0.72);
    const rowCounts = new Int32Array(height);
    for (let y = 0; y < height; y++) {
      const off = y * width;
      let count = 0;
      for (let x = 0; x < width; x++) {
        if (cleaned[off + x]) count++;
      }
      rowCounts[y] = count;
    }

    for (let y = 0; y < height; y++) {
      if (rowCounts[y] < ruledRowThreshold) continue;
      let bandEnd = y;
      while (bandEnd + 1 < height && rowCounts[bandEnd + 1] >= ruledRowThreshold * 0.78) {
        bandEnd++;
      }
      // Suporta pautas horizontais retas de 1 a 6 px (ISS-003), preservando colunas onde um dígito cruza a pauta
      if (bandEnd - y + 1 <= 6) {
        for (let x = 0; x < width; x++) {
          const above = y > 0 ? cleaned[(y - 1) * width + x] : 0;
          const below = bandEnd + 1 < height ? cleaned[(bandEnd + 1) * width + x] : 0;
          if (!above && !below) {
            for (let yy = y; yy <= bandEnd; yy++) {
              const idx = yy * width + x;
              if (cleaned[idx]) {
                cleaned[idx] = 0;
                removedLinePixels++;
              }
            }
          }
        }
      }
      y = bandEnd;
    }

    // Remoção OpenCV de pautas horizontais/inclinadas (±12°) atravessando de margem a margem da ROI (até 8px — ISS-003)
    const ruled255 = new Uint8Array(cleaned.length);
    for (let i = 0; i < cleaned.length; i++) ruled255[i] = cleaned[i] ? 255 : 0;
    const ruledMat = cv['matFromArray'](height, width, cv['CV_8UC1'], ruled255);
    mats.push(ruledMat);
    const ruledCloseK = cv['getStructuringElement'](cv['MORPH_RECT'], new cv['Size'](15, 3));
    mats.push(ruledCloseK);
    const ruledClosedMat = new cv['Mat']();
    mats.push(ruledClosedMat);
    cv['morphologyEx'](ruledMat, ruledClosedMat, cv['MORPH_CLOSE'], ruledCloseK);

    const ruledLinesMat = new cv['Mat']();
    mats.push(ruledLinesMat);
    cv['HoughLinesP'](
      ruledClosedMat,
      ruledLinesMat,
      1,
      Math.PI / 180,
      Math.max(40, Math.round(width * 0.45)),
      Math.max(40, Math.round(width * 0.68)),
      Math.max(36, Math.round(width * 0.14))
    );
    const rData = ruledLinesMat['data32S'] as Int32Array;
    for (let li = 0; li < Number(ruledLinesMat['rows']); li++) {
      let lx0 = rData[li * 4];
      let ly0 = rData[li * 4 + 1];
      let lx1 = rData[li * 4 + 2];
      let ly1 = rData[li * 4 + 3];
      if (lx1 < lx0) {
        [lx0, lx1] = [lx1, lx0];
        [ly0, ly1] = [ly1, ly0];
      }
      const dx = lx1 - lx0;
      const dy = ly1 - ly0;
      const angle = Math.abs((Math.atan2(dy, dx) * 180) / Math.PI);
      // Somente linhas contínuas atravessando de margem a margem da ROI (nunca a haste da chave)
      if (angle > 12 || lx0 > width * 0.14 || lx1 < width * 0.86 || dx < width * 0.72) {
        continue;
      }
      const colsHits: Array<{ x: number; top: number; bot: number }> = [];
      let hitCols = 0;
      const startX = Math.max(0, lx0);
      const endX = Math.min(width - 1, lx1);
      for (let x = startX; x <= endX; x++) {
        const yEst = Math.round(ly0 + (dy * (x - lx0)) / Math.max(1, dx));
        let yHit = -1;
        for (let oy = 0; oy <= 6; oy++) {
          const candidates = oy === 0 ? [yEst] : [yEst - oy, yEst + oy];
          for (const cy of candidates) {
            if (cy >= 0 && cy < height && cleaned[cy * width + x]) {
              yHit = cy;
              break;
            }
          }
          if (yHit !== -1) break;
        }
        if (yHit === -1) continue;
        hitCols++;
        let top = yHit;
        let bot = yHit;
        while (top > 0 && cleaned[(top - 1) * width + x] && yHit - top < 8) top--;
        while (bot + 1 < height && cleaned[(bot + 1) * width + x] && bot - yHit < 8) bot++;
        if (bot - top + 1 <= 5) {
          colsHits.push({ x, top, bot });
        }
      }
      if (hitCols < (endX - startX + 1) * 0.68) continue;
      for (const hit of colsHits) {
        for (let yy = hit.top; yy <= hit.bot; yy++) {
          cleaned[yy * width + hit.x] = 0;
          removedLinePixels++;
        }
      }
    }

    // Remoção de ruído isolado (<= maxNoiseArea px) via connectedComponentsWithStats do OpenCV
    const cleanMat = cv['matFromArray'](height, width, cv['CV_8UC1'], cleaned);
    mats.push(cleanMat);
    const labelsMat = new cv['Mat']();
    mats.push(labelsMat);
    const statsMat = new cv['Mat']();
    mats.push(statsMat);
    const centroidsMat = new cv['Mat']();
    mats.push(centroidsMat);
    const numLabels = Number(
      cv['connectedComponentsWithStats'](cleanMat, labelsMat, statsMat, centroidsMat, 8, cv['CV_32SC1'])
    );
    const statsData = statsMat['data32S'] as Int32Array;
    const labelsData = labelsMat['data32S'] as Int32Array;
    const dropLabel = new Uint8Array(numLabels);
    let noiseRemoved = 0;
    for (let lbl = 1; lbl < numLabels; lbl++) {
      const area = statsData[lbl * 5 + 4];
      if (area <= maxNoiseArea) {
        dropLabel[lbl] = 1;
        noiseRemoved += area;
      }
    }
    if (noiseRemoved > 0) {
      for (let i = 0; i < cleaned.length; i++) {
        if (cleaned[i] && dropLabel[labelsData[i]]) {
          cleaned[i] = 0;
        }
      }
    }

    return {
      cleaned,
      removedLinePixels,
      noiseRemoved
    };
  } finally {
    deleteOpenCvObjects(mats);
  }
}

function longestRun1D(occ: Uint8Array, from: number, to: number, gap: number) {
  let best = 0;
  let bestStart = from;
  let bestEnd = from;
  let i = from;
  while (i <= to) {
    if (!occ[i]) {
      i++;
      continue;
    }
    const start = i;
    let last = i;
    let j = i + 1;
    while (j <= to) {
      if (occ[j]) {
        last = j;
        j++;
        continue;
      }
      let k = j;
      while (k <= to && k <= j + gap && !occ[k]) k++;
      if (k <= to && occ[k]) {
        j = k;
      } else {
        break;
      }
    }
    const len = last - start + 1;
    if (len > best) {
      best = len;
      bestStart = start;
      bestEnd = last;
    }
    i = Math.max(j, i + 1);
  }
  return { len: best, start: bestStart, end: bestEnd };
}

function extractPolylinesWithOpenCv(
  cv: OpenCvNamespace,
  mask: Uint8Array,
  width: number,
  height: number
): { polylines: number[][][]; rawVertices: number; rdpVertices: number } {
  const mats: Array<{ delete?: () => void }> = [];
  try {
    const binMat = cv['matFromArray'](height, width, cv['CV_8UC1'], mask);
    mats.push(binMat);
    const contours = new cv['MatVector']();
    mats.push(contours);
    const hierarchy = new cv['Mat']();
    mats.push(hierarchy);
    cv['findContours'](binMat, contours, hierarchy, cv['RETR_LIST'], cv['CHAIN_APPROX_SIMPLE']);

    const polylines: number[][][] = [];
    let rawVertices = 0;
    let rdpVertices = 0;
    const count = Number(contours['size']());
    for (let i = 0; i < count; i++) {
      const cnt = contours['get'](i);
      mats.push(cnt);
      const numPts = Number(cnt['rows']);
      if (numPts < 2) continue;
      rawVertices += numPts;

      const approx = new cv['Mat']();
      mats.push(approx);
      cv['approxPolyDP'](cnt, approx, 1.8, false);
      const approxRows = Number(approx['rows']);
      if (approxRows < 2) continue;

      const pts: number[][] = [];
      const data = approx['data32S'] as Int32Array;
      for (let p = 0; p < approxRows; p++) {
        pts.push([data[p * 2], data[p * 2 + 1]]);
      }
      if (pts.length >= 2) {
        polylines.push(pts);
        rdpVertices += pts.length;
      }
    }
    return { polylines, rawVertices, rdpVertices };
  } finally {
    deleteOpenCvObjects(mats);
  }
}

function computeInkBbox(mask: Uint8Array, width: number, height: number) {
  let inkTotal = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    const off = y * width;
    for (let x = 0; x < width; x++) {
      if (!mask[off + x]) continue;
      inkTotal++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  const bw = maxX >= minX ? maxX - minX + 1 : 0;
  const bh = maxY >= minY ? maxY - minY + 1 : 0;
  return {
    inkTotal,
    minX,
    minY,
    maxX,
    maxY,
    bw,
    bh,
    hasInk: inkTotal > 24 && bw > 8 && bh > 8
  };
}

function detectChaveCandidates(
  cv: OpenCvNamespace,
  mask: Uint8Array,
  polylines: number[][][],
  width: number,
  height: number
): {
  bboxInfo: ReturnType<typeof computeInkBbox>;
  hLine: HorizontalCandidate | null;
  vLine: VerticalCandidate | null;
  geometryScore: number;
} {
  const bboxInfo = computeInkBbox(mask, width, height);
  if (!bboxInfo.hasInk) {
    return { bboxInfo, hLine: null, vLine: null, geometryScore: 0 };
  }

  const { minX, minY, maxX, maxY, bw, bh } = bboxInfo;
  const hCandidates: HorizontalCandidate[] = [];
  const vCandidates: VerticalCandidate[] = [];

  // 1. Candidatos via HoughLinesP sobre morfologia direcional (captura traços finos e inclinados)
  const mats: Array<{ delete?: () => void }> = [];
  try {
    const bin255 = new Uint8Array(mask.length);
    for (let i = 0; i < mask.length; i++) bin255[i] = mask[i] ? 255 : 0;
    const srcMat = cv['matFromArray'](height, width, cv['CV_8UC1'], bin255);
    mats.push(srcMat);

    const hKernel = cv['getStructuringElement'](cv['MORPH_RECT'], new cv['Size'](9, 3));
    mats.push(hKernel);
    const hClosed = new cv['Mat']();
    mats.push(hClosed);
    cv['morphologyEx'](srcMat, hClosed, cv['MORPH_CLOSE'], hKernel);

    const hLinesMat = new cv['Mat']();
    mats.push(hLinesMat);
    cv['HoughLinesP'](
      hClosed,
      hLinesMat,
      1,
      Math.PI / 180,
      Math.max(24, Math.round(bw * 0.14)),
      Math.max(24, Math.round(bw * 0.16)),
      Math.max(8, Math.round(bw * 0.04))
    );
    const hData = hLinesMat['data32S'] as Int32Array;
    for (let i = 0; i < Number(hLinesMat['rows']); i++) {
      let x0 = hData[i * 4];
      let y0 = hData[i * 4 + 1];
      let x1 = hData[i * 4 + 2];
      let y1 = hData[i * 4 + 3];
      if (x1 < x0) {
        [x0, x1] = [x1, x0];
        [y0, y1] = [y1, y0];
      }
      const dx = x1 - x0;
      const dy = y1 - y0;
      const len = Math.hypot(dx, dy);
      const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
      const cy = (y0 + y1) / 2;
      if (Math.abs(angleDeg) <= 22 && len >= bw * 0.12 && cy <= minY + bh * 0.65) {
        hCandidates.push({
          y: Math.round(cy),
          y0,
          y1,
          x0,
          x1,
          len: Math.round(len),
          angleDeg,
          source: 'hough'
        });
      }
    }

    const vKernel = cv['getStructuringElement'](cv['MORPH_RECT'], new cv['Size'](3, 9));
    mats.push(vKernel);
    const vClosed = new cv['Mat']();
    mats.push(vClosed);
    cv['morphologyEx'](srcMat, vClosed, cv['MORPH_CLOSE'], vKernel);

    const vLinesMat = new cv['Mat']();
    mats.push(vLinesMat);
    cv['HoughLinesP'](
      vClosed,
      vLinesMat,
      1,
      Math.PI / 180,
      Math.max(18, Math.round(bh * 0.09)),
      Math.max(18, Math.round(bh * 0.09)),
      Math.max(8, Math.round(bh * 0.04))
    );
    const vData = vLinesMat['data32S'] as Int32Array;
    for (let i = 0; i < Number(vLinesMat['rows']); i++) {
      let x0 = vData[i * 4];
      let y0 = vData[i * 4 + 1];
      let x1 = vData[i * 4 + 2];
      let y1 = vData[i * 4 + 3];
      if (y1 < y0) {
        [x0, x1] = [x1, x0];
        [y0, y1] = [y1, y0];
      }
      const dx = x1 - x0;
      const dy = y1 - y0;
      const len = Math.hypot(dx, dy);
      const angleFromVertical = (Math.atan2(dx, dy) * 180) / Math.PI;
      if (Math.abs(angleFromVertical) <= 22 && len >= bh * 0.09 && y0 <= minY + bh * 0.5) {
        vCandidates.push({
          x: Math.round((x0 + x1) / 2),
          y0,
          y1,
          len: Math.round(len),
          angleDeg: angleFromVertical,
          source: 'hough'
        });
      }
    }
  } finally {
    deleteOpenCvObjects(mats);
  }

  // 2. Candidatos via projeção 1D (estabilidade em hastes retas)
  const hGap = Math.max(4, Math.round(bw * 0.015));
  const hMinLen = Math.max(18, Math.round(bw * 0.12));
  const hBand = new Uint8Array(bw);
  const yLimit = Math.min(height - 2, minY + Math.round(bh * 0.65));
  for (let y = Math.max(1, minY + 1); y <= yLimit; y++) {
    let any = false;
    for (let x = minX; x <= maxX; x++) {
      const hit = mask[(y - 1) * width + x] || mask[y * width + x] || mask[(y + 1) * width + x];
      hBand[x - minX] = hit ? 1 : 0;
      if (hit) any = true;
    }
    if (!any) continue;
    const run = longestRun1D(hBand, 0, bw - 1, hGap);
    if (run.len >= hMinLen) {
      hCandidates.push({
        y,
        y0: y,
        y1: y,
        x0: minX + run.start,
        x1: minX + run.end,
        len: run.len,
        angleDeg: 0,
        source: 'run'
      });
    }
  }

  const vGap = Math.max(5, Math.round(bh * 0.02));
  const vMinLen = Math.max(16, Math.round(bh * 0.1));
  const vBand = new Uint8Array(bh);
  for (let x = minX; x <= maxX; x++) {
    let any = false;
    for (let y = minY; y <= maxY; y++) {
      let hit = 0;
      for (let dx = -2; dx <= 2 && !hit; dx++) {
        const xx = x + dx;
        if (xx >= 0 && xx < width && mask[y * width + xx]) hit = 1;
      }
      vBand[y - minY] = hit;
      if (hit) any = true;
    }
    if (!any) continue;
    const run = longestRun1D(vBand, 0, bh - 1, vGap);
    if (run.len >= vMinLen && minY + run.start <= minY + bh * 0.45) {
      vCandidates.push({
        x,
        y0: minY + run.start,
        y1: minY + run.end,
        len: run.len,
        angleDeg: 0,
        source: 'run'
      });
    }
  }

  // 3. Candidatos via polilinhas OpenCV (fallback para segmentos inclinados)
  for (const pts of polylines) {
    for (let i = 1; i < pts.length; i++) {
      const [left, right] = [pts[i - 1], pts[i]].sort((a, b) => a[0] - b[0]);
      const dx = right[0] - left[0];
      const dy = right[1] - left[1];
      if (dx >= bw * 0.18 && Math.abs(dy) <= dx * 0.28) {
        const cy = Math.round((left[1] + right[1]) / 2);
        if (cy <= minY + bh * 0.6) {
          hCandidates.push({
            y: cy,
            y0: left[1],
            y1: right[1],
            x0: left[0],
            x1: right[0],
            len: Math.round(Math.hypot(dx, dy)),
            angleDeg: (Math.atan2(dy, dx) * 180) / Math.PI,
            source: 'poly'
          });
        }
      }
      const [top, bottom] = pts[i - 1][1] <= pts[i][1] ? [pts[i - 1], pts[i]] : [pts[i], pts[i - 1]];
      const vdy = bottom[1] - top[1];
      const vdx = bottom[0] - top[0];
      if (vdy >= bh * 0.1 && Math.abs(vdx) <= vdy * 0.25 && top[1] <= minY + bh * 0.45) {
        vCandidates.push({
          x: Math.round((top[0] + bottom[0]) / 2),
          y0: top[1],
          y1: bottom[1],
          len: Math.round(Math.hypot(vdx, vdy)),
          angleDeg: (Math.atan2(vdx, vdy) * 180) / Math.PI,
          source: 'poly'
        });
      }
    }
  }

  // 4. Pontuação conjunta de pares (H, V) formando a chave em L:
  // separa a chave em L dos traços de subtração da cascata.
  let bestScore = -Infinity;
  let bestH: HorizontalCandidate | null = null;
  let bestV: VerticalCandidate | null = null;

  const maxCornerDistX = Math.max(14, Math.round(bw * 0.08));
  const maxCornerDistY = Math.max(14, Math.round(bh * 0.08));

  const countBoxInk = (x0: number, y0: number, x1: number, y1: number): number => {
    const cx0 = Math.max(0, Math.min(width - 1, Math.round(x0)));
    const cy0 = Math.max(0, Math.min(height - 1, Math.round(y0)));
    const cx1 = Math.max(0, Math.min(width - 1, Math.round(x1)));
    const cy1 = Math.max(0, Math.min(height - 1, Math.round(y1)));
    let sum = 0;
    for (let yy = cy0; yy <= cy1; yy += 2) {
      const rowOff = yy * width;
      for (let xx = cx0; xx <= cx1; xx += 2) {
        if (mask[rowOff + xx]) sum++;
      }
    }
    return sum;
  };

  for (const h of hCandidates) {
    const hRelY = (h.y - minY) / bh;
    if (hRelY < 0.06 || hRelY > 0.68) continue;

    for (const v of vCandidates) {
      const vRelX = (v.x - minX) / bw;
      if (vRelX < 0.18 || vRelX > 0.85) continue;
      // V deve ficar acima de H e terminar próximo à extremidade esquerda de H
      if (v.y0 >= h.y - 8) continue;

      const distX = Math.abs(v.x - h.x0);
      const maxOverhangBelowH = Math.max(Math.round(maxCornerDistY * 1.5), Math.round(v.len * 0.45));
      const crosses =
        v.y0 <= h.y0 + maxCornerDistY &&
        v.y1 >= h.y0 - maxCornerDistY &&
        v.y1 <= h.y0 + maxOverhangBelowH;
      const distY = Math.abs(v.y1 - h.y0);
      if (distX > maxCornerDistX && !(v.x >= h.x0 - 8 && v.x <= h.x0 + bw * 0.14 && crosses)) {
        continue;
      }
      if (!crosses && distY > maxCornerDistY) continue;
      if (v.y1 > h.y0 + maxOverhangBelowH) continue;

      // Garante que H se estende majoritariamente para a direita de V (não é barra de subtração à esquerda)
      if (h.x1 - v.x < bw * 0.11) continue;

      const orthoDiff = Math.abs(h.angleDeg + v.angleDeg);
      if (orthoDiff > 28) continue;

      // Penaliza cantos falsos onde o bolsão do divisor ou dividendo está vazio
      const bandTop = Math.max(minY, v.y0 - 6);
      const bandBot = Math.max(bandTop + 4, h.y - 4);
      const divisorPocketInk = countBoxInk(v.x + 5, bandTop, Math.min(maxX, h.x1), bandBot);
      const dividendPocketInk = countBoxInk(Math.max(minX, v.x - bw * 0.48), bandTop, v.x - 5, bandBot);
      const emptyPocketPenalty =
        (divisorPocketInk < 3 ? 55 : 0) + (dividendPocketInk < 3 ? 45 : 0);

      const posPenalty = Math.abs(hRelY - 0.28) * 120 + Math.abs(vRelX - 0.5) * 80;
      const cornerPenalty = distX * 1.6 + distY * 1.6 + orthoDiff * 3.0 + Math.abs(h.angleDeg) * 10.0;
      const score = h.len * 1.0 + v.len * 1.15 - cornerPenalty - posPenalty - emptyPocketPenalty;

      if (score > bestScore) {
        bestScore = score;
        bestH = h;
        bestV = v;
      }
    }
  }

  return {
    bboxInfo,
    hLine: bestH,
    vLine: bestV,
    geometryScore: bestScore > 0 ? bestScore : 0
  };
}

/**
 * Calibra setores da Chave Brasileira com detecção conjunta (Hough + runs + polilinhas)
 * e correção automática de inclinação (`cv.warpAffine`) quando há evidência geométrica.
 */
export function calibrateChaveWithOpenCv(
  cv: OpenCvNamespace,
  initialCleaned: Uint8Array,
  width: number,
  height: number
): OpenCvGeometryResult {
  let workingMask = new Uint8Array(initialCleaned);
  let vec = extractPolylinesWithOpenCv(cv, workingMask, width, height);
  let cand = detectChaveCandidates(cv, workingMask, vec.polylines, width, height);
  let deskewAngleDeg = 0;

  if (cand.hLine && cand.vLine) {
    const hAngle = cand.hLine.angleDeg;
    const orthoAgreement = Math.abs(cand.hLine.angleDeg + cand.vLine.angleDeg);
    if (Math.abs(hAngle) >= 4.0 && Math.abs(hAngle) <= 15 && orthoAgreement <= 4.0) {
      const mats: Array<{ delete?: () => void }> = [];
      try {
        const bin255 = new Uint8Array(workingMask.length);
        for (let i = 0; i < workingMask.length; i++) bin255[i] = workingMask[i] ? 255 : 0;
        const srcMat = cv['matFromArray'](height, width, cv['CV_8UC1'], bin255);
        mats.push(srcMat);
        const dstMat = new cv['Mat']();
        mats.push(dstMat);
        const center = new cv['Point'](cand.vLine.x, cand.hLine.y0);
        const rotMat = cv['getRotationMatrix2D'](center, hAngle, 1.0);
        mats.push(rotMat);
        cv['warpAffine'](
          srcMat,
          dstMat,
          rotMat,
          new cv['Size'](width, height),
          cv['INTER_LINEAR'],
          cv['BORDER_REPLICATE'],
          new cv['Scalar'](0)
        );
        const rotated = dstMat['data'] as Uint8Array;
        const deskewedMask = new Uint8Array(rotated.length);
        for (let i = 0; i < rotated.length; i++) {
          deskewedMask[i] = rotated[i] >= 96 ? 1 : 0;
        }
        const rotatedVec = extractPolylinesWithOpenCv(cv, deskewedMask, width, height);
        const rotatedCand = detectChaveCandidates(
          cv,
          deskewedMask,
          rotatedVec.polylines,
          width,
          height
        );
        if (rotatedCand.hLine && rotatedCand.vLine) {
          workingMask = deskewedMask;
          vec = rotatedVec;
          cand = rotatedCand;
          deskewAngleDeg = Number(hAngle.toFixed(2));
        }
      } finally {
        deleteOpenCvObjects(mats);
      }
    }
  }

  const { bboxInfo, hLine, vLine } = cand;
  const { hasInk, minX, minY, bw, bh, inkTotal } = bboxInfo;

  let splitX: number;
  let splitY: number;
  let method: string;
  if (!hasInk) {
    splitX = Math.round(width * 0.56);
    splitY = Math.round(height * 0.34);
    method = 'image-fixed-fallback';
  } else if (hLine && vLine) {
    splitX = vLine.x;
    splitY = Math.round((hLine.y0 + vLine.y1) / 2);
    method = 'L-lines';
  } else if (hLine) {
    splitX = hLine.x0;
    splitY = hLine.y0;
    method = 'horizontal-only';
  } else {
    splitX = Math.round(minX + bw * 0.48);
    splitY = Math.round(minY + bh * 0.3);
    method = 'bbox-fallback';
  }

  if (hasInk) {
    splitX = Math.max(minX + Math.round(bw * 0.1), Math.min(minX + Math.round(bw * 0.9), splitX));
    splitY = Math.max(minY + Math.round(bh * 0.08), Math.min(minY + Math.round(bh * 0.8), splitY));
  }

  const sectorInk = { dividend: 0, divisor: 0, quotient: 0, cascade: 0 };
  for (let y = 0; y < height; y++) {
    const off = y * width;
    for (let x = 0; x < width; x++) {
      if (!workingMask[off + x]) continue;
      if (x <= splitX && y <= splitY) sectorInk.dividend++;
      else if (x > splitX && y <= splitY) sectorInk.divisor++;
      else if (x > splitX && y > splitY) sectorInk.quotient++;
      else sectorInk.cascade++;
    }
  }

  const nonEmpty = Object.values(sectorInk).filter((v) => v > 0).length;
  const chaveGeometryDetected = !!(hasInk && hLine && vLine && nonEmpty >= 3);

  const counts = { dividend: 0, divisor: 0, quotient: 0, cascade: 0 };
  for (const pl of vec.polylines) {
    let sx = 0;
    let sy = 0;
    for (const pt of pl) {
      sx += pt[0];
      sy += pt[1];
    }
    const cx = sx / pl.length;
    const cy = sy / pl.length;
    if (cx <= splitX && cy <= splitY) counts.dividend++;
    else if (cx > splitX && cy <= splitY) counts.divisor++;
    else if (cx > splitX && cy > splitY) counts.quotient++;
    else counts.cascade++;
  }

  const sectors: SectorCalibration = {
    splitX,
    splitY,
    chaveGeometryDetected,
    geometryConfidence: Number(Math.min(1, cand.geometryScore / 320).toFixed(3)),
    counts,
    sectorInk,
    inkTotal,
    method,
    bbox: hasInk ? { x: minX, y: minY, w: bw, h: bh } : null,
    hLine: hLine
      ? {
          y: splitY,
          x0: hLine.x0,
          x1: hLine.x1,
          len: hLine.len,
          angleDeg: Number(hLine.angleDeg.toFixed(2))
        }
      : null,
    vLine: vLine
      ? {
          x: vLine.x,
          y0: vLine.y0,
          y1: vLine.y1,
          len: vLine.len,
          angleDeg: Number(vLine.angleDeg.toFixed(2))
        }
      : null,
    splitNorm: hasInk
      ? {
          x: Number(((splitX - minX) / bw).toFixed(3)),
          y: Number(((splitY - minY) / bh).toFixed(3))
        }
      : { x: 0.56, y: 0.34 }
  };

  return {
    cleaned: workingMask,
    polylines: vec.polylines,
    rawVertices: vec.rawVertices,
    rdpVertices: vec.rdpVertices,
    sectors,
    deskewAngleDeg
  };
}

export function ocrSectorRects(
  sectors: Pick<SectorCalibration, 'bbox' | 'splitX' | 'splitY'> &
    Partial<Pick<SectorCalibration, 'hLine' | 'vLine'>>,
  width: number,
  height: number
): Record<'dividend' | 'divisor' | 'quotient' | 'cascade', SectorRect | null> {
  const bbox = sectors.bbox || { x: 0, y: 0, w: width, h: height };
  const minX = Math.max(0, bbox.x);
  const minY = Math.max(0, bbox.y);
  const maxX = Math.min(width, bbox.x + bbox.w);
  const maxY = Math.min(height, bbox.y + bbox.h);
  const splitX = Math.max(minX, Math.min(maxX, sectors.splitX));
  const splitY = Math.max(minY, Math.min(maxY, sectors.splitY));
  const m = Math.max(2, Math.round(Math.min(width, height) * 0.012));

  // Quando as hastes V e H existem (foto de página inteira), restringe os bolsões
  // à vizinhança da chave, evitando cabeçalhos, tabuadas laterais (ISS-004) e outra conta à esquerda (ISS-008).
  const vLine = sectors.vLine ?? null;
  const hLine = sectors.hLine ?? null;
  const vLen = vLine ? Math.max(36, vLine.len) : 0;
  const topBandY0 = vLine ? Math.max(minY, Math.round(vLine.y0 - vLen * 0.65)) : minY;
  const leftBandX0 =
    vLine && hLine
      ? Math.max(minX, Math.round(splitX - Math.max(vLen * 3.1, hLine.len * 2.0)))
      : minX;
  const rightBandX1 = hLine
    ? Math.min(maxX, Math.round(Math.max(hLine.x1 + vLen * 0.35, splitX + hLine.len * 1.15)))
    : maxX;
  const quotientY1 =
    vLine && hLine
      ? Math.min(maxY, Math.round(splitY + Math.max(vLen * 2.0, hLine.len * 1.15)))
      : maxY;

  const make = (x0: number, y0: number, x1: number, y1: number): SectorRect | null => {
    const rect: SectorRect = {
      x0: Math.max(0, Math.min(width, x0)),
      y0: Math.max(0, Math.min(height, y0)),
      x1: Math.max(0, Math.min(width, x1)),
      y1: Math.max(0, Math.min(height, y1))
    };
    return rect.x1 - rect.x0 >= 8 && rect.y1 - rect.y0 >= 8 ? rect : null;
  };

  return {
    dividend: make(leftBandX0, topBandY0, splitX - m, splitY - m),
    divisor: make(splitX + m, topBandY0, rightBandX1, splitY - m),
    quotient: make(splitX + m, splitY + m, rightBandX1, quotientY1),
    cascade: make(leftBandX0, splitY + 1, splitX - m, maxY + 1)
  };
}

export function collectInkComponents(
  mask: Uint8Array,
  width: number,
  rect: SectorRect
): InkComponent[] {
  const rw = rect.x1 - rect.x0;
  const rh = rect.y1 - rect.y0;
  const labels = new Int32Array(rw * rh).fill(-1);
  const stack = new Int32Array(rw * rh);
  const components: InkComponent[] = [];

  for (let ly = 0; ly < rh; ly++) {
    const y = rect.y0 + ly;
    for (let lx = 0; lx < rw; lx++) {
      const li = ly * rw + lx;
      if (labels[li] !== -1 || !mask[y * width + rect.x0 + lx]) continue;

      const id = components.length;
      let minX = lx;
      let maxX = lx;
      let minY = ly;
      let maxY = ly;
      let area = 0;
      const pixels: number[] = [];
      labels[li] = id;
      stack[0] = li;
      let sp = 1;

      while (sp > 0) {
        const cur = stack[--sp];
        const cy = (cur / rw) | 0;
        const cx = cur - cy * rw;
        pixels.push((rect.y0 + cy) * width + rect.x0 + cx);
        area++;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        for (let dy = -1; dy <= 1; dy++) {
          const ny = cy + dy;
          if (ny < 0 || ny >= rh) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx;
            if (nx < 0 || nx >= rw) continue;
            const ni = ny * rw + nx;
            if (labels[ni] !== -1) continue;
            if (!mask[(rect.y0 + ny) * width + rect.x0 + nx]) continue;
            labels[ni] = id;
            stack[sp++] = ni;
          }
        }
      }

      components.push({
        id,
        minX: rect.x0 + minX,
        minY: rect.y0 + minY,
        maxX: rect.x0 + maxX,
        maxY: rect.y0 + maxY,
        w: maxX - minX + 1,
        h: maxY - minY + 1,
        area,
        pixels
      });
    }
  }
  return components;
}

export function filterDigitComponents(
  components: InkComponent[],
  rect: SectorRect,
  options?: { sectorName?: 'dividend' | 'divisor' | 'quotient' | 'cascade'; imageWidth?: number }
): InkComponent[] {
  const rw = rect.x1 - rect.x0;
  const rh = rect.y1 - rect.y0;
  const minDim = Math.min(rw, rh);
  const minArea = Math.max(10, Math.min(60, Math.round(rw * rh * 0.0008)));
  const minH = Math.max(6, Math.min(18, Math.round(minDim * 0.06)));
  const imageWidth = options?.imageWidth ?? 0;

  const isEdgeSliver = (c: InkComponent) => {
    const nearLeft = c.minX <= rect.x0 + 1;
    const nearRight = c.maxX >= rect.x1 - 2;
    const nearTop = c.minY <= rect.y0 + 1;
    const nearBottom = c.maxY >= rect.y1 - 2;
    const thinV = c.w <= Math.max(3, Math.round(minDim * 0.06));
    const thinH = c.h <= Math.max(3, Math.round(rw * 0.02));
    // Modo "Folha inteira": descarta sombras/bordas finas coladas nos 2.5% externos esquerdos da folha (ISS-008)
    const outerLeftPageBorder =
      imageWidth >= 400 &&
      rect.x0 <= 4 &&
      c.minX <= Math.round(imageWidth * 0.025) &&
      c.w <= Math.round(imageWidth * 0.032);
    // Linha divisória vertical longa à esquerda do setor (ex.: separador de colunas no caderno — 05.jpg)
    const verticalDividerLine =
      (options?.sectorName === 'dividend' || options?.sectorName === 'cascade') &&
      c.minX <= rect.x0 + Math.round(rw * 0.25) &&
      c.h >= Math.round(rh * 0.8) &&
      c.w <= Math.max(8, Math.round(c.h * 0.12));
    return (
      ((nearLeft || nearRight) && thinV) ||
      ((nearTop || nearBottom) && thinH) ||
      outerLeftPageBorder ||
      verticalDividerLine
    );
  };

  const base = components.filter(
    (c) =>
      c.area >= minArea &&
      c.h >= minH &&
      c.w <= rw * 0.92 &&
      c.w <= c.h * 1.45 &&
      !isEdgeSliver(c)
  );

  if (base.length <= 1) return base;
  const heights = base.map((c) => c.h).sort((a, b) => a - b);
  const upperMedianH = heights[Math.floor(heights.length * 0.6)];
  // Descarta pontos/pingos isolados (< 28% da altura típica) ou sinais '-' horizontais curtos
  let kept = base.filter((c) => c.h >= Math.max(minH, upperMedianH * 0.28) || c.area >= upperMedianH * 2);

  // No dividendo, descarta arcos de agrupamento rasos desenhados acima da linha principal dos dígitos (ISS-004)
  if (options?.sectorName === 'dividend' && kept.length >= 2) {
    const tallDigits = kept.filter((c) => c.h >= upperMedianH * 0.65);
    if (tallDigits.length >= 1) {
      const mainMinY = Math.min(...tallDigits.map((c) => c.minY));
      kept = kept.filter(
        (c) =>
          !(
            c.maxY <= mainMinY + upperMedianH * 0.25 &&
            c.w > c.h * 1.05 &&
            c.h < upperMedianH * 0.58
          )
      );
    }
  }

  return kept;
}

/**
 * Agrupa partes quebradas de um MESMO dígito sem fundir dois dígitos completos
 * vizinhos (ex.: 9 e 6 em 96 na folha 3).
 */
export function groupDigitComponents(components: InkComponent[]): DigitGroup[] {
  const sorted = components.slice().sort((a, b) => a.minX - b.minX);
  const groups: DigitGroup[] = [];

  for (const c of sorted) {
    let target: DigitGroup | null = null;
    for (const grp of groups) {
      const grpW = grp.maxX - grp.minX + 1;
      const grpH = grp.maxY - grp.minY + 1;
      const gapX = Math.max(c.minX - grp.maxX, grp.minX - c.maxX);
      const xOverlap = Math.min(grp.maxX, c.maxX) - Math.max(grp.minX, c.minX) + 1;
      const overlapY = Math.min(grp.maxY, c.maxY) - Math.max(grp.minY, c.minY) + 1;
      const maxH = Math.max(grpH, c.h);
      const minH = Math.min(grpH, c.h);
      const unionW = Math.max(grp.maxX, c.maxX) - Math.min(grp.minX, c.minX) + 1;
      const unionH = Math.max(grp.maxY, c.maxY) - Math.min(grp.minY, c.minY) + 1;
      const maxGap = Math.max(2, Math.round(minH * 0.12));

      const bothFullHeight =
        minH >= maxH * 0.58 &&
        Math.min(grpW, c.w) >= Math.max(grpW, c.w) * 0.35 &&
        xOverlap <= Math.min(grpW, c.w) * 0.25;

      if (bothFullHeight) {
        // Dois dígitos completos lado a lado (ex.: "9" e "6"): nunca fundir.
        continue;
      }

      if (
        (xOverlap > Math.min(grpW, c.w) * 0.25 && overlapY >= -Math.round(maxH * 0.15) && unionW <= unionH * 1.15) ||
        (gapX <= maxGap && overlapY >= minH * 0.4 && unionW <= unionH * 1.15)
      ) {
        target = grp;
        break;
      }
    }

    if (!target) {
      groups.push({
        components: [c],
        minX: c.minX,
        minY: c.minY,
        maxX: c.maxX,
        maxY: c.maxY
      });
    } else {
      target.components.push(c);
      target.minX = Math.min(target.minX, c.minX);
      target.minY = Math.min(target.minY, c.minY);
      target.maxX = Math.max(target.maxX, c.maxX);
      target.maxY = Math.max(target.maxY, c.maxY);
    }
  }

  return groups;
}

function recenterDigitByMass(out: Float32Array): Float32Array {
  let mass = 0;
  let mx = 0;
  let my = 0;
  for (let y = 0; y < 28; y++) {
    for (let x = 0; x < 28; x++) {
      const v = out[y * 28 + x];
      if (!v) continue;
      mass += v;
      mx += x * v;
      my += y * v;
    }
  }
  if (mass <= 0) return out;
  const dx = Math.round(13.5 - mx / mass);
  const dy = Math.round(13.5 - my / mass);
  if (!dx && !dy) return out;
  const shifted = new Float32Array(784);
  for (let y = 0; y < 28; y++) {
    const ny = y + dy;
    if (ny < 0 || ny >= 28) continue;
    for (let x = 0; x < 28; x++) {
      const nx = x + dx;
      if (nx < 0 || nx >= 28) continue;
      shifted[ny * 28 + nx] = out[y * 28 + x];
    }
  }
  return shifted;
}

/**
 * Normaliza um grupo de componentes para 28×28 (padrão MNIST 20×20 centrado por massa),
 * preservando e reforçando traços finos antes da redução.
 */
export function renderDigit28(
  mask: Uint8Array,
  width: number,
  group: DigitGroup
): Float32Array {
  const OCR_INNER_SIZE = 20;
  const bw = group.maxX - group.minX + 1;
  const bh = group.maxY - group.minY + 1;
  let local = new Uint8Array(bw * bh);
  let rawInk = 0;
  for (const comp of group.components) {
    for (const abs of comp.pixels) {
      const y = (abs / width) | 0;
      const x = abs - y * width;
      local[(y - group.minY) * bw + (x - group.minX)] = 1;
      rawInk++;
    }
  }

  // Preservação de traços finos em imagens grandes ou dígitos estreitos ('1') antes da redução para 20x20
  const maxSide = Math.max(bw, bh);
  const fillRatio = rawInk / Math.max(1, bw * bh);
  if ((maxSide > 48 && fillRatio < 0.18) || (bw / bh < 0.42 && maxSide >= 28 && fillRatio < 0.25)) {
    const passes = maxSide >= 70 && fillRatio < 0.14 ? 2 : 1;
    for (let p = 0; p < passes; p++) {
      const next = new Uint8Array(local);
      for (let y = 1; y < bh - 1; y++) {
        for (let x = 1; x < bw - 1; x++) {
          const i = y * bw + x;
          if (local[i] || local[i - 1] || local[i + 1] || local[i - bw] || local[i + bw]) {
            next[i] = 1;
          }
        }
      }
      local = next;
    }
  }

  const scale = OCR_INNER_SIZE / Math.max(bw, bh);
  const aspect = bw / bh;
  const xStretch = aspect >= 0.4 && aspect < 0.58 ? 1.12 : 1.0;
  const nw = Math.max(1, Math.min(OCR_INNER_SIZE, Math.round(bw * scale * xStretch)));
  const nh = Math.max(1, Math.min(OCR_INNER_SIZE, Math.round(bh * scale)));
  const out = new Float32Array(784);
  const ox = (28 - nw) >> 1;
  const oy = (28 - nh) >> 1;

  let peak = 0;
  for (let ty = 0; ty < nh; ty++) {
    const sy0 = Math.floor((ty * bh) / nh);
    const sy1 = Math.max(sy0 + 1, Math.floor(((ty + 1) * bh) / nh));
    for (let tx = 0; tx < nw; tx++) {
      const sx0 = Math.floor((tx * bw) / nw);
      const sx1 = Math.max(sx0 + 1, Math.floor(((tx + 1) * bw) / nw));
      let sum = 0;
      let n = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        const row = sy * bw;
        for (let sx = sx0; sx < sx1; sx++) {
          sum += local[row + sx];
          n++;
        }
      }
      const val = n ? sum / n : 0;
      out[(oy + ty) * 28 + (ox + tx)] = val;
      if (val > peak) peak = val;
    }
  }

  // Normaliza intensidade se traço fino tiver ficado esmaecido após redução
  if (peak > 0.05 && peak < 0.85) {
    const gain = Math.min(2.2, 0.95 / peak);
    for (let i = 0; i < 784; i++) {
      out[i] = Math.min(1, out[i] * gain);
    }
  }

  const nbWeight = aspect < 0.35 ? 0.35 : 0.5;
  const reinforced = out.slice();
  for (let y = 1; y < 27; y++) {
    for (let x = 1; x < 27; x++) {
      const i = y * 28 + x;
      const neighbor = Math.max(out[i - 1], out[i + 1], out[i - 28], out[i + 28]);
      reinforced[i] = Math.max(out[i], neighbor * nbWeight);
    }
  }

  // Suavizacao leve 3x3 com renormalizacao de pico (alinha tracos finos/grossos ao MNIST)
  const smoothed = new Float32Array(784);
  let smPeak = 0;
  for (let y = 1; y < 27; y++) {
    for (let x = 1; x < 27; x++) {
      const i = y * 28 + x;
      const val =
        (reinforced[i - 29] +
          reinforced[i - 28] +
          reinforced[i - 27] +
          reinforced[i - 1] +
          reinforced[i] * 2 +
          reinforced[i + 1] +
          reinforced[i + 27] +
          reinforced[i + 28] +
          reinforced[i + 29]) /
        10;
      smoothed[i] = val;
      if (val > smPeak) smPeak = val;
    }
  }
  if (smPeak > 0.1) {
    const k = 1.0 / smPeak;
    for (let i = 0; i < 784; i++) {
      smoothed[i] = Math.min(1, smoothed[i] * k);
    }
  }
  return recenterDigitByMass(smoothed);
}

export function extractSectorDigits(
  mask: Uint8Array,
  width: number,
  height: number,
  sectors: Pick<SectorCalibration, 'bbox' | 'splitX' | 'splitY'> &
    Partial<Pick<SectorCalibration, 'hLine' | 'vLine'>>
): ExtractedSectors {
  const rects = ocrSectorRects(sectors, width, height);
  const names = ['dividend', 'divisor', 'quotient', 'cascade'] as const;
  const result = {} as ExtractedSectors;

  for (const name of names) {
    const rect = rects[name];
    if (!rect) {
      result[name] = { rect: null, digits: [] };
      continue;
    }
    const components = filterDigitComponents(collectInkComponents(mask, width, rect), rect, {
      sectorName: name,
      imageWidth: width
    });
    const groups = groupDigitComponents(components).sort((a, b) => a.minX - b.minX);
    result[name] = {
      rect,
      digits: groups.map((g) => ({
        bbox: { x: g.minX, y: g.minY, w: g.maxX - g.minX + 1, h: g.maxY - g.minY + 1 },
        crop: renderDigit28(mask, width, g)
      }))
    };
  }
  return result;
}

export function assembleOcrReading(
  extracted: ExtractedSectors,
  flat: Array<{ name: keyof ExtractedSectors; bbox: BoundingBox }>,
  predictions: Array<{ digit: number; confidence: number }>,
  modelVersion = OCR_MODEL_VERSION,
  preprocessingVersion = OPENCV_PREPROCESSING_VERSION
): OcrReading {
  const reading: OcrReading = {
    available: true,
    model: 'mnist-digits.onnx',
    modelVersion,
    preprocessingVersion,
    sectors: {
      dividend: { rect: extracted.dividend.rect, candidateCount: extracted.dividend.digits.length, digits: [], text: '', confidence: 0 },
      divisor: { rect: extracted.divisor.rect, candidateCount: extracted.divisor.digits.length, digits: [], text: '', confidence: 0 },
      quotient: { rect: extracted.quotient.rect, candidateCount: extracted.quotient.digits.length, digits: [], text: '', confidence: 0 },
      cascade: { rect: extracted.cascade.rect, candidateCount: extracted.cascade.digits.length, digits: [], text: '', confidence: 0 }
    },
    cascadeRows: []
  };

  flat.forEach(({ name, bbox }, index) => {
    reading.sectors[name].digits.push({ ...predictions[index], bbox });
  });

  for (const name of ['dividend', 'divisor', 'quotient'] as const) {
    const sector = reading.sectors[name];
    if (sector.digits.length > 0) {
      sector.text = sector.digits.map((d) => String(d.digit)).join('');
      sector.confidence = Math.min(...sector.digits.map((d) => d.confidence));
    }
  }

  const rows: Array<{ center: number; height: number; digits: OcrDigitReading[] }> = [];
  for (const digit of reading.sectors.cascade.digits.slice().sort((a, b) => a.bbox.y - b.bbox.y)) {
    const center = digit.bbox.y + digit.bbox.h / 2;
    const row = rows.find(
      (item) => Math.abs(item.center - center) <= Math.min(item.height, digit.bbox.h) * 0.45
    );
    if (row) row.digits.push(digit);
    else rows.push({ center, height: digit.bbox.h, digits: [digit] });
  }

  reading.cascadeRows = rows
    .sort((a, b) => a.center - b.center)
    .map((row): CascadeRowReading => {
      const sortedDigits = row.digits.slice().sort((a, b) => a.bbox.x - b.bbox.x);
      return {
        text: sortedDigits.map((d) => d.digit).join(''),
        confidence: Math.min(...sortedDigits.map((d) => d.confidence)),
        digits: sortedDigits
      };
    });

  return reading;
}

const OCR_RETRY_CONFIDENCE = 0.78;

function scoreVisionPass(
  sectors: SectorCalibration,
  ocr: OcrReading,
  preprocessed?: OpenCvPreprocessResult
): number {
  const names = ['dividend', 'divisor', 'quotient'] as const;
  const geomBonus = sectors.chaveGeometryDetected ? 100 : 0;
  // Apenas setores com confiança razoável (>=0.62) recebem bônus cheio — evita que ruído
  // adaptativo de baixa confiança (~50%) supere uma passagem limpa.
  const crediblePresence = names.filter(
    (n) => ocr.sectors[n]?.text && ocr.sectors[n].confidence >= 0.62
  ).length * 26;
  const weakPresence = names.filter(
    (n) => ocr.sectors[n]?.text && ocr.sectors[n].confidence < 0.62
  ).length * 4;
  const confidentCount = names.filter(
    (n) => ocr.sectors[n]?.text && ocr.sectors[n].confidence >= OCR_RETRY_CONFIDENCE
  ).length * 24;
  const minConf = ocr.available
    ? Math.min(...names.map((n) => (ocr.sectors[n]?.text ? ocr.sectors[n].confidence : 0)))
    : 0;
  const avgConf = ocr.available
    ? names.reduce((sum, n) => sum + ocr.sectors[n].confidence, 0) / names.length
    : 0;
  const cascadeBonus = Math.min(12, ocr.cascadeRows.filter((r) => r.confidence >= 0.65).length * 3);
  const emptyCascadePenalty = ocr.cascadeRows.length === 0 ? 22 : 0;
  const implausibleSectorPenalty = (ocr.sectors.divisor?.text.length ?? 0) > 4 ? 18 : 0;
  const inkRatio =
    preprocessed && preprocessed.cleaned.length > 0
      ? preprocessed.binaryInk / preprocessed.cleaned.length
      : 0;
  const noisePenalty = inkRatio > 0.15 ? 70 : 0;
  return (
    geomBonus +
    crediblePresence +
    weakPresence +
    confidentCount +
    minConf * 28 +
    avgConf * 18 +
    cascadeBonus -
    emptyCascadePenalty -
    implausibleSectorPenalty -
    noisePenalty
  );
}

/**
 * Decide se vale executar uma segunda passagem adaptativa quando a primeira
 * não detectou a chave ou deixou qualquer setor principal vazio ou incerto.
 */
export function shouldRetryAdaptivePass(sectors: SectorCalibration, ocr: OcrReading): boolean {
  if (!sectors.chaveGeometryDetected) return true;
  if (!ocr.available) return false;
  const names = ['dividend', 'divisor', 'quotient'] as const;
  return names.some(
    (n) => !ocr.sectors[n].text || ocr.sectors[n].candidateCount === 0 || ocr.sectors[n].confidence < OCR_RETRY_CONFIDENCE
  );
}

/**
 * Escolhe entre duas passagens (padrão vs. adaptativa) priorizando presença da chave,
 * quantidade de setores legíveis com confiança crível e menor ruído.
 */
export function pickBetterVisionPass<G extends { sectors: SectorCalibration }>(
  primary: VisionPassCandidate<G, OcrReading>,
  secondary: VisionPassCandidate<G, OcrReading>
): VisionPassCandidate<G, OcrReading> {
  return scoreVisionPass(secondary.geometry.sectors, secondary.ocr, secondary.preprocessed) >
    scoreVisionPass(primary.geometry.sectors, primary.ocr, primary.preprocessed)
    ? secondary
    : primary;
}
