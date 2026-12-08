import { createRequire } from 'node:module';
import {
  PIPELINE_VERSION,
  buildBrazilianChaveTree,
  decideAudit,
  evaluateChaveAttempt,
  parseCascadeRows,
  verifyEuclideanIdentityWithMathJs,
  type QuestionDefinition,
  type VectorArtifact
} from '../domain';
import { detectInkBlocks } from './ink-blocks';
import { validateImageMagicBytes } from './magic-bytes';
import {
  analyzePaperCapture,
  enhanceNotebookPhotoWithOpenCv,
  enhanceNotebookRgbaFast,
  isHighlightAnnotationPixel
} from './notebook-enhancer';
import { buildCleanMaskSectorCrop, fuseSingleSector } from './tesseract-fusion';
import {
  calibrateChaveWithOpenCv,
  extractSectorDigits,
  filterDigitComponents,
  groupDigitComponents,
  ocrSectorRects,
  preprocessAdaptiveWithOpenCv,
  preprocessAndBinarizeWithOpenCv,
  resizeRgbaWithOpenCv,
  type InkComponent
} from './opencv-pipeline';
import {
  assertOpenCvModules,
  resolveOpenCvModule,
  type OpenCvNamespace
} from './opencv-runtime';

let cachedCv: OpenCvNamespace | null = null;

async function getTestOpenCv(): Promise<OpenCvNamespace> {
  if (cachedCv) return cachedCv;
  const require = createRequire(import.meta.url);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require('@techstark/opencv-js');
  cachedCv = await resolveOpenCvModule(mod);
  return cachedCv;
}

function makeWhiteRgba(w: number, h: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(w * h * 4);
  rgba.fill(255);
  return rgba;
}

function fillRectRgba(
  rgba: Uint8ClampedArray,
  w: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  shade = 20
): void {
  for (let y = Math.max(0, y0); y < y1; y++) {
    for (let x = Math.max(0, x0); x < x1; x++) {
      const p = (y * w + x) * 4;
      rgba[p] = shade;
      rgba[p + 1] = shade;
      rgba[p + 2] = shade;
      rgba[p + 3] = 255;
    }
  }
}

