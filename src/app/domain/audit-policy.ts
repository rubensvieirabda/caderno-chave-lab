import { parseCascadeRows } from './cascade-parser';
import { OCR_ACCEPT_CONFIDENCE, PIPELINE_VERSION } from './chave-engine';
import type {
  AuditDecision,
  FieldProvenance,
  QuestionDefinition,
  VectorArtifact
} from './models';

function isReadingConfident(reading: { text?: string; confidence?: number } | undefined): boolean {
  return /^\d+$/.test(reading?.text || '') && (reading?.confidence ?? 0) >= OCR_ACCEPT_CONFIDENCE;
}

/**
 * Avalia se o artefato de visão e OCR sustenta uma auditoria determinística
 * automática (R4, R5, R6, ADR-002). Nunca substitui dígitos pelo gabarito.
 */
export function decideAudit(
  artifact: VectorArtifact,
  question: QuestionDefinition
): AuditDecision {
  if (artifact.technicalError) {
    return {
      kind: 'TECHNICAL_FAILURE',
      uncertainFields: [],
      diagnostic: {
        status: 'FALHA_TECNICA',
        feedbackCode: 'RUNTIME_FAILURE',
        title: 'Falha técnica no processamento local',
        guidance: artifact.technicalError,
        recoveryAction: 'tentar_novamente',
        divergenceStep: null,
        stepDiffs: []
      }
    };
  }

  if (question.mode !== 'euclidean') {
    return {
      kind: 'UNSUPPORTED_STRUCTURE',
      uncertainFields: [],
      diagnostic: {
        status: 'ESTRUTURA_SEM_SUPORTE',
        feedbackCode: 'DECIMAL_NOT_SUPPORTED',
        title: 'Estrutura decimal ainda sem leitura automática',
        guidance:
          'A leitura automática inicial suporta divisões inteiras com estrutura euclidiana. Exercícios com vírgula ou continuação decimal permanecem no catálogo com gabarito completo, mas exigem conferência direta até que a leitura decimal tenha critérios próprios.',
        recoveryAction: 'usar_decimal_manual',
        divergenceStep: null,
        stepDiffs: []
      }
    };
  }

  const ocr = artifact.ocr;
  if (!ocr?.available) {
    return {
      kind: 'INCONCLUSIVE',
      uncertainFields: ['ocr'],
      diagnostic: {
        status: 'LEITURA_INCONCLUSIVA',
        feedbackCode: 'OCR_UNAVAILABLE',
        title: 'Auditoria inconclusiva',
        guidance: ocr?.reason || 'A leitura numérica da foto ficou indisponível.',
        recoveryAction: 'tentar_novamente',
        divergenceStep: null,
        stepDiffs: []
      }
    };
  }

  if (!artifact.sectors.chaveGeometryDetected) {
    return {
      kind: 'INCONCLUSIVE',
      uncertainFields: ['geometria'],
      diagnostic: {
        status: 'LEITURA_INCONCLUSIVA',
        feedbackCode: 'GEOMETRY_UNCERTAIN',
        title: 'Auditoria inconclusiva',
        guidance: 'A geometria da chave ficou incerta. Ajuste o recorte para enquadrar toda a chave em L e a cascata ou melhore a iluminação.',
        recoveryAction: 'ajustar_recorte',
        divergenceStep: null,
        stepDiffs: []
      }
    };
  }

  const namedFields: Array<[string, typeof ocr.sectors.dividend]> = [
    ['dividendo', ocr.sectors.dividend],
    ['divisor', ocr.sectors.divisor],
    ['quociente', ocr.sectors.quotient]
  ];
  const uncertain = namedFields
    .filter(([, reading]) => !isReadingConfident(reading))
    .map(([name]) => name);

  if (uncertain.length > 0) {
    return {
      kind: 'INCONCLUSIVE',
      uncertainFields: uncertain,
      diagnostic: {
        status: 'LEITURA_INCONCLUSIVA',
        feedbackCode: 'OCR_LOW_CONFIDENCE',
        title: 'Auditoria inconclusiva',
        guidance: `Leitura incerta: ${uncertain.join(', ')}. Reajuste o recorte, busque mais luz ou refaça a foto.`,
        recoveryAction: 'melhorar_luz',
        divergenceStep: null,
        stepDiffs: []
      }
    };
  }

  const rows = ocr.cascadeRows || [];
  if (!rows.every(isReadingConfident)) {
    return {
      kind: 'INCONCLUSIVE',
      uncertainFields: ['cascata'],
      diagnostic: {
        status: 'LEITURA_INCONCLUSIVA',
        feedbackCode: 'CASCADE_LOW_CONFIDENCE',
        title: 'Auditoria inconclusiva',
        guidance: 'As linhas da cascata não puderam ser confirmadas com confiança suficiente. Busque mais luz ou ajuste o recorte.',
        recoveryAction: 'melhorar_luz',
        divergenceStep: null,
        stepDiffs: []
      }
    };
  }

  const dividend = ocr.sectors.dividend.text;
  const divisor = ocr.sectors.divisor.text;
  const quotient = ocr.sectors.quotient.text;
  const parsed = parseCascadeRows(dividend, quotient, rows);

  if (!parsed.ok) {
    return {
      kind: 'INCONCLUSIVE',
      uncertainFields: ['cascata'],
      diagnostic: {
        status: 'LEITURA_INCONCLUSIVA',
        feedbackCode: 'CASCADE_STRUCTURE_UNCERTAIN',
        title: 'Auditoria inconclusiva',
        guidance: parsed.reason,
        recoveryAction: parsed.recoveryAction,
        divergenceStep: null,
        stepDiffs: []
      }
    };
  }

  const toProvenance = (
    reading: typeof ocr.sectors.dividend
  ): FieldProvenance => ({
    rawText: reading.text,
    confidence: reading.confidence,
    boxes: reading.digits.map((d) => d.bbox),
    modelVersion: ocr.modelVersion
  });

  return {
    kind: 'AUDITABLE',
    extracted: {
      hasChaveGeometry: true,
      dividend,
      divisor,
      quotient,
      finalRemainder: parsed.finalRemainder,
      cascadeSteps: parsed.steps,
      rawCascadeRows: parsed.rawRows,
      provenance: {
        pipelineVersion: artifact.pipelineVersion || PIPELINE_VERSION,
        modelVersion: ocr.modelVersion,
        preprocessingVersion: ocr.preprocessingVersion,
        dividend: toProvenance(ocr.sectors.dividend),
        divisor: toProvenance(ocr.sectors.divisor),
        quotient: toProvenance(ocr.sectors.quotient),
        cascadeRows: rows.map((row) => ({
          rawText: row.text,
          confidence: row.confidence,
          boxes: row.digits.map((d) => d.bbox),
          modelVersion: ocr.modelVersion
        }))
      }
    }
  };
}
