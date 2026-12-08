export interface InkBlock {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
}

/**
 * Detecção automática de blocos de tinta na folha usando grade adaptativa
 * local e fusão de componentes da mesma conta (incluindo resto inferior
 * separado por pequena lacuna vertical, como em fotos com sombra).
 */
export function detectInkBlocks(
  rgba: Uint8ClampedArray,
  w: number,
  h: number
): InkBlock[] {
  const cellSize = 16;
  const cols = Math.ceil(w / cellSize);
  const rows = Math.ceil(h / cellSize);
  const grid = new Uint8Array(cols * rows);
  const lumGrid = new Float32Array(cols * rows);

  const minX = Math.floor(w * 0.03);
  const maxX = Math.floor(w * 0.97);
  const minY = Math.floor(h * 0.04);
  const maxY = Math.floor(h * 0.96);

  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      let sum = 0;
      let n = 0;
      const y0 = gy * cellSize;
      const x0 = gx * cellSize;
      for (let y = y0; y < Math.min(h, y0 + cellSize); y += 2) {
        for (let x = x0; x < Math.min(w, x0 + cellSize); x += 2) {
          const p = (y * w + x) * 4;
          sum += 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
          n++;
        }
      }
      lumGrid[gy * cols + gx] = n ? sum / n : 255;
    }
  }

  const win = 2;
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const y0 = gy * cellSize;
      const x0 = gx * cellSize;
      if (x0 < minX || x0 > maxX || y0 < minY || y0 > maxY) continue;
      let local = 0;
      let ln = 0;
      for (let dy = -win; dy <= win; dy++) {
        for (let dx = -win; dx <= win; dx++) {
          const ny = gy + dy;
          const nx = gx + dx;
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          local += lumGrid[ny * cols + nx];
          ln++;
        }
      }
      const localMean = ln ? local / ln : 255;
      const lum = lumGrid[gy * cols + gx];
      const delta = localMean - lum;
      const absDark = lum < 175;
      if ((delta > 10 && lum < localMean - 8) || (absDark && delta > 4)) {
        grid[gy * cols + gx] = 1;
      }
    }
  }

  const dilated = new Uint8Array(cols * rows);
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      if (grid[gy * cols + gx] === 1) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const ny = gy + dy;
            const nx = gx + dx;
            if (nx >= 0 && nx < cols && ny >= 0 && ny < rows) {
              dilated[ny * cols + nx] = 1;
            }
          }
        }
      }
    }
  }

  const visited = new Uint8Array(cols * rows);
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
        if (areaCells >= 6) {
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
    if (area < 1200) return false;
    if (ar > 8 && b.h < h * 0.12) return false;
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

    // Par lateral na mesma conta da chave: dividendo/cascata à esquerda + divisor/chave/quociente no topo direito
    if (iy > 0) {
      const hGap = Math.max(a.x - bx1, b.x - ax1);
      const leftBox = a.x <= b.x ? a : b;
      const rightBox = a.x <= b.x ? b : a;
      const alignedTopRatio = iy / Math.max(1, Math.min(leftBox.h, rightBox.h));
      const isLeftFullMarginBar = leftBox.w <= 36 && leftBox.h >= h * 0.75;
      const edgeCompatible = touchesEdge(a) === touchesEdge(b) || (leftBox.w >= w * 0.18 && !touchesEdge(rightBox));
      if (
        edgeCompatible &&
        !isLeftFullMarginBar &&
        ix <= Math.min(leftBox.w, rightBox.w) * 0.25 &&
        hGap <= Math.round(w * 0.08) &&
        alignedTopRatio >= 0.55 &&
        rightBox.y >= leftBox.y - Math.round(h * 0.04) &&
        rightBox.y <= leftBox.y + Math.round(leftBox.h * 0.25) &&
        smaller >= larger * 0.14
      ) {
        return true;
      }
    }

    if (touchesEdge(a) !== touchesEdge(b)) return false;

    // Resto inferior alinhado verticalmente sob a mesma coluna da conta
    if (ix > 0 && iy <= 0) {
      const vGap = Math.max(a.y - by1, b.y - ay1);
      const smallBox = areaA <= areaB ? a : b;
      const bigBox = areaA <= areaB ? b : a;
      const smallCx = smallBox.x + smallBox.w / 2;
      if (
        !touchesEdge(smallBox) &&
        vGap <= Math.round(h * 0.05) &&
        ix >= smallBox.w * 0.6 &&
        smallBox.h <= bigBox.h * 0.3 &&
        smallBox.w <= bigBox.w * 0.45 &&
        smallCx >= bigBox.x + bigBox.w * 0.1 &&
        smallCx <= bigBox.x + bigBox.w * 0.65
      ) {
        return true;
      }
      return false;
    }

    if (ix <= 0 || iy <= 0) return false;
    const inter = ix * iy;
    const smallBox = areaA <= areaB ? a : b;
    const bigBox = areaA <= areaB ? b : a;
    const smallCx = smallBox.x + smallBox.w / 2;
    const bottomRemainderOverlap =
      !touchesEdge(smallBox) &&
      ix >= smallBox.w * 0.8 &&
      iy <= 20 &&
      smallBox.h <= bigBox.h * 0.3 &&
      smallBox.w <= bigBox.w * 0.45 &&
      smallBox.y >= bigBox.y + bigBox.h * 0.85 &&
      smallCx >= bigBox.x + bigBox.w * 0.08 &&
      smallCx <= bigBox.x + bigBox.w * 0.55;
    const sideBySide =
      ix <= Math.min(a.w, b.w) * 0.25 &&
      iy >= Math.min(a.h, b.h) * 0.75 &&
      smaller >= larger * 0.4;
    return (inter >= smaller * 0.15 && smaller >= larger * 0.08) || sideBySide || bottomRemainderOverlap;
  };

  const merged: Array<{ x: number; y: number; w: number; h: number }> = [];
  const pending = filtered.map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h }));
  while (pending.length > 0) {
    let current = pending.pop()!;
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = pending.length - 1; i >= 0; i--) {
        if (!tryMerge(current, pending[i])) continue;
        const other = pending.splice(i, 1)[0];
        const x0 = Math.min(current.x, other.x);
        const y0 = Math.min(current.y, other.y);
        const x1 = Math.max(current.x + current.w, other.x + other.w);
        const y1 = Math.max(current.y + current.h, other.y + other.h);
        current = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
        changed = true;
      }
    }
    merged.push(current);
  }

  const scored = merged
    .map((b) => {
      const area = b.w * b.h;
      const cx = (b.x + b.w / 2) / w;
      const cy = (b.y + b.h / 2) / h;
      const centerScore = 1 - (Math.abs(cx - 0.5) * 0.6 + Math.abs(cy - 0.45) * 0.6);
      const sizeScore = Math.min(1, area / (w * h * 0.25));
      return { ...b, score: sizeScore * 0.7 + Math.max(0, centerScore) * 0.3 };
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
