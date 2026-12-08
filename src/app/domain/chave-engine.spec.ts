import fs from 'node:fs';
import path from 'node:path';
import initSqlJs from 'sql.js';
import catalogJson from '../../../content/catalog.json';
import { readCatalogFromSqliteBytes } from '../data/catalog.service';
import { decideAudit } from './audit-policy';
import { parseCascadeRows } from './cascade-parser';
import { buildBrazilianChaveTree, evaluateChaveAttempt } from './chave-engine';
import type { QuestionDefinition, QuestionMode, VectorArtifact } from './models';

function toFrac(s: string): [bigint, bigint] {
  const [i, f = ''] = s.split(',');
  return [BigInt(i + f), 10n ** BigInt(f.length)];
}

function makeArtifact(overrides: Partial<VectorArtifact> = {}): VectorArtifact {
  const base: VectorArtifact = {
    roiLabel: 'Bloco #1',
    width: 600,
    height: 700,
    polylines: [],
    wipedBytesCount: 1024,
    otsuThreshold: 128,
    rawVertices: 20,
    rdpVertices: 10,
    sectors: {
      splitX: 250,
      splitY: 180,
      chaveGeometryDetected: true,
      counts: { dividend: 2, divisor: 1, quotient: 2, cascade: 5 },
      sectorInk: { dividend: 1200, divisor: 600, quotient: 900, cascade: 2000 },
      inkTotal: 4700,
      method: 'L-lines',
      bbox: { x: 10, y: 10, w: 500, h: 600 },
      hLine: { y: 180, x0: 250, x1: 450, len: 200 },
      vLine: { x: 250, y0: 20, y1: 180, len: 160 },
      splitNorm: { x: 0.48, y: 0.28 }
    },
    ocr: {
      available: true,
      model: 'mnist-digits.onnx',
      modelVersion: 'mnist-mlp-v1',
      preprocessingVersion: 'opencv-v1',
      sectors: {
        dividend: {
          rect: { x0: 10, y0: 10, x1: 240, y1: 170 },
          candidateCount: 2,
          digits: [
            { digit: 9, confidence: 0.95, bbox: { x: 40, y: 30, w: 30, h: 60 } },
            { digit: 6, confidence: 0.94, bbox: { x: 90, y: 30, w: 30, h: 60 } }
          ],
          text: '96',
          confidence: 0.94
        },
        divisor: {
          rect: { x0: 260, y0: 10, x1: 450, y1: 170 },
          candidateCount: 1,
          digits: [{ digit: 3, confidence: 0.99, bbox: { x: 290, y: 30, w: 30, h: 60 } }],
          text: '3',
          confidence: 0.99
        },
        quotient: {
          rect: { x0: 260, y0: 190, x1: 450, y1: 350 },
          candidateCount: 2,
          digits: [
            { digit: 3, confidence: 0.97, bbox: { x: 280, y: 210, w: 30, h: 60 } },
            { digit: 2, confidence: 0.96, bbox: { x: 330, y: 210, w: 30, h: 60 } }
          ],
          text: '32',
          confidence: 0.96
        },
        cascade: {
          rect: { x0: 10, y0: 185, x1: 240, y1: 600 },
          candidateCount: 5,
          digits: [],
          text: '',
          confidence: 0
        }
      },
      cascadeRows: [
        { text: '9', confidence: 0.95, digits: [{ digit: 9, confidence: 0.95, bbox: { x: 40, y: 200, w: 28, h: 50 } }] },
        {
          text: '06',
          confidence: 0.92,
          digits: [
            { digit: 0, confidence: 0.92, bbox: { x: 40, y: 280, w: 28, h: 50 } },
            { digit: 6, confidence: 0.95, bbox: { x: 80, y: 280, w: 28, h: 50 } }
          ]
        },
        { text: '6', confidence: 0.94, digits: [{ digit: 6, confidence: 0.94, bbox: { x: 80, y: 360, w: 28, h: 50 } }] },
        { text: '0', confidence: 0.98, digits: [{ digit: 0, confidence: 0.98, bbox: { x: 80, y: 440, w: 28, h: 50 } }] }
      ]
    }
  };
  return { ...base, ...overrides };
}