describe('Pipeline OpenCV.js e Segmentação (Etapa 3)', () => {
  it('verifica que todos os módulos OpenCV requeridos existem no build 4.12.0', async () => {
    const cv = await getTestOpenCv();
    expect(() => assertOpenCvModules(cv)).not.toThrow();
    expect(() => assertOpenCvModules({})).toThrow(/Módulos ausentes/);
  }, 15_000);

  it('valida Magic Bytes aceitando PNG/JPEG reais e bloqueando SVG/HTML', () => {
    expect(validateImageMagicBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])).valid).toBe(true);
    expect(validateImageMagicBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])).valid).toBe(true);
    const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    expect(validateImageMagicBytes(svgBytes).valid).toBe(false);
  });

  it('remove pautas horizontais, detecta chave em L e mantém imagem vazia sem chave', async () => {
    const cv = await getTestOpenCv();
    const w = 240;
    const h = 240;

    // 1. Imagem vazia -> sem geometria detectada
    const blank = makeWhiteRgba(w, h);
    const blankPrep = preprocessAndBinarizeWithOpenCv(cv, blank, w, h);
    const blankGeom = calibrateChaveWithOpenCv(cv, blankPrep.cleaned, w, h);
    expect(blankGeom.sectors.chaveGeometryDetected).toBe(false);

    // 2. Chave sintética com pauta fina horizontal + 4 setores populados
    const sheet = makeWhiteRgba(w, h);
    // Pauta fina atravessando toda a largura (deve ser removida)
    fillRectRgba(sheet, w, 0, 120, w, 121, 120);
    // Haste vertical e horizontal da chave em L
    fillRectRgba(sheet, w, 118, 25, 122, 85, 15);
    fillRectRgba(sheet, w, 118, 82, 210, 86, 15);
    // Blocos simulando dividendo, divisor, quociente e cascata
    fillRectRgba(sheet, w, 40, 30, 62, 72, 15);
    fillRectRgba(sheet, w, 72, 30, 96, 72, 15);
    fillRectRgba(sheet, w, 145, 30, 170, 72, 15);
    fillRectRgba(sheet, w, 145, 100, 175, 142, 15);
    fillRectRgba(sheet, w, 45, 130, 75, 175, 15);

    const resized = resizeRgbaWithOpenCv(cv, sheet, w, h, 240);
    expect(resized.scale).toBe(1);
    const prep = preprocessAndBinarizeWithOpenCv(cv, resized.rgba, resized.width, resized.height);
    const geom = calibrateChaveWithOpenCv(cv, prep.cleaned, resized.width, resized.height);

    expect(geom.sectors.chaveGeometryDetected).toBe(true);
    expect(geom.sectors.method).toBe('L-lines');
    expect(Math.abs(geom.sectors.splitX - 120)).toBeLessThanOrEqual(6);
    expect(Math.abs(geom.sectors.splitY - 84)).toBeLessThanOrEqual(6);

    const extracted = extractSectorDigits(geom.cleaned, resized.width, resized.height, geom.sectors);
    expect(extracted.dividend.digits).toHaveLength(2);
    expect(extracted.divisor.digits).toHaveLength(1);
    expect(extracted.quotient.digits).toHaveLength(1);
    expect(extracted.cascade.digits).toHaveLength(1);
  }, 15_000);

  it('une blocos laterais de uma mesma conta (145 ÷ 5 com cascata alta) e aceita método breve no parser', () => {
    const w = 640;
    const h = 580;
    const rgba = makeWhiteRgba(w, h);
    // Coluna esquerda alta (dividendo 145 + cascata -10 / 45 / -45 / 0)
    fillRectRgba(rgba, w, 150, 70, 295, 125, 20);
    fillRectRgba(rgba, w, 150, 165, 250, 440, 20);
    // Lacuna limpa de ~60 px antes da haste vertical e setor do divisor/quociente no topo direito
    fillRectRgba(rgba, w, 360, 65, 480, 220, 20);

    const blocks = detectInkBlocks(rgba, w, h);
    expect(blocks.length).toBeGreaterThanOrEqual(1);
    expect(blocks[0].x).toBeLessThanOrEqual(160);
    expect(blocks[0].x + blocks[0].w).toBeGreaterThanOrEqual(460);
    expect(blocks[0].y + blocks[0].h).toBeGreaterThanOrEqual(420);

    const parsedShort = parseCascadeRows('145', '29', [
      { text: '45', confidence: 0.99, digits: [] },
      { text: '0', confidence: 0.99, digits: [] }
    ]);
    expect(parsedShort.ok).toBe(true);
    if (parsedShort.ok) {
      const diag = evaluateChaveAttempt(buildBrazilianChaveTree('145', '5', 'euclidean'), {
        hasChaveGeometry: true,
        dividend: '145',
        divisor: '5',
        quotient: '29',
        finalRemainder: parsedShort.finalRemainder,
        cascadeSteps: parsedShort.steps
      });
      expect(diag.status).toBe('APROXIMACAO_METODO');
    }
  });

  it('separa dígitos próximos lado a lado (9 e 6) mas une metades verticais quebradas (3)', () => {
    const comp9: InkComponent = { id: 0, minX: 119, minY: 31, maxX: 183, maxY: 201, w: 65, h: 171, area: 1021, pixels: [] };
    const comp6: InkComponent = { id: 1, minX: 181, minY: 44, maxX: 264, maxY: 198, w: 84, h: 155, area: 1123, pixels: [] };
    const separated = groupDigitComponents([comp9, comp6]);
    expect(separated).toHaveLength(2);

    const top3: InkComponent = { id: 0, minX: 300, minY: 72, maxX: 345, maxY: 117, w: 46, h: 46, area: 400, pixels: [] };
    const bot3: InkComponent = { id: 1, minX: 305, minY: 108, maxX: 367, maxY: 152, w: 63, h: 45, area: 450, pixels: [] };
    const merged = groupDigitComponents([top3, bot3]);
    expect(merged).toHaveLength(1);
  });

  it('cobre auditoria ponta a ponta: ERRO_NO_ALGORITMO, LEITURA_INCONCLUSIVA, FALHA_TECNICA e resubmissao isolada', () => {
    const q1: QuestionDefinition = {
      id: 'N1-Q01',
      level_id: 1,
      mode: 'euclidean',
      dividend: '84',
      divisor: '2',
      traps: []
    };
    const q2: QuestionDefinition = {
      id: 'N1-Q02',
      level_id: 1,
      mode: 'euclidean',
      dividend: '96',
      divisor: '3',
      traps: []
    };

    const dummyDigit = (digit: number, confidence: number) => ({
      digit,
      confidence,
      bbox: { x: 10, y: 10, w: 12, h: 20 }
    });

    const sectorReading = (text: string, confidence: number) => ({
      rect: { x0: 0, y0: 0, x1: 100, y1: 100 },
      candidateCount: text.length,
      digits: text.split('').map((ch) => dummyDigit(Number(ch), confidence)),
      text,
      confidence
    });

    const makeArtifact = (overrides: Partial<VectorArtifact> = {}): VectorArtifact => ({
      roiLabel: 'Bloco #1',
      width: 400,
      height: 300,
      polylines: [],
      sectors: {
        bbox: { x: 20, y: 20, w: 340, h: 250 },
        hLine: { y: 80, x0: 180, x1: 320, len: 140 },
        vLine: { x: 180, y0: 25, y1: 110, len: 85 },
        splitX: 180,
        splitY: 80,
        splitNorm: { x: 0.45, y: 0.27 },
        method: 'L-lines',
        chaveGeometryDetected: true,
        geometryConfidence: 0.9,
        counts: { dividend: 2, divisor: 1, quotient: 2, cascade: 5 },
        inkTotal: 4200,
        sectorInk: { dividend: 1000, divisor: 500, quotient: 900, cascade: 1800 }
      },
      ocr: {
        available: true,
        model: 'mnist-digits.onnx',
        modelVersion: 'mnist-mlp-v1',
        preprocessingVersion: 'otsu-mild-smooth-v2',
        sectors: {
          dividend: sectorReading('84', 0.96),
          divisor: sectorReading('2', 0.99),
          quotient: sectorReading('42', 0.95),
          cascade: sectorReading('80440', 0.96)
        },
        cascadeRows: [
          { text: '8', confidence: 0.93, digits: [dummyDigit(8, 0.93)] },
          { text: '04', confidence: 0.97, digits: [dummyDigit(0, 0.97), dummyDigit(4, 0.97)] },
          { text: '4', confidence: 0.98, digits: [dummyDigit(4, 0.98)] },
          { text: '0', confidence: 0.99, digits: [dummyDigit(0, 0.99)] }
        ]
      },
      wipedBytesCount: 480000,
      otsuThreshold: 140,
      rawVertices: 200,
      rdpVertices: 90,
      pipelineVersion: PIPELINE_VERSION,
      ...overrides
    });

    // 1. Calculo legivel com erro no algoritmo (quociente errado 41)
    const wrongQuotientArtifact = makeArtifact({
      ocr: {
        available: true,
        model: 'mnist-digits.onnx',
        modelVersion: 'mnist-mlp-v1',
        preprocessingVersion: 'otsu-mild-smooth-v2',
        sectors: {
          dividend: sectorReading('84', 0.96),
          divisor: sectorReading('2', 0.99),
          quotient: sectorReading('41', 0.94),
          cascade: sectorReading('80440', 0.96)
        },
        cascadeRows: [
          { text: '8', confidence: 0.93, digits: [dummyDigit(8, 0.93)] },
          { text: '04', confidence: 0.97, digits: [dummyDigit(0, 0.97), dummyDigit(4, 0.97)] },
          { text: '4', confidence: 0.98, digits: [dummyDigit(4, 0.98)] },
          { text: '0', confidence: 0.99, digits: [dummyDigit(0, 0.99)] }
        ]
      }
    });
    const wrongDecision = decideAudit(wrongQuotientArtifact, q1);
    expect(wrongDecision.kind).toBe('AUDITABLE');
    if (wrongDecision.kind === 'AUDITABLE') {
      const diag = evaluateChaveAttempt(buildBrazilianChaveTree('84', '2', 'euclidean'), wrongDecision.extracted);
      expect(diag.status).toBe('ERRO_NO_ALGORITMO');
    }

    // 2. Chave ausente / pagina em branco -> LEITURA_INCONCLUSIVA
    const blankDecision = decideAudit(
      makeArtifact({
        sectors: {
          ...makeArtifact().sectors,
          chaveGeometryDetected: false,
          method: 'fallback'
        }
      }),
      q1
    );
    expect(blankDecision.kind).toBe('INCONCLUSIVE');
    if (blankDecision.kind === 'INCONCLUSIVE') {
      expect(blankDecision.diagnostic.status).toBe('LEITURA_INCONCLUSIVA');
    }

    // 3. Falha tecnica no worker -> FALHA_TECNICA
    const techDecision = decideAudit(
      makeArtifact({ technicalError: 'Runtime ONNX abortado em processamento local.' }),
      q1
    );
    expect(techDecision.kind).toBe('TECHNICAL_FAILURE');
    if (techDecision.kind === 'TECHNICAL_FAILURE') {
      expect(techDecision.diagnostic.status).toBe('FALHA_TECNICA');
    }

    // 4. Resubmissao de 84/2=42 em q1 (CHAVE_COMPLETA) e em q2 (ERRO_NO_ALGORITMO) sem contaminacao
    const matchArtifact = makeArtifact();
    const dec1 = decideAudit(matchArtifact, q1);
    const dec2 = decideAudit(matchArtifact, q2);
    expect(dec1.kind).toBe('AUDITABLE');
    expect(dec2.kind).toBe('AUDITABLE');
    if (dec1.kind === 'AUDITABLE' && dec2.kind === 'AUDITABLE') {
      expect(evaluateChaveAttempt(buildBrazilianChaveTree('84', '2', 'euclidean'), dec1.extracted).status).toBe(
        'CHAVE_COMPLETA'
      );
      expect(evaluateChaveAttempt(buildBrazilianChaveTree('96', '3', 'euclidean'), dec2.extracted).status).toBe(
        'ERRO_NO_ALGORITMO'
      );
    }

    // 5. Leitura com baixa confianca (<0.78): mantem especificidade INCONCLUSIVE, mas entrega diagnostico provisorio + plano de escrita
    const lowConfArtifact = makeArtifact({
      ocr: {
        available: true,
        model: 'mnist-digits.onnx',
        modelVersion: 'mnist-mlp-v1',
        preprocessingVersion: 'otsu-mild-smooth-v2',
        sectors: {
          dividend: sectorReading('84', 0.64),
          divisor: sectorReading('2', 0.99),
          quotient: sectorReading('42', 0.71),
          cascade: sectorReading('80440', 0.92)
        },
        cascadeRows: [
          { text: '8', confidence: 0.92, digits: [dummyDigit(8, 0.92)] },
          { text: '04', confidence: 0.94, digits: [dummyDigit(0, 0.94), dummyDigit(4, 0.94)] },
          { text: '4', confidence: 0.95, digits: [dummyDigit(4, 0.95)] },
          { text: '0', confidence: 0.98, digits: [dummyDigit(0, 0.98)] }
        ]
      }
    });
    const provisionalDecision = decideAudit(lowConfArtifact, q1);
    expect(provisionalDecision.kind).toBe('INCONCLUSIVE');
    if (provisionalDecision.kind === 'INCONCLUSIVE') {
      expect(provisionalDecision.diagnostic.status).toBe('LEITURA_INCONCLUSIVA');
      expect(provisionalDecision.provisionalDiagnostic?.status).toBe('CHAVE_COMPLETA');
      expect(provisionalDecision.provisionalExtracted?.quotient).toBe('42');
      expect(provisionalDecision.handwritingPlan?.length ?? 0).toBeGreaterThan(0);
    }
  });

  it('recupera chave sob sombra forte com preprocessAdaptiveWithOpenCv e preserva folha vazia', async () => {
    const cv = await getTestOpenCv();
    const w = 240;
    const h = 240;

    // 1. Sombra brusca horizontal + tinta visivel localmente nos dois lados
    const shadowed = makeWhiteRgba(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const bg = x >= 110 ? 115 : 242;
        const p = (y * w + x) * 4;
        shadowed[p] = bg;
        shadowed[p + 1] = bg;
        shadowed[p + 2] = bg;
        shadowed[p + 3] = 255;
      }
    }
    fillRectRgba(shadowed, w, 118, 25, 122, 85, 25);
    fillRectRgba(shadowed, w, 118, 82, 210, 86, 25);
    fillRectRgba(shadowed, w, 45, 32, 85, 72, 25);
    fillRectRgba(shadowed, w, 145, 32, 175, 72, 25);
    fillRectRgba(shadowed, w, 145, 100, 175, 142, 25);
    fillRectRgba(shadowed, w, 45, 125, 85, 170, 25);

    const prep = preprocessAdaptiveWithOpenCv(cv, shadowed, w, h);
    const geom = calibrateChaveWithOpenCv(cv, prep.cleaned, w, h);
    expect(geom.sectors.chaveGeometryDetected).toBe(true);
    expect(geom.sectors.method).toBe('L-lines');

    // 2. Folha vazia com leve variacao de papel nao pode gerar falso positivo de chave
    const noisyBlank = makeWhiteRgba(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const shade = 232 + ((x * 7 + y * 11) % 8);
        const p = (y * w + x) * 4;
        noisyBlank[p] = shade;
        noisyBlank[p + 1] = shade;
        noisyBlank[p + 2] = shade;
        noisyBlank[p + 3] = 255;
      }
    }
    const blankPrep = preprocessAdaptiveWithOpenCv(cv, noisyBlank, w, h);
    const blankGeom = calibrateChaveWithOpenCv(cv, blankPrep.cleaned, w, h);
    expect(blankGeom.sectors.chaveGeometryDetected).toBe(false);
  }, 15_000);

  it('funde consenso ONNX + Tesseract.js e valida prova real via mathjs', () => {
    const weakOnnx = {
      rect: { x0: 0, y0: 0, x1: 120, y1: 60 },
      candidateCount: 3,
      digits: [
        { digit: 1, confidence: 0.68, bbox: { x: 10, y: 10, w: 12, h: 24 } },
        { digit: 4, confidence: 0.91, bbox: { x: 26, y: 10, w: 16, h: 24 } },
        { digit: 5, confidence: 0.89, bbox: { x: 46, y: 10, w: 16, h: 24 } }
      ],
      text: '145',
      confidence: 0.68
    };
    const consensus = fuseSingleSector(weakOnnx, {
      text: '145',
      confidence: 0.74,
      digits: weakOnnx.digits
    });
    expect(consensus.upgraded).toBe(true);
    expect(consensus.sector.confidence).toBeGreaterThanOrEqual(0.78);

    const rescue = fuseSingleSector(
      { ...weakOnnx, text: '18', confidence: 0.54 },
      { text: '145', confidence: 0.86, digits: weakOnnx.digits }
    );
    expect(rescue.upgraded).toBe(true);
    expect(rescue.sector.text).toBe('145');

    expect(verifyEuclideanIdentityWithMathJs('145', '5', '29', '0')).toBe(true);
    expect(verifyEuclideanIdentityWithMathJs('145', '5', '28', '0')).toBe(false);
  });

  it('detecta foto de caderno pautado/sombreado, equilibra iluminação e preserva entradas digitais limpas', async () => {
    const cv = await getTestOpenCv();
    const w = 220;
    const h = 220;

    // 1. Entrada limpa digital -> nao aplica filtro pesado
    const clean = makeWhiteRgba(w, h);
    fillRectRgba(clean, w, 90, 40, 120, 100, 15);
    const cleanAnalysis = analyzePaperCapture(clean, w, h);
    expect(cleanAnalysis.detectedKind).toBe('clean_digital');
    const cleanEnhanced = enhanceNotebookPhotoWithOpenCv(cv, clean, w, h);
    expect(cleanEnhanced.report.applied).toBe(false);

    // 2. Foto real simulada de caderno com gradiente de sombra + papel amarelado + pautas azul-claro + chave escura
    const notebook = makeWhiteRgba(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // Sombra diagonal forte (lado esquerdo 230, lado direito 125) com leve tom amarelado
        const base = Math.round(230 - (x / w) * 105);
        const p = (y * w + x) * 4;
        notebook[p] = Math.min(255, base + 6);
        notebook[p + 1] = base;
        notebook[p + 2] = Math.max(0, base - 10);
        notebook[p + 3] = 255;
      }
    }
    // Pautas azul-claro pastel a cada 24 px
    for (let y = 24; y < h; y += 24) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        notebook[p] = 184;
        notebook[p + 1] = 204;
        notebook[p + 2] = 226;
        notebook[p + 3] = 255;
      }
    }
    // Chave em L e blocos de tinta escura (caneta)
    fillRectRgba(notebook, w, 108, 25, 112, 85, 22);
    fillRectRgba(notebook, w, 108, 82, 196, 86, 22);
    fillRectRgba(notebook, w, 40, 32, 80, 72, 22);
    fillRectRgba(notebook, w, 132, 32, 162, 72, 22);
    fillRectRgba(notebook, w, 132, 100, 168, 142, 22);
    fillRectRgba(notebook, w, 45, 120, 82, 165, 22);

    const nbAnalysis = analyzePaperCapture(notebook, w, h);
    expect(nbAnalysis.detectedKind).toBe('notebook_photo');
    expect(nbAnalysis.illuminationSpread).toBeGreaterThanOrEqual(40);

    const enhanced = enhanceNotebookPhotoWithOpenCv(cv, notebook, w, h);
    expect(enhanced.report.applied).toBe(true);
    expect(enhanced.report.pastelLinePixelsSuppressed).toBeGreaterThan(0);

    // Após o equilíbrio de iluminação, o papel sombreado fica próximo do branco limpo
    const afterAnalysis = analyzePaperCapture(enhanced.rgba, w, h);
    expect(afterAnalysis.illuminationSpread).toBeLessThan(nbAnalysis.illuminationSpread);

    // Pipeline completo lê a chave em L na imagem tratada
    const prep = preprocessAndBinarizeWithOpenCv(cv, enhanced.rgba, w, h);
    const geom = calibrateChaveWithOpenCv(cv, prep.cleaned, w, h);
    expect(geom.sectors.chaveGeometryDetected).toBe(true);
    expect(geom.sectors.method).toBe('L-lines');

    // Versão rápida JS (usada pela prévia da Lente e Tesseract) também reduz a variação de luz
    const fast = enhanceNotebookRgbaFast(notebook, w, h);
    expect(fast.report.applied).toBe(true);
    expect(analyzePaperCapture(fast.rgba, w, h).illuminationSpread).toBeLessThan(nbAnalysis.illuminationSpread);
  }, 15_000);

  it('isola papel de fundo colorido, funde cascata espaçada e neutraliza arco laranja (ISS-001/002/004)', async () => {
    const cv = await getTestOpenCv();
    const w = 520;
    const h = 640;
    const rgba = makeWhiteRgba(w, h);

    // Topo colorido/escuro simulando tecido estampado/borracha fora da folha (y < 140)
    for (let y = 0; y < 140; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        rgba[p] = 210;
        rgba[p + 1] = 40;
        rgba[p + 2] = 60;
        rgba[p + 3] = 255;
      }
    }
    // Cabeçalho da conta (dividendo + chave + quociente) no meio da folha
    fillRectRgba(rgba, w, 120, 210, 360, 330, 25);
    // Segundo passo da cascata espaçado verticalmente abaixo da coluna esquerda
    fillRectRgba(rgba, w, 140, 390, 220, 520, 25);

    const blocks = detectInkBlocks(rgba, w, h);
    expect(blocks.length).toBeGreaterThanOrEqual(1);
    expect(blocks[0].y).toBeGreaterThanOrEqual(130);
    expect(blocks[0].y + blocks[0].h).toBeGreaterThanOrEqual(500);

    // Arco laranja brilhante é neutralizado sem afetar tinta preta ou caneta azul BIC
    expect(isHighlightAnnotationPixel(250, 125, 35)).toBe(true);
    expect(isHighlightAnnotationPixel(24, 52, 145)).toBe(false);
    expect(isHighlightAnnotationPixel(45, 45, 45)).toBe(false);

    const arcSheet = makeWhiteRgba(240, 240);
    // Arco laranja acima do dividendo (deve sumir na binarização)
    for (let y = 12; y < 22; y++) {
      for (let x = 36; x < 98; x++) {
        const p = (y * 240 + x) * 4;
        arcSheet[p] = 255;
        arcSheet[p + 1] = 128;
        arcSheet[p + 2] = 30;
        arcSheet[p + 3] = 255;
      }
    }
    fillRectRgba(arcSheet, 240, 42, 34, 62, 74, 15);
    const arcPrep = preprocessAndBinarizeWithOpenCv(cv, arcSheet, 240, 240);
    let orangeInk = 0;
    for (let y = 12; y < 22; y++) {
      for (let x = 36; x < 98; x++) {
        if (arcPrep.cleaned[y * 240 + x]) orangeInk++;
      }
    }
    expect(orangeInk).toBe(0);
  }, 15_000);

  it('preserva lápis claro, ancora setor esquerdo da folha inteira e evita truncamento no Tesseract (ISS-006/007/008)', async () => {
    const cv = await getTestOpenCv();
    const w = 180;
    const h = 180;

    // 1. Lápis grafite muito claro (traço fino ~6px) sobre papel cinza (ISS-007): não deve ser apagado pelo corte de fundo
    const pencil = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const p = i * 4;
      pencil[p] = 162;
      pencil[p + 1] = 162;
      pencil[p + 2] = 162;
      pencil[p + 3] = 255;
    }
    fillRectRgba(pencil, w, 65, 48, 108, 54, 132);
    fillRectRgba(pencil, w, 102, 48, 108, 122, 132);
    fillRectRgba(pencil, w, 65, 82, 108, 88, 132);
    fillRectRgba(pencil, w, 65, 116, 108, 122, 132);
    const enh = enhanceNotebookPhotoWithOpenCv(cv, pencil, w, h);
    expect(enh.report.applied).toBe(true);
    let minPencilLuma = 255;
    for (let y = 48; y < 122; y++) {
      for (let x = 65; x < 108; x++) {
        const v = enh.rgba[(y * w + x) * 4];
        if (v < minPencilLuma) minPencilLuma = v;
      }
    }
    expect(minPencilLuma).toBeLessThan(225);

    // 2. Folha inteira: ancora leftBandX0 e descarta borda externa esquerda (ISS-008)
    const rects = ocrSectorRects(
      {
        bbox: { x: 0, y: 0, w: 720, h: 960 },
        splitX: 460,
        splitY: 240,
        vLine: { x: 460, y0: 140, y1: 240, len: 100 },
        hLine: { y: 240, x0: 460, x1: 600, len: 140 }
      },
      720,
      960
    );
    expect(rects.dividend?.x0).toBeGreaterThanOrEqual(140);
    const borderComp: InkComponent = { id: 0, minX: 2, minY: 60, maxX: 14, maxY: 160, w: 13, h: 101, area: 900, pixels: [] };
    const digitComp: InkComponent = { id: 1, minX: 160, minY: 60, maxX: 210, maxY: 160, w: 51, h: 101, area: 1400, pixels: [] };
    const kept = filterDigitComponents([borderComp, digitComp], { x0: 0, y0: 20, x1: 350, y1: 220 }, {
      sectorName: 'dividend',
      imageWidth: 720
    });
    expect(kept.map((c) => c.id)).toEqual([1]);

    // 3. Máscara limpa para Tesseract + proteção contra truncamento "32" -> "3" (ISS-006)
    const mask = new Uint8Array(120 * 80);
    for (let y = 20; y < 55; y++) {
      for (let x = 25; x < 45; x++) mask[y * 120 + x] = 1;
    }
    const crop = buildCleanMaskSectorCrop(mask, 120, 80, { x0: 10, y0: 10, x1: 100, y1: 70 });
    expect(crop).not.toBeNull();
    expect(crop!.gray.some((v) => v < 64)).toBe(true);

    const twoDigitOnnx = {
      rect: { x0: 0, y0: 0, x1: 120, y1: 60 },
      candidateCount: 2,
      digits: [
        { digit: 3, confidence: 0.91, bbox: { x: 10, y: 10, w: 20, h: 40 } },
        { digit: 2, confidence: 0.56, bbox: { x: 35, y: 10, w: 20, h: 40 } }
      ],
      text: '32',
      confidence: 0.56
    };
    const truncated = fuseSingleSector(twoDigitOnnx, {
      text: '3',
      confidence: 0.78,
      digits: [twoDigitOnnx.digits[0]]
    });
    expect(truncated.upgraded).toBe(false);
    expect(truncated.sector.text).toBe('32');
  }, 15_000);
});
