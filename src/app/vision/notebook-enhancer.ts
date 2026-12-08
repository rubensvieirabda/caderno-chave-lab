import type { NotebookEnhancementReport } from '../domain/models';
import type { OpenCvNamespace } from './opencv-runtime';

export interface PaperCaptureAnalysis {
  detectedKind: 'notebook_photo' | 'clean_digital';
  illuminationSpread: number;
  medianPaperLuma: number;
  paperChroma: number;
  pastelLineRatio: number;
}

export interface NotebookEnhancementOutput {
  rgba: Uint8ClampedArray;
  report: NotebookEnhancementReport;
}

export function isHighlightAnnotationPixel(r: number, g: number, b: number): boolean {
  // Suprime marcas pedagógicas de destaque coloridas (ex.: arco laranja ou vermelho vivo sobre o dividendo)
  // preservando integralmente tinta preta, grafite e caneta azul BIC.
  if (r >= 175 && b <= 95 && r - b >= 85) return true;
  if (r >= 185 && g <= 90 && b <= 90 && r - g >= 95) return true;
  return false;
}

function isPastelRuledLinePixel(r: number, g: number, b: number, luma: number): boolean {
  // Preserva integralmente tinta escura ou média (caneta azul BIC, preta ou grafite leve).
  // Somente pautas/margens muito claras e pastéis (luma >= 192) são atenuadas por cor.
  if (luma < 192) return false;
  // Pauta azul/ciano clara de caderno espiral/brochura
  if (r > 165 && g > 180 && b > 198 && b - r >= 12) return true;
  // Margem rosa/vermelha clara de caderno
  if (r > 205 && g > 170 && b > 170 && r - g >= 16 && r - b >= 14) return true;
  // Pauta verde-clara de bloco/milimetrado
  if (g > 192 && r > 168 && b > 168 && g - r >= 10 && g - b >= 10) return true;
  return false;
}

/**
 * Analisa o quadro capturado para distinguir fotos reais de caderno/bloco de anotações
 * (sombra, gradiente de luz, papel amarelado/cinza, pautas coloridas) de entradas digitais limpas.
 */
export function analyzePaperCapture(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): PaperCaptureAnalysis {
  const totalPixels = Math.max(1, width * height);
  const grid = 4;
  const tileW = Math.max(1, Math.floor(width / grid));
  const tileH = Math.max(1, Math.floor(height / grid));
  const tileBgs: number[] = [];

  let brightChromaSum = 0;
  let brightCount = 0;
  let pastelCount = 0;
  let sampledTotal = 0;

  const stride = totalPixels > 250_000 ? 2 : 1;

  for (let gy = 0; gy < grid; gy++) {
    const y0 = gy * tileH;
    const y1 = gy === grid - 1 ? height : (gy + 1) * tileH;
    for (let gx = 0; gx < grid; gx++) {
      const x0 = gx * tileW;
      const x1 = gx === grid - 1 ? width : (gx + 1) * tileW;
      const hist = new Int32Array(256);
      let count = 0;
      for (let y = y0; y < y1; y += stride) {
        const rowOff = y * width;
        for (let x = x0; x < x1; x += stride) {
          const p = (rowOff + x) * 4;
          const r = rgba[p];
          const g = rgba[p + 1];
          const b = rgba[p + 2];
          const luma = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
          hist[luma]++;
          count++;
          sampledTotal++;

          if (luma > 130) {
            const chroma = Math.max(r, g, b) - Math.min(r, g, b);
            brightChromaSum += chroma;
            brightCount++;
          }
          if (isPastelRuledLinePixel(r, g, b, luma)) {
            pastelCount++;
          }
        }
      }
      if (count > 0) {
        const target = count * 0.85;
        let acc = 0;
        let p85 = 255;
        for (let i = 0; i < 256; i++) {
          acc += hist[i];
          if (acc >= target) {
            p85 = i;
            break;
          }
        }
        tileBgs.push(p85);
      }
    }
  }

  tileBgs.sort((a, b) => a - b);
  const minBg = tileBgs[0] ?? 255;
  const maxBg = tileBgs[tileBgs.length - 1] ?? 255;
  const medianPaperLuma = tileBgs[Math.floor(tileBgs.length / 2)] ?? 255;
  const illuminationSpread = maxBg - minBg;
  const paperChroma = brightCount > 0 ? Math.round((brightChromaSum / brightCount) * 10) / 10 : 0;
  const pastelLineRatio = pastelCount / Math.max(1, sampledTotal);

  const isNotebook =
    illuminationSpread >= 15 ||
    medianPaperLuma < 236 ||
    paperChroma >= 8 ||
    pastelLineRatio >= 0.004;

  return {
    detectedKind: isNotebook ? 'notebook_photo' : 'clean_digital',
    illuminationSpread,
    medianPaperLuma,
    paperChroma,
    pastelLineRatio
  };
}

