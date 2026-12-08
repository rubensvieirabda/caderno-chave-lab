export interface InkBlock {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
}

/**
 * Detecção automática de blocos de tinta na folha:
 * 1) Isola a região de papel comparando cada célula de borda com o perfil de cor/brilho
 *    do papel central (removendo mesa, tecido estampado, parede escura, dedos e dobra de bloco — ISS-001);
 * 2) Usa gradiente horizontal (bordas verticais de dígitos) para distinguir tinta manuscrita
 *    de pautas pretas grossas contínuas e dobras horizontais de folha (ISS-003);
 * 3) Funde iterativamente (até ponto fixo) o par lateral da chave (dividendo/cascata + divisor/quociente)
 *    e a continuação vertical da cascata até o resto final (ISS-002).
 */
export function detectInkBlocks(
  rgba: Uint8ClampedArray,
  w: number,
  h: number
): InkBlock[] {
  const cellSize = 16;
  const cols = Math.ceil(w / cellSize);
  const rows = Math.ceil(h / cellSize);
  const totalCells = cols * rows;
  const grid = new Uint8Array(totalCells);
  const lumGrid = new Float32Array(totalCells);
  const rGrid = new Float32Array(totalCells);
  const gGrid = new Float32Array(totalCells);
  const bGrid = new Float32Array(totalCells);
  const chromaGrid = new Float32Array(totalCells);
  const darkFracGrid = new Float32Array(totalCells);
  const hGradGrid = new Float32Array(totalCells);

  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      let sumLum = 0;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumChroma = 0;
      let darkCount = 0;
      let strongHGrad = 0;
      let n = 0;
      const y0 = gy * cellSize;
      const x0 = gx * cellSize;
      const y1 = Math.min(h, y0 + cellSize);
      const x1 = Math.min(w, x0 + cellSize);
      for (let y = y0; y < y1; y += 2) {
        const rowOff = y * w;
        for (let x = x0; x < x1; x += 2) {
          const p = (rowOff + x) * 4;
          const r = rgba[p];
          const g = rgba[p + 1];
          const b = rgba[p + 2];
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          const chroma = Math.max(r, g, b) - Math.min(r, g, b);
          sumLum += lum;
          sumR += r;
          sumG += g;
          sumB += b;
          sumChroma += chroma;
          if (lum < 85) darkCount++;

          // Gradiente horizontal |lum(x+2) - lum(x-2)|: alto em dígitos e haste V, quase zero em pautas horizontais
          if (x >= 2 && x + 2 < w) {
            const pL = (rowOff + x - 2) * 4;
            const pR = (rowOff + x + 2) * 4;
            const lumL = 0.299 * rgba[pL] + 0.587 * rgba[pL + 1] + 0.114 * rgba[pL + 2];
            const lumR = 0.299 * rgba[pR] + 0.587 * rgba[pR + 1] + 0.114 * rgba[pR + 2];
            if (Math.abs(lumR - lumL) >= 18) strongHGrad++;
          }
          n++;
        }
      }
      const idx = gy * cols + gx;
      lumGrid[idx] = n ? sumLum / n : 255;
      rGrid[idx] = n ? sumR / n : 255;
      gGrid[idx] = n ? sumG / n : 255;
      bGrid[idx] = n ? sumB / n : 255;
      chromaGrid[idx] = n ? sumChroma / n : 0;
      darkFracGrid[idx] = n ? darkCount / n : 0;
      hGradGrid[idx] = n ? strongHGrad / n : 0;
    }
  }

  // Perfil de referência do papel na região central da foto (brilho e matiz relativo)
  const centerLums: number[] = [];
  const centerChromas: number[] = [];
  const centerR: number[] = [];
  const centerG: number[] = [];
  const centerB: number[] = [];
  const cGx0 = Math.floor(cols * 0.2);
  const cGx1 = Math.max(cGx0 + 1, Math.ceil(cols * 0.8));
  const cGy0 = Math.floor(rows * 0.2);
  const cGy1 = Math.max(cGy0 + 1, Math.ceil(rows * 0.8));
  for (let gy = cGy0; gy < cGy1; gy++) {
    for (let gx = cGx0; gx < cGx1; gx++) {
      const idx = gy * cols + gx;
      centerLums.push(lumGrid[idx]);
      centerChromas.push(chromaGrid[idx]);
      centerR.push(rGrid[idx] - lumGrid[idx]);
      centerG.push(gGrid[idx] - lumGrid[idx]);
      centerB.push(bGrid[idx] - lumGrid[idx]);
    }
  }
  centerLums.sort((a, b) => a - b);
  centerChromas.sort((a, b) => a - b);
  centerR.sort((a, b) => a - b);
  centerG.sort((a, b) => a - b);
  centerB.sort((a, b) => a - b);

  const paperRefLum = centerLums[Math.floor(centerLums.length * 0.75)] ?? 220;
  const paperRefChroma = centerChromas[Math.floor(centerChromas.length * 0.5)] ?? 0;
  const paperRefDr = centerR[Math.floor(centerR.length * 0.5)] ?? 0;
  const paperRefDg = centerG[Math.floor(centerG.length * 0.5)] ?? 0;
  const paperRefDb = centerB[Math.floor(centerB.length * 0.5)] ?? 0;

  // Flood-fill a partir das 4 bordas externas para mascarar apenas regiões claramente fora do papel
  // (tecido estampado, borracha colorida, mesa de madeira, parede escura, dedos, parede clara sobre bloco escuro)
  const nonPaper = new Uint8Array(totalCells);
  const isExternalBgCell = (idx: number): boolean => {
    const lum = lumGrid[idx];
    const chroma = chromaGrid[idx];
    const darkFrac = darkFracGrid[idx];
    const dr = rGrid[idx] - lum;
    const dg = gGrid[idx] - lum;
    const db = bGrid[idx] - lum;
    const hueShift =
      Math.abs(dr - paperRefDr) + Math.abs(dg - paperRefDg) + Math.abs(db - paperRefDb);
    if (chroma > paperRefChroma + 18 && chroma > 24) return true;
    if (hueShift > 32 && chroma > 18) return true;
    if (lum < Math.min(80, paperRefLum - 42) && darkFrac > 0.5) return true;
    if (paperRefLum < 140 && lum > paperRefLum + 48) return true;
    return false;
  };

  const bgQueue: number[] = [];
  const trySeedBg = (gx: number, gy: number) => {
    const idx = gy * cols + gx;
    if (!nonPaper[idx] && isExternalBgCell(idx)) {
      nonPaper[idx] = 1;
      bgQueue.push(idx);
    }
  };
  for (let gx = 0; gx < cols; gx++) {
    trySeedBg(gx, 0);
    trySeedBg(gx, rows - 1);
  }
  for (let gy = 0; gy < rows; gy++) {
    trySeedBg(0, gy);
    trySeedBg(cols - 1, gy);
  }
  let bgCount = bgQueue.length;
  while (bgQueue.length > 0) {
    const cur = bgQueue.shift()!;
    const cy = (cur / cols) | 0;
    const cx = cur - cy * cols;
    const neighbors: Array<[number, number]> = [
      [cx + 1, cy],
      [cx - 1, cy],
      [cx, cy + 1],
      [cx, cy - 1]
    ];
    for (const [nx, ny] of neighbors) {
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
      const nIdx = ny * cols + nx;
      if (!nonPaper[nIdx] && isExternalBgCell(nIdx)) {
        nonPaper[nIdx] = 1;
        bgCount++;
        bgQueue.push(nIdx);
      }
    }
  }

  // Proteção anti-colapso: nunca mascara o papel inteiro
  if (bgCount > totalCells * 0.72) {
    nonPaper.fill(0);
  }

  // Dilata 1 célula a máscara de fundo externo para eliminar a linha de borda papel/mesa
  const nonPaperPad = new Uint8Array(nonPaper);
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      if (!nonPaper[gy * cols + gx]) continue;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const ny = gy + dy;
          const nx = gx + dx;
          if (nx >= 0 && ny >= 0 && nx < cols && ny < rows) {
            nonPaperPad[ny * cols + nx] = 1;
          }
        }
      }
    }
  }

  const minX = Math.floor(w * 0.03);
  const maxX = Math.floor(w * 0.97);
  const minY = Math.floor(h * 0.04);
  const maxY = Math.floor(h * 0.96);

  // Detecta se a folha tem pautas escuras fortes (muitas células com escurecimento local mas baixo gradiente horizontal)
  let ruledLikeCells = 0;
  let paperCells = 0;
  const win = 2;
  const hWin = 4;
  const deltaGrid = new Float32Array(totalCells);
  const horizDeltaGrid = new Float32Array(totalCells);
  const localMeanGrid = new Float32Array(totalCells);

  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const idx = gy * cols + gx;
      if (nonPaperPad[idx]) continue;
      const y0 = gy * cellSize;
      const x0 = gx * cellSize;
      if (x0 < minX || x0 > maxX || y0 < minY || y0 > maxY) continue;
      paperCells++;

      let local = 0;
      let ln = 0;
      for (let dy = -win; dy <= win; dy++) {
        for (let dx = -win; dx <= win; dx++) {
          const ny = gy + dy;
          const nx = gx + dx;
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const nIdx = ny * cols + nx;
          if (nonPaperPad[nIdx]) continue;
          local += lumGrid[nIdx];
          ln++;
        }
      }

      let hSum = 0;
      let hn = 0;
      for (let dx = -hWin; dx <= hWin; dx++) {
        const nx = gx + dx;
        if (nx < 0 || nx >= cols) continue;
        const nIdx = gy * cols + nx;
        if (nonPaperPad[nIdx]) continue;
        hSum += lumGrid[nIdx];
        hn++;
      }

      const localMean = ln ? local / ln : 255;
      const horizMean = hn ? hSum / hn : localMean;
      const lum = lumGrid[idx];
      const delta = localMean - lum;
      const horizDelta = horizMean - lum;
      localMeanGrid[idx] = localMean;
      deltaGrid[idx] = delta;
      horizDeltaGrid[idx] = horizDelta;

      if (delta > 5 && hGradGrid[idx] < 0.06 && horizDelta < 5) {
        ruledLikeCells++;
      }
    }
  }

  const hasHeavyRuledLines = paperCells > 0 && ruledLikeCells / paperCells >= 0.08;

  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const idx = gy * cols + gx;
      if (nonPaperPad[idx]) continue;
      const y0 = gy * cellSize;
      const x0 = gx * cellSize;
      if (x0 < minX || x0 > maxX || y0 < minY || y0 > maxY) continue;

      const lum = lumGrid[idx];
      const localMean = localMeanGrid[idx];
      const delta = deltaGrid[idx];
      const horizDelta = horizDeltaGrid[idx];
      const hGrad = hGradGrid[idx];

      if (hasHeavyRuledLines) {
        // Em cadernos com pautas pretas grossas (ISS-003), pautas têm gradiente horizontal ~0
        // enquanto dígitos manuscritos e a haste vertical da chave têm bordas verticais nítidas (hGrad).
        if (hGrad >= 0.085 && (delta > 6 || horizDelta > 5 || lum < localMean - 5)) {
          grid[idx] = 1;
        }
      } else {
        // Modo padrão: preserva lápis muito claro (02, 06, 08) enquanto suprime dobras horizontais uniformes
        const isPureHorizFold = horizDelta < 3.0 && hGrad < 0.04 && delta < 24;
        const absDark = lum < Math.min(175, paperRefLum - 12);
        if (
          !isPureHorizFold &&
          ((delta > 7.5 && lum < localMean - 5.5) ||
            (absDark && delta > 3.5) ||
            (horizDelta > 7 && hGrad >= 0.04))
        ) {
          grid[idx] = 1;
        }
      }
    }
  }

  // Suprime faixas horizontais contínuas de dobra/margem (>= 78% da largura útil do papel)
  for (let gy = 0; gy < rows; gy++) {
    let paperCount = 0;
    let activeCount = 0;
    for (let gx = 0; gx < cols; gx++) {
      const idx = gy * cols + gx;
      if (nonPaperPad[idx]) continue;
      paperCount++;
      if (grid[idx]) activeCount++;
    }
    if (paperCount >= 10 && activeCount / paperCount >= 0.78) {
      for (let gx = 0; gx < cols; gx++) {
        grid[gy * cols + gx] = 0;
      }
    }
  }

  const dilated = new Uint8Array(totalCells);
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      if (grid[gy * cols + gx] === 1) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const ny = gy + dy;
            const nx = gx + dx;
            if (nx >= 0 && nx < cols && ny >= 0 && ny < rows && !nonPaperPad[ny * cols + nx]) {
              dilated[ny * cols + nx] = 1;
            }
          }
        }
      }
    }
  }

  const visited = new Uint8Array(totalCells);
  const rawBoxes: Array<{ x: number; y: number; w: number; h: number; areaCells: number }> = [];
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const idx = gy * cols + gx;
      if (dilated[idx] === 1 && visited[idx] === 0) {
        const queue: Array<[number, number]> = [[gx, gy]];
        visited[idx] = 1;
        let minGx = gx;
        let maxGx = gx;
        let minGy = gy;
        let maxGy = gy;
        let areaCells = 0;
        while (queue.length > 0) {
          const [cx, cy] = queue.shift()!;
          areaCells++;
          if (cx < minGx) minGx = cx;
          if (cx > maxGx) maxGx = cx;
          if (cy < minGy) minGy = cy;
          if (cy > maxGy) maxGy = cy;
          const dirs: Array<[number, number]> = [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1]
          ];
          for (const [dx, dy] of dirs) {
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx >= 0 && nx < cols && ny >= 0 && ny < rows) {
              const nIdx = ny * cols + nx;
              if (dilated[nIdx] === 1 && visited[nIdx] === 0) {
                visited[nIdx] = 1;
                queue.push([nx, ny]);
              }
            }
          }
        }
        if (areaCells >= 5) {
          const pad = 12;
          const bx = Math.max(0, minGx * cellSize - pad);
          const by = Math.max(0, minGy * cellSize - pad);
          const bw = Math.min(w - bx, (maxGx - minGx + 1) * cellSize + pad * 2);
          const bh = Math.min(h - by, (maxGy - minGy + 1) * cellSize + pad * 2);
          rawBoxes.push({ x: bx, y: by, w: bw, h: bh, areaCells });
        }
      }
    }
  }

  const touchesEdge = (b: { x: number; y: number; w: number; h: number }) =>
    b.x <= 2 || b.y <= 2 || b.x + b.w >= w - 2 || b.y + b.h >= h - 2;

  const filtered = rawBoxes.filter((b) => {
    const ar = b.w / Math.max(1, b.h);
    const area = b.w * b.h;
    if (area < 1000) return false;
    if (ar > 6.5 && b.h < h * 0.14) return false;
    if (ar < 0.08) return false;
    if (touchesEdge(b) && area < w * h * 0.03) return false;
    return true;
  });

  const tryMerge = (
    a: { x: number; y: number; w: number; h: number },
    b: { x: number; y: number; w: number; h: number }
  ) => {
    const ax1 = a.x + a.w;
    const ay1 = a.y + a.h;
    const bx1 = b.x + b.w;
    const by1 = b.y + b.h;
    const ix = Math.min(ax1, bx1) - Math.max(a.x, b.x);
    const iy = Math.min(ay1, by1) - Math.max(a.y, b.y);
    const areaA = a.w * a.h;
    const areaB = b.w * b.h;
    const smaller = Math.min(areaA, areaB);
    const larger = Math.max(areaA, areaB);

    // 1. Par lateral na mesma conta da chave: dividendo/cascata à esquerda + divisor/chave/quociente no topo direito
    if (iy > 0) {
      const hGap = Math.max(a.x - bx1, b.x - ax1);
      const leftBox = a.x <= b.x ? a : b;
      const rightBox = a.x <= b.x ? b : a;
      const alignedTopRatio = iy / Math.max(1, Math.min(leftBox.h, rightBox.h));
      const isLeftFullMarginBar = leftBox.w <= 36 && leftBox.h >= h * 0.75;
      const isLeftEdgeFragment = leftBox.x <= 2 && leftBox.w < w * 0.3 && !touchesEdge(rightBox);
      const edgeCompatible =
        !isLeftEdgeFragment &&
        (touchesEdge(a) === touchesEdge(b) || (leftBox.w >= w * 0.18 && !touchesEdge(rightBox)));
      const minSideRatio = hGap <= 0 ? 0.04 : 0.12;
      if (
        edgeCompatible &&
        !isLeftFullMarginBar &&
        ix <= Math.min(leftBox.w, rightBox.w) * 0.45 &&
        hGap <= Math.round(w * 0.09) &&
        alignedTopRatio >= 0.55 &&
        rightBox.y >= leftBox.y - Math.round(h * 0.04) &&
        rightBox.y <= leftBox.y + Math.round(leftBox.h * 0.25) &&
        smaller >= larger * minSideRatio
      ) {
        return true;
      }
    }

    // 2. Continuação vertical da cascata abaixo da coluna esquerda do dividendo (ISS-002)
    // Aceita tanto gap vertical quanto pequena sobreposição (decorrente do padding/dilatação)
    if (ix > 0) {
      const topBox = a.y <= b.y ? a : b;
      const botBox = a.y <= b.y ? b : a;
      const vGap = botBox.y - (topBox.y + topBox.h);
      const botCx = botBox.x + botBox.w / 2;
      const maxOverlap = Math.min(56, Math.round(topBox.h * 0.35));
      if (
        !touchesEdge(botBox) &&
        botBox.y > topBox.y + topBox.h * 0.45 &&
        vGap <= Math.round(h * 0.14) &&
        vGap >= -maxOverlap &&
        ix >= botBox.w * 0.52 &&
        botBox.w <= topBox.w * 0.85 &&
        botBox.h <= topBox.h * 1.35 &&
        botCx >= topBox.x &&
        botCx <= topBox.x + topBox.w * 0.72
      ) {
        return true;
      }
    }

    if (touchesEdge(a) !== touchesEdge(b)) return false;
    if (ix <= 0 || iy <= 0) return false;

    const inter = ix * iy;
    const sideBySide =
      ix <= Math.min(a.w, b.w) * 0.25 &&
      iy >= Math.min(a.h, b.h) * 0.75 &&
      smaller >= larger * 0.4;
    return (inter >= smaller * 0.15 && smaller >= larger * 0.08) || sideBySide;
  };

  // Merge iterativo até ponto fixo para garantir que a ordem dos blocos não impeça
  // fundir a cascata após o cabeçalho lateral (dividendo + chave) ser unificado.
  const merged = filtered.map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h }));
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < merged.length && !changed; i++) {
      for (let j = i + 1; j < merged.length; j++) {
        if (!tryMerge(merged[i], merged[j])) continue;
        const a = merged[i];
        const b = merged[j];
        const x0 = Math.min(a.x, b.x);
        const y0 = Math.min(a.y, b.y);
        const x1 = Math.max(a.x + a.w, b.x + b.w);
        const y1 = Math.max(a.y + a.h, b.y + b.h);
        merged[i] = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
        merged.splice(j, 1);
        changed = true;
        break;
      }
    }
  }

  const scored = merged
    .map((b) => {
      const area = b.w * b.h;
      const ar = b.w / Math.max(1, b.h);
      const cx = (b.x + b.w / 2) / w;
      const cy = (b.y + b.h / 2) / h;
      const centerScore = 1 - (Math.abs(cx - 0.5) * 0.6 + Math.abs(cy - 0.45) * 0.6);
      const sizeScore = Math.min(1, area / (w * h * 0.25));
      // Penaliza faixas muito achatadas (dobras de topo, cabeçalhos) e blocos colados nas bordas
      const shapePenalty = ar > 3.0 || ar < 0.28 ? 0.35 : 0;
      const edgePenalty = touchesEdge(b) && area < w * h * 0.45 ? 0.2 : 0;
      return {
        ...b,
        score: sizeScore * 0.65 + Math.max(0, centerScore) * 0.35 - shapePenalty - edgePenalty
      };
    })
    .sort((a, b) => b.score - a.score || b.w * b.h - a.w * a.h);

  const chosen =
    scored.length > 0
      ? scored
      : rawBoxes.sort((a, b) => b.w * b.h - a.w * a.h).slice(0, 3);
  return chosen.slice(0, 6).map((b, i) => ({
    x: b.x,
    y: b.y,
    w: b.w,
    h: b.h,
    label: `Bloco #${i + 1}`
  }));
}
