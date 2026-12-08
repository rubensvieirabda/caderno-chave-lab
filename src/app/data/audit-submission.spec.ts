import { TestBed } from '@angular/core/testing';
import {
  PIPELINE_VERSION,
  buildBrazilianChaveTree,
  decideAudit,
  evaluateChaveAttempt,
  type QuestionDefinition,
  type VectorArtifact
} from '../domain';
import { SessionStoreService } from './session-store.service';

describe('Submissão e persistência de auditoria (migração de submission.test.mjs)', () => {
  const q1: QuestionDefinition = {
    id: 'N1-Q01',
    level_id: 1,
    mode: 'euclidean',
    dividend: '84',
    divisor: '2',
    traps: []
  };

  function makeDummyDigit(digit: number, confidence: number) {
    return { digit, confidence, bbox: { x: 10, y: 10, w: 12, h: 20 } };
  }

  function makeReading(text: string, confidence: number) {
    return {
      rect: { x0: 0, y0: 0, x1: 100, y1: 100 },
      candidateCount: text.length,
      digits: text.split('').map((ch) => makeDummyDigit(Number(ch), confidence)),
      text,
      confidence
    };
  }

  function makeValidArtifact(): VectorArtifact {
    return {
      roiLabel: 'Bloco #1',
      width: 400,
      height: 300,
      polylines: [],
      sectors: {
        splitX: 180,
        splitY: 80,
        chaveGeometryDetected: true,
        geometryConfidence: 0.92,
        counts: { dividend: 2, divisor: 1, quotient: 2, cascade: 5 },
        sectorInk: { dividend: 1000, divisor: 500, quotient: 900, cascade: 1800 },
        inkTotal: 4200,
        method: 'L-lines',
        bbox: { x: 20, y: 20, w: 340, h: 250 },
        hLine: { y: 80, x0: 180, x1: 320, len: 140 },
        vLine: { x: 180, y0: 25, y1: 110, len: 85 },
        splitNorm: { x: 0.45, y: 0.27 }
      },
      ocr: {
        available: true,
        model: 'mnist-digits.onnx',
        modelVersion: 'mnist-mlp-v1',
        preprocessingVersion: 'otsu-mild-smooth-v2',
        sectors: {
          dividend: makeReading('84', 0.95),
          divisor: makeReading('2', 0.95),
          quotient: makeReading('42', 0.95),
          cascade: makeReading('80440', 0.95)
        },
        cascadeRows: [
          { text: '8', confidence: 0.95, digits: [makeDummyDigit(8, 0.95)] },
          { text: '04', confidence: 0.95, digits: [makeDummyDigit(0, 0.95), makeDummyDigit(4, 0.95)] },
          { text: '4', confidence: 0.95, digits: [makeDummyDigit(4, 0.95)] },
          { text: '0', confidence: 0.95, digits: [makeDummyDigit(0, 0.95)] }
        ]
      },
      wipedBytesCount: 480000,
      otsuThreshold: 132,
      rawVertices: 120,
      rdpVertices: 64,
      pipelineVersion: PIPELINE_VERSION
    };
  }

  beforeEach(() => {
    localStorage.clear();
  });

  it('OCR incerto ou cascata incompleta gera diagnóstico inconclusivo fora do histórico', () => {
    const store = TestBed.inject(SessionStoreService);

    const lowDiv = makeValidArtifact();
    lowDiv.ocr.sectors.dividend.confidence = 0.32;
    const dec1 = decideAudit(lowDiv, q1);
    expect(dec1.kind).toBe('INCONCLUSIVE');
    if (dec1.kind === 'INCONCLUSIVE') {
      expect(dec1.diagnostic.status).toBe('LEITURA_INCONCLUSIVA');
      expect(dec1.diagnostic.guidance).toMatch(/dividendo/i);
    }

    const shortCascade = makeValidArtifact();
    shortCascade.ocr.cascadeRows.pop();
    const dec2 = decideAudit(shortCascade, q1);
    expect(dec2.kind).toBe('INCONCLUSIVE');
    if (dec2.kind === 'INCONCLUSIVE') {
      expect(dec2.diagnostic.status).toBe('LEITURA_INCONCLUSIVA');
      expect(dec2.diagnostic.guidance).toMatch(/cascata/i);
    }

    expect(store.attemptCount()).toBe(0);
  });

  it('uma leitura completa com 04 e resto 0 é auditada e salva no histórico sem formulário', () => {
    const store = TestBed.inject(SessionStoreService);
    const artifact = makeValidArtifact();
    const decision = decideAudit(artifact, q1);
    expect(decision.kind).toBe('AUDITABLE');
    if (decision.kind === 'AUDITABLE') {
      const tree = buildBrazilianChaveTree(q1.dividend, q1.divisor, q1.mode);
      const diag = evaluateChaveAttempt(tree, decision.extracted);
      expect(diag.status).toBe('CHAVE_COMPLETA');

      const outcome = store.recordAuditedAttempt({
        attemptId: 'att-04-ok',
        sessionToken: store.sessionToken(),
        questionId: q1.id,
        status: 'CHAVE_COMPLETA',
        structuralSimilarity: diag.structuralSimilarity ?? 1,
        divergenceStep: diag.divergenceStep,
        feedbackCode: diag.feedbackCode,
        quadrantSelected: artifact.roiLabel,
        extractedMath: decision.extracted,
        vectorPaths: artifact.polylines,
        pipelineVersion: artifact.pipelineVersion,
        createdAt: new Date().toISOString()
      });

      expect(outcome.saved).toBe(true);
      expect(store.attemptCount()).toBe(1);
      expect(store.attempts()[0].extractedMath.cascadeSteps[1].partialDividend).toBe('04');
    }
  });

  it('falha de gravação no localStorage não entra no histórico da sessão', () => {
    const store = TestBed.inject(SessionStoreService);
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError simulado');
    });

    try {
      const decision = decideAudit(makeValidArtifact(), q1);
      expect(decision.kind).toBe('AUDITABLE');
      if (decision.kind === 'AUDITABLE') {
        const outcome = store.recordAuditedAttempt({
          attemptId: 'att-fail-write',
          sessionToken: store.sessionToken(),
          questionId: q1.id,
          status: 'CHAVE_COMPLETA',
          structuralSimilarity: 1,
          divergenceStep: null,
          feedbackCode: 'CHAVE_COMPLETA',
          quadrantSelected: 'Bloco #1',
          extractedMath: decision.extracted,
          vectorPaths: [],
          createdAt: new Date().toISOString()
        });
        expect(outcome.saved).toBe(false);
        expect(outcome.error).toMatch(/armazenamento/i);
        expect(store.attemptCount()).toBe(0);
      }
    } finally {
      setItemSpy.mockRestore();
    }
  });
});