/**
 * Camada OpenCV de pré-tratamento para fotos de caderno/bloco de anotações:
 * 1) Atenua pautas coloridas pastel (azul/ciano/rosa/verde) preservando tinta escura;
 * 2) Equilibra iluminação por campo plano divisivo (`255 * gray / bg`), removendo sombras;
 * 3) Filtra granulação de câmera (`medianBlur 3x3`) e realça nitidez dos dígitos (`unsharp`)
 *    com limpeza suave do fundo do papel.
 */
export function enhanceNotebookPhotoWithOpenCv(
  cv: OpenCvNamespace,
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): NotebookEnhancementOutput {
  const analysis = analyzePaperCapture(rgba, width, height);
  if (analysis.detectedKind === 'clean_digital') {
    return {
      rgba,
      report: {
        applied: false,
        detectedKind: 'clean_digital',
        illuminationSpread: analysis.illuminationSpread,
        medianPaperLuma: analysis.medianPaperLuma,
        paperChroma: analysis.paperChroma,
        pastelLinePixelsSuppressed: 0,
        stepsApplied: []
      }
    };
  }

  const total = width * height;
  const gray = new Uint8Array(total);
  let pastelSuppressed = 0;

  // Passo 1: Luminância com supressão de pautas coloridas pastel (preservando tinta escura)
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    const luma = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    if (isHighlightAnnotationPixel(r, g, b)) {
      gray[i] = 255;
      pastelSuppressed++;
    } else if (isPastelRuledLinePixel(r, g, b, luma)) {
      // Usa o canal mais claro + pequeno ganho para aproximar a pauta pastel da cor do papel
      gray[i] = Math.min(255, Math.max(r, g, b) + 12);
      pastelSuppressed++;
    } else {
      gray[i] = luma;
    }
  }

  const mats: Array<{ delete?: () => void }> = [];
  const stepsApplied: string[] = [];
  if (pastelSuppressed > 0) {
    stepsApplied.push('atenuação de pautas coloridas');
  }

  try {
    const grayMat = cv['matFromArray'](height, width, cv['CV_8UC1'], gray);
    mats.push(grayMat);

    // Passo 2: Estimativa de fundo do papel via MORPH_CLOSE (elimina a tinta do campo de fundo
    // sem criar halos ao redor dos dígitos) + suavização gaussiana para equilíbrio divisivo.
    const minSide = Math.min(width, height);
    let morphK = Math.max(17, Math.min(31, Math.round(minSide * 0.055)));
    if (morphK % 2 === 0) morphK += 1;
    const closeKernel = cv['getStructuringElement'](cv['MORPH_RECT'], new cv['Size'](morphK, morphK));
    mats.push(closeKernel);
    const closedMat = new cv['Mat']();
    mats.push(closedMat);
    cv['morphologyEx'](grayMat, closedMat, cv['MORPH_CLOSE'], closeKernel);

    let blurK = Math.max(31, Math.min(71, Math.round(minSide * 0.1)));
    if (blurK % 2 === 0) blurK += 1;
    const bgMat = new cv['Mat']();
    mats.push(bgMat);
    cv['GaussianBlur'](closedMat, bgMat, new cv['Size'](blurK, blurK), 0, 0, cv['BORDER_REPLICATE']);

    const bgData = bgMat['data'] as Uint8Array;
    const flatField = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      const bg = bgData[i];
      // Evita amplificar ruído em bordas de mesa completamente pretas (< 48)
      const denom = bg < 48 ? 48 : bg;
      const gain = Math.min(2.6, 250 / denom);
      const val = Math.round(gray[i] * gain);
      flatField[i] = val > 255 ? 255 : val;
    }
    stepsApplied.push('equilíbrio de iluminação');

    // Passo 3: Realce suave de traços com preservação de grafite fino e supressão de verso (bleed-through)
    const flatMat = cv['matFromArray'](height, width, cv['CV_8UC1'], flatField);
    mats.push(flatMat);

    const softMat = new cv['Mat']();
    mats.push(softMat);
    cv['GaussianBlur'](flatMat, softMat, new cv['Size'](3, 3), 0, 0, cv['BORDER_REPLICATE']);

    const workData = flatMat['data'] as Uint8Array;
    const softData = softMat['data'] as Uint8Array;
    const outRgba = new Uint8ClampedArray(total * 4);

    // Adapta o corte de limpeza de fundo (bleed-through) ao contraste real dos traços (ISS-007):
    // - Tinta escura / caneta (p01 <= 115): mantém corte 210 para eliminar verso da folha (001.jpeg).
    // - Lápis grafite muito claro (p01 > 115): eleva o piso suavemente até 242 preservando traços tênues (08.jpg).
    const workHist = new Int32Array(256);
    for (let i = 0; i < total; i++) workHist[workData[i]]++;
    const p01Target = Math.max(1, Math.floor(total * 0.01));
    let acc01 = 0;
    let p01 = 80;
    for (let v = 0; v < 256; v++) {
      acc01 += workHist[v];
      if (acc01 >= p01Target) {
        p01 = v;
        break;
      }
    }
    const whiteFloor = p01 <= 115 ? 210 : Math.min(242, Math.round(210 + (p01 - 115) * 0.65));
    const rampStart = whiteFloor - 26;
    const rampSpan = Math.max(1, whiteFloor - rampStart);

    for (let i = 0; i < total; i++) {
      let v = Math.round(workData[i] * 1.15 - softData[i] * 0.15);
      if (v < 0) v = 0;
      if (v > 255) v = 255;
      // Supressão suave de marca d'água / tinta vazada do verso da folha (bleed-through)
      if (v >= whiteFloor) {
        v = 255;
      } else if (v > rampStart) {
        v = Math.round(rampStart + ((v - rampStart) * (255 - rampStart)) / rampSpan);
      }
      const p = i * 4;
      outRgba[p] = v;
      outRgba[p + 1] = v;
      outRgba[p + 2] = v;
      outRgba[p + 3] = 255;
    }
    stepsApplied.push('realce de traços e limpeza de fundo');

    return {
      rgba: outRgba,
      report: {
        applied: true,
        detectedKind: 'notebook_photo',
        illuminationSpread: analysis.illuminationSpread,
        medianPaperLuma: analysis.medianPaperLuma,
        paperChroma: analysis.paperChroma,
        pastelLinePixelsSuppressed: pastelSuppressed,
        stepsApplied
      }
    };
  } finally {
    for (let i = mats.length - 1; i >= 0; i--) {
      try {
        mats[i].delete?.();
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Versão rápida em JavaScript puro (via imagem integral O(W×H)) para prévia visual
 * "Foto Tratada (Caderno)" na Lente e pré-limpeza do Tesseract.js sem exigir OpenCV na thread UI.
 */
export function enhanceNotebookRgbaFast(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): NotebookEnhancementOutput {
  const analysis = analyzePaperCapture(rgba, width, height);
  if (analysis.detectedKind === 'clean_digital') {
    return {
      rgba,
      report: {
        applied: false,
        detectedKind: 'clean_digital',
        illuminationSpread: analysis.illuminationSpread,
        medianPaperLuma: analysis.medianPaperLuma,
        paperChroma: analysis.paperChroma,
        pastelLinePixelsSuppressed: 0,
        stepsApplied: []
      }
    };
  }

  const total = width * height;
  const gray = new Uint8Array(total);
  let pastelSuppressed = 0;

  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    const luma = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    if (isHighlightAnnotationPixel(r, g, b)) {
      gray[i] = 255;
      pastelSuppressed++;
    } else if (isPastelRuledLinePixel(r, g, b, luma)) {
      gray[i] = Math.min(255, Math.max(r, g, b) + 12);
      pastelSuppressed++;
    } else {
      gray[i] = luma;
    }
  }

  // Imagem integral 2D para estimativa rápida do campo de iluminação local
  const iw = width + 1;
  const integral = new Float64Array(iw * (height + 1));
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    const srcOff = y * width;
    const curOff = (y + 1) * iw;
    const prevOff = y * iw;
    for (let x = 0; x < width; x++) {
      rowSum += gray[srcOff + x];
      integral[curOff + x + 1] = integral[prevOff + x + 1] + rowSum;
    }
  }

  const radius = Math.max(18, Math.round(Math.min(width, height) * 0.07));
  const outRgba = new Uint8ClampedArray(total * 4);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height, y + radius + 1);
    const offY0 = y0 * iw;
    const offY1 = y1 * iw;
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width, x + radius + 1);
      const area = Math.max(1, (x1 - x0) * (y1 - y0));
      const bg = (integral[offY1 + x1] - integral[offY0 + x1] - integral[offY1 + x0] + integral[offY0 + x0]) / area;
      const denom = bg < 48 ? 48 : bg;
      const gain = Math.min(2.8, 255 / denom);
      let v = Math.round(gray[rowOff + x] * gain);
      if (v > 255) v = 255;
      if (v >= 232) {
        v = 255;
      } else if (v > 210) {
        v = Math.round(210 + ((v - 210) * 45) / 22);
      }
      const p = (rowOff + x) * 4;
      outRgba[p] = v;
      outRgba[p + 1] = v;
      outRgba[p + 2] = v;
      outRgba[p + 3] = 255;
    }
  }

  return {
    rgba: outRgba,
    report: {
      applied: true,
      detectedKind: 'notebook_photo',
      illuminationSpread: analysis.illuminationSpread,
      medianPaperLuma: analysis.medianPaperLuma,
      paperChroma: analysis.paperChroma,
      pastelLinePixelsSuppressed: pastelSuppressed,
      stepsApplied: [
        ...(pastelSuppressed > 0 ? ['atenuação de pautas coloridas'] : []),
        'equilíbrio de iluminação',
        'limpeza de fundo'
      ]
    }
  };
}
