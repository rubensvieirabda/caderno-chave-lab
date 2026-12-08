import type { ExpectedChaveTree } from '../../domain/models';

const DIGIT_STROKES: Record<string, Array<Array<[number, number]>>> = {
  '0': [[[0.5, 0.08], [0.82, 0.22], [0.85, 0.5], [0.82, 0.78], [0.5, 0.92], [0.18, 0.78], [0.15, 0.5], [0.18, 0.22], [0.5, 0.08]]],
  '1': [[[0.3, 0.25], [0.55, 0.08], [0.55, 0.92]], [[0.25, 0.92], [0.8, 0.92]]],
  '2': [[[0.2, 0.28], [0.38, 0.1], [0.68, 0.1], [0.82, 0.28], [0.76, 0.48], [0.22, 0.9], [0.84, 0.9]]],
  '3': [[[0.22, 0.16], [0.66, 0.1], [0.8, 0.28], [0.62, 0.48], [0.38, 0.48]], [[0.56, 0.48], [0.82, 0.64], [0.78, 0.84], [0.48, 0.92], [0.2, 0.82]]],
  '4': [[[0.68, 0.1], [0.18, 0.62], [0.86, 0.62]], [[0.68, 0.1], [0.68, 0.92]]],
  '5': [[[0.8, 0.1], [0.26, 0.1], [0.24, 0.46], [0.66, 0.46], [0.82, 0.66], [0.74, 0.86], [0.42, 0.92], [0.2, 0.82]]],
  '6': [[[0.72, 0.12], [0.38, 0.18], [0.2, 0.48], [0.22, 0.8], [0.52, 0.92], [0.8, 0.78], [0.78, 0.54], [0.48, 0.46], [0.22, 0.58]]],
  '7': [[[0.18, 0.12], [0.82, 0.12], [0.44, 0.92]]],
  '8': [[[0.5, 0.48], [0.24, 0.34], [0.26, 0.16], [0.5, 0.08], [0.74, 0.16], [0.76, 0.34], [0.5, 0.48], [0.2, 0.64], [0.22, 0.84], [0.5, 0.92], [0.78, 0.84], [0.8, 0.64], [0.5, 0.48]]],
  '9': [[[0.76, 0.42], [0.5, 0.54], [0.22, 0.42], [0.2, 0.2], [0.5, 0.08], [0.78, 0.2], [0.78, 0.64], [0.62, 0.9], [0.3, 0.9]]]
};

function drawDigitStroke(
  ctx: CanvasRenderingContext2D,
  digit: string,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  const paths = DIGIT_STROKES[digit];
  if (!paths) return;
  ctx.save();
  ctx.strokeStyle = '#18202c';
  ctx.lineWidth = Math.max(4, Math.round(w * 0.16));
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const pts of paths) {
    ctx.beginPath();
    pts.forEach(([px, py], idx) => {
      const cx = x + px * w;
      const cy = y + py * h;
      if (idx === 0) ctx.moveTo(cx, cy);
      else ctx.lineTo(cx, cy);
    });
    ctx.stroke();
  }
  ctx.restore();
}

function drawNumberRow(
  ctx: CanvasRenderingContext2D,
  text: string,
  startX: number,
  topY: number,
  digitW: number,
  digitH: number,
  gap: number
): void {
  for (let i = 0; i < text.length; i++) {
    drawDigitStroke(ctx, text[i], startX + i * (digitW + gap), topY, digitW, digitH);
  }
}

/**
 * Gera uma imagem PNG sintética de caderno pautado contendo a divisão no formato
 * brasileiro para ensaio local ponta a ponta (sem burlar OpenCV/ONNX).
 */
export async function generateSimulatedNotebookPng(
  tree: ExpectedChaveTree
): Promise<Uint8Array> {
  const width = 640;
  const rows = [tree.steps[0]?.subtractedProduct || ''];
  for (let i = 1; i < tree.steps.length; i++) {
    rows.push(tree.steps[i].partialDividend);
    rows.push(tree.steps[i].subtractedProduct);
  }
  if (tree.steps.length > 0) {
    rows.push(tree.steps[tree.steps.length - 1].partialRemainder);
  }
  const cleanRows = rows.filter((r) => /^\d+$/.test(r));
  const rowPitch = 68;
  const height = Math.max(460, 175 + cleanRows.length * rowPitch + 48);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Contexto 2D indisponível para gerar folha simulada.');
  }

  // Fundo papel pautado claro
  ctx.fillStyle = '#faf8f2';
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  for (let y = 52; y < height - 24; y += 36) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  const splitX = 320;
  const splitY = 148;
  const digitW = 36;
  const digitH = 54;
  const gap = 14;

  // Chave em L desenhada com tinta escura firme
  ctx.strokeStyle = '#18202c';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(splitX, 68);
  ctx.lineTo(splitX, splitY);
  ctx.lineTo(540, splitY);
  ctx.stroke();

  // Dividendo (à esquerda, acima)
  const divStr = tree.normalizedDividend;
  const divTotalW = divStr.length * digitW + Math.max(0, divStr.length - 1) * gap;
  const divX = splitX - 38 - divTotalW;
  drawNumberRow(ctx, divStr, Math.max(56, divX), 76, digitW, digitH, gap);

  // Divisor (à direita, acima)
  drawNumberRow(ctx, tree.normalizedDivisor, splitX + 36, 76, digitW, digitH, gap);

  // Quociente (à direita, abaixo da haste horizontal)
  drawNumberRow(ctx, tree.expectedQuotient, splitX + 36, splitY + 26, digitW, digitH, gap);

  // Cascata (abaixo do dividendo, respeitando alinhamento aproximado por passo)
  cleanRows.forEach((rowText, idx) => {
    const stepIndex = idx === 0 ? 0 : idx === cleanRows.length - 1 ? tree.steps.length - 1 : Math.floor((idx + 1) / 2);
    const step = tree.steps[Math.min(stepIndex, Math.max(0, tree.steps.length - 1))];
    const colRight = step ? step.alignCol : divStr.length - 1;
    const endX = Math.max(56, divX) + (colRight + 1) * (digitW + gap) - gap;
    const rowW = rowText.length * digitW + Math.max(0, rowText.length - 1) * gap;
    const rowX = Math.max(48, endX - rowW);
    drawNumberRow(ctx, rowText, rowX, splitY + 26 + idx * rowPitch, digitW, digitH, gap);
  });

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png')
  );
  if (!blob) {
    throw new Error('Falha ao codificar imagem simulada em PNG.');
  }
  const buffer = await blob.arrayBuffer();
  return new Uint8Array(buffer);
}