describe('Domínio do Método da Chave e Paridade SQLite (Etapa 2)', () => {
  it('calcula exatamente todas as 28 questões do catálogo sem float e bate com caderno_chave.db', async () => {
    expect(new Set(catalogJson.questions.map((q) => q.id)).size).toBe(28);

    const dbBytes = fs.readFileSync(path.resolve(process.cwd(), 'public/data/caderno_chave.db'));
    const wasmPath = path.resolve(process.cwd(), 'public/wasm/sql-wasm.wasm');
    const sqliteCatalog = await readCatalogFromSqliteBytes(new Uint8Array(dbBytes), wasmPath, initSqlJs);

    expect(sqliteCatalog.levels.length).toBe(7);
    expect(sqliteCatalog.questions.length).toBe(28);

    for (const q of catalogJson.questions) {
      const tree = buildBrazilianChaveTree(q.dividend, q.divisor, q.mode as QuestionMode);
      const [an, ad] = toFrac(q.dividend);
      const [bn, bd] = toFrac(q.divisor);

      if (q.mode === 'euclidean') {
        expect(tree.expectedQuotient).toBe(String(an / bn));
        expect(tree.expectedRemainder).toBe(String(an % bn));
      } else if (tree.isExact === 1) {
        const [qn, qd] = toFrac(tree.expectedQuotient.replace(/,$/, ''));
        expect(qn * ad * bn).toBe(an * bd * qd);
      }

      for (const st of tree.steps) {
        expect(BigInt(st.partialDividend) - BigInt(st.subtractedProduct)).toBe(BigInt(st.partialRemainder));
      }

      const dbQ = sqliteCatalog.questions.find((item) => item.id === q.id);
      expect(dbQ?.expectedQuotient).toBe(tree.expectedQuotient);
      expect(dbQ?.expectedRemainder).toBe(tree.expectedRemainder);
    }
  });

  it('preserva cascata bruta 06/04 no parser e avalia N1-Q02 (96 ÷ 3 = 32) como CHAVE_COMPLETA', () => {
    const parsed = parseCascadeRows('96', '32', [
      { text: '9', confidence: 0.95, digits: [] },
      { text: '06', confidence: 0.92, digits: [] },
      { text: '6', confidence: 0.94, digits: [] },
      { text: '0', confidence: 0.98, digits: [] }
    ]);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.rawRows).toEqual(['9', '06', '6', '0']);
    expect(parsed.steps[0].partialRemainder).toBe('0');
    expect(parsed.steps[1].partialDividend).toBe('06');
    expect(parsed.finalRemainder).toBe('0');

    const q: QuestionDefinition = {
      id: 'N1-Q02',
      level_id: 1,
      mode: 'euclidean',
      dividend: '96',
      divisor: '3',
      traps: []
    };
    const decision = decideAudit(makeArtifact(), q);
    expect(decision.kind).toBe('AUDITABLE');
    if (decision.kind !== 'AUDITABLE') return;

    const tree = buildBrazilianChaveTree(q.dividend, q.divisor, q.mode);
    const diag = evaluateChaveAttempt(tree, decision.extracted);
    expect(diag.status).toBe('CHAVE_COMPLETA');
    expect(diag.resultExact).toBe(true);
    expect(diag.structuralSimilarity).toBe(1);
    expect(decision.extracted.provenance?.modelVersion).toBe('mnist-mlp-v1');
  });

  it('distingue divergência matemática, estrutura decimal sem suporte, leitura inconclusiva e falha técnica', () => {
    const qEuclidean: QuestionDefinition = {
      id: 'N1-Q02',
      level_id: 1,
      mode: 'euclidean',
      dividend: '96',
      divisor: '3',
      traps: []
    };
    const qDecimal: QuestionDefinition = {
      id: 'N6-Q01',
      level_id: 6,
      mode: 'decimal_dividend',
      dividend: '12,6',
      divisor: '3',
      traps: ['dividendo_decimal']
    };

    // 1. Estrutura decimal sem suporte automático (R6)
    const decDecision = decideAudit(makeArtifact(), qDecimal);
    expect(decDecision.kind).toBe('UNSUPPORTED_STRUCTURE');
    if (decDecision.kind === 'UNSUPPORTED_STRUCTURE') {
      expect(decDecision.diagnostic.status).toBe('ESTRUTURA_SEM_SUPORTE');
    }

    // 2. Falha técnica (R5)
    const techDecision = decideAudit(makeArtifact({ technicalError: 'Falha ao carregar ONNX.' }), qEuclidean);
    expect(techDecision.kind).toBe('TECHNICAL_FAILURE');
    if (techDecision.kind === 'TECHNICAL_FAILURE') {
      expect(techDecision.diagnostic.status).toBe('FALHA_TECNICA');
    }

    // 3. Leitura inconclusiva por confiança baixa
    const lowConf = makeArtifact();
    lowConf.ocr.sectors.dividend.confidence = 0.55;
    const incDecision = decideAudit(lowConf, qEuclidean);
    expect(incDecision.kind).toBe('INCONCLUSIVE');
    if (incDecision.kind === 'INCONCLUSIVE') {
      expect(incDecision.uncertainFields).toContain('dividendo');
      expect(incDecision.diagnostic.status).toBe('LEITURA_INCONCLUSIVA');
    }

    // 4. Divergência matemática (erro real legível)
    const wrongArtifact = makeArtifact();
    wrongArtifact.ocr.sectors.quotient.text = '31';
    wrongArtifact.ocr.cascadeRows = [
      { text: '9', confidence: 0.95, digits: [] },
      { text: '06', confidence: 0.92, digits: [] },
      { text: '3', confidence: 0.94, digits: [] },
      { text: '3', confidence: 0.98, digits: [] }
    ];
    const wrongDecision = decideAudit(wrongArtifact, qEuclidean);
    expect(wrongDecision.kind).toBe('AUDITABLE');
    if (wrongDecision.kind === 'AUDITABLE') {
      const diag = evaluateChaveAttempt(
        buildBrazilianChaveTree(qEuclidean.dividend, qEuclidean.divisor, qEuclidean.mode),
        wrongDecision.extracted
      );
      expect(diag.status).toBe('ERRO_NO_ALGORITMO');
      expect(diag.divergenceStep).toBe(2);
    }
  });
});
