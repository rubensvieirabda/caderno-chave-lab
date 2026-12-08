import { parseCascadeRows } from './cascade-parser';
import {
  OCR_ACCEPT_CONFIDENCE,
  PIPELINE_VERSION,
  buildBrazilianChaveTree,
  evaluateChaveAttempt
} from './chave-engine';
import type {
  AuditDecision,
  DiagnosticResult,
  ExtractedChaveAttempt,
  FieldProvenance,
  QuestionDefinition,
  VectorArtifact
} from './models';

function isReadingConfident(reading: { text?: string; confidence?: number } | undefined): boolean {
  return /^\d+$/.test(reading?.text || '') && (reading?.confidence ?? 0) >= OCR_ACCEPT_CONFIDENCE;
}

const DIGIT_WRITING_TIPS: Record<number, string> = {
  0: 'feche bem o contorno oval do 0 para não parecer um 6 aberto ou C',
  1: 'mantenha a haste do 1 bem nítida (se usar gancho superior, evite barra horizontal longa para não confundir com 7)',
  2: 'deixe a curva superior e a base horizontal do 2 bem marcadas',
  3: 'marque os dois arcos do 3 sem fechar o lado esquerdo',
  4: 'feche ou deixe claros o ângulo e a haste vertical do 4 sem encostar no dígito vizinho',
  5: 'conecte o traço superior e a curva inferior do 5 com boa pressão da caneta',
  6: 'feche a alça inferior do 6 com folga em relação ao dígito ao lado',
  7: 'desenhe a barra superior reta e a haste inclinada do 7 sem cruzar traços extras',
  8: 'separe os dois laços do 8 para não parecer 0 ou 6',
  9: 'feche a bolinha superior do 9 com haste descendente limpa para não confundir com 4 ou 0'
};

function buildHandwritingPlan(artifact: VectorArtifact): string[] {
  const plan: string[] = [];
  if (!artifact.sectors.chaveGeometryDetected) {
    plan.push(
      'Reforce as duas hastes em L da chave (vertical e horizontal) com traço contínuo e afaste os números em ~0,5 cm das linhas da chave.'
    );
  }
  const ocr = artifact.ocr;
  if (!ocr?.available) {
    plan.push('Garanta formato PNG ou JPEG nítido e boa iluminação uniforme antes de reenviar.');
    return plan;
  }

  const checkSector = (
    label: string,
    reading: typeof ocr.sectors.dividend | undefined
  ): void => {
    if (!reading || reading.digits.length === 0) {
      plan.push(`${label}: nenhum dígito isolado foi detectado; ajuste o quadro azul (ROI) para enquadrar toda a região sem cortar bordas.`);
      return;
    }
    reading.digits.forEach((d, idx) => {
      if (d.confidence < OCR_ACCEPT_CONFIDENCE) {
        const pct = Math.round(d.confidence * 100);
        const digitTip = DIGIT_WRITING_TIPS[d.digit] || 'reforce o contraste e o espaçamento entre dígitos';
        plan.push(`${label} (dígito #${idx + 1} lido como "${d.digit}", ${pct}%): ${digitTip}.`);
      }
    });
  };

  checkSector('Dividendo', ocr.sectors.dividend);
  checkSector('Divisor', ocr.sectors.divisor);
  checkSector('Quociente', ocr.sectors.quotient);

  ocr.cascadeRows.forEach((row, idx) => {
    if (row.confidence < OCR_ACCEPT_CONFIDENCE) {
      const pct = Math.round(row.confidence * 100);
      plan.push(
        `Linha ${idx + 1} da cascata ("${row.text}", ${pct}%): alinhe os algarismos em colunas e evite que traços de subtração ("---" ou "-") toquem os números.`
      );
    }
  });

  if (plan.length === 0) {
    plan.push(
      'Confira se todas as linhas intermediárias da cascata e o resto final estão visíveis dentro do recorte.'
    );
  }
  return plan;
}

function tryProvisionalEvaluation(
  artifact: VectorArtifact,
  question: QuestionDefinition
): { extracted?: ExtractedChaveAttempt; diagnostic?: DiagnosticResult } {
  if (!artifact.sectors.chaveGeometryDetected || !artifact.ocr?.available) {
    return {};
  }
  const ocr = artifact.ocr;
  const dividend = ocr.sectors.dividend?.text || '';
  const divisor = ocr.sectors.divisor?.text || '';
  const quotient = ocr.sectors.quotient?.text || '';
  if (!/^\d+$/.test(dividend) || !/^\d+$/.test(divisor) || !/^\d+$/.test(quotient)) {
    return {};
  }
  const rows = ocr.cascadeRows || [];
  const parsed = parseCascadeRows(dividend, quotient, rows);
  if (!parsed.ok) {
    return {};
  }
  const extracted: ExtractedChaveAttempt = {
    hasChaveGeometry: true,
    dividend,
    divisor,
    quotient,
    finalRemainder: parsed.finalRemainder,
    cascadeSteps: parsed.steps,
    rawCascadeRows: parsed.rawRows
  };
  const tree = buildBrazilianChaveTree(question.dividend, question.divisor, question.mode);
  return {
    extracted,
    diagnostic: evaluateChaveAttempt(tree, extracted)
  };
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
      handwritingPlan: buildHandwritingPlan(artifact),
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
    const provisional = tryProvisionalEvaluation(artifact, question);
    return {
      kind: 'INCONCLUSIVE',
      uncertainFields: uncertain,
      provisionalExtracted: provisional.extracted,
      provisionalDiagnostic: provisional.diagnostic,
      handwritingPlan: buildHandwritingPlan(artifact),
      diagnostic: {
        status: 'LEITURA_INCONCLUSIVA',
        feedbackCode: 'OCR_LOW_CONFIDENCE',
        title: 'Auditoria inconclusiva (pré-leitura disponível)',
        guidance: `Leitura abaixo de 78% em: ${uncertain.join(', ')}. Veja abaixo a pré-análise algorítmica e o plano de melhoria da escrita manual e captura.`,
        recoveryAction: 'melhorar_luz',
        divergenceStep: null,
        stepDiffs: []
      }
    };
  }

  const rows = ocr.cascadeRows || [];
  if (!rows.every(isReadingConfident)) {
    const provisional = tryProvisionalEvaluation(artifact, question);
    return {
      kind: 'INCONCLUSIVE',
      uncertainFields: ['cascata'],
      provisionalExtracted: provisional.extracted,
      provisionalDiagnostic: provisional.diagnostic,
      handwritingPlan: buildHandwritingPlan(artifact),
      diagnostic: {
        status: 'LEITURA_INCONCLUSIVA',
        feedbackCode: 'CASCADE_LOW_CONFIDENCE',
        title: 'Auditoria inconclusiva (pré-leitura disponível)',
        guidance: 'Algum dígito da cascata ficou abaixo de 78% de confiança. Confira a pré-análise e as dicas de escrita/iluminação abaixo.',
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
      handwritingPlan: buildHandwritingPlan(artifact),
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
