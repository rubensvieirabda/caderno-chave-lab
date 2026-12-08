export type QuestionMode =
  | 'euclidean'
  | 'continue_decimal'
  | 'decimal_dividend'
  | 'decimal_divisor';

export interface LevelDefinition {
  id: number;
  slug: string;
  title: string;
  description: string;
  pedagogical_focus: string;
  order_index: number;
}

export interface QuestionDefinition {
  id: string;
  level_id: number;
  mode: QuestionMode;
  dividend: string;
  divisor: string;
  traps: string[];
  expectedQuotient?: string;
  expectedRemainder?: string;
  isExact?: boolean;
}

export interface FeedbackDefinition {
  code: string;
  severity: 'OK' | 'WARN' | 'ERR';
  title: string;
  guidance_template: string;
}

export interface ExpectedChaveStep {
  stepIndex: number;
  partialDividend: string;
  quotientDigit: string;
  subtractedProduct: string;
  partialRemainder: string;
  broughtDownDigit: string | null;
  isIntercalatedZero: boolean;
  crossedDecimal: boolean;
  isDecimalStep: boolean;
  alignCol: number;
}

export interface ReferenceVector {
  chaveBracket: number[][][];
  sectors: Record<'dividend' | 'divisor' | 'quotient' | 'cascade', { x: number; y: number; w: number; h: number }>;
}

export interface ExpectedChaveTree {
  originalDividend: string;
  originalDivisor: string;
  normalizedDividend: string;
  normalizedDivisor: string;
  scaleFactor: number;
  hadDecimalInput: boolean;
  normalizationNote: string;
  expectedQuotient: string;
  expectedRemainder: string;
  isExact: 0 | 1;
  steps: ExpectedChaveStep[];
  leftLines: string[];
  proof: string;
  referenceVector: ReferenceVector;
}

export interface BoundingBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OcrDigitReading {
  digit: number;
  confidence: number;
  bbox: BoundingBox;
}

export interface SectorOcrReading {
  rect: { x0: number; y0: number; x1: number; y1: number } | null;
  candidateCount: number;
  digits: OcrDigitReading[];
  text: string;
  confidence: number;
}

export interface CascadeRowReading {
  text: string;
  confidence: number;
  digits: OcrDigitReading[];
}

export interface OcrReading {
  available: boolean;
  reason?: string;
  model: string;
  modelVersion: string;
  preprocessingVersion: string;
  sectors: {
    dividend: SectorOcrReading;
    divisor: SectorOcrReading;
    quotient: SectorOcrReading;
    cascade: SectorOcrReading;
  };
  cascadeRows: CascadeRowReading[];
}

export interface SectorCalibration {
  splitX: number;
  splitY: number;
  chaveGeometryDetected: boolean;
  geometryConfidence?: number;
  counts: { dividend: number; divisor: number; quotient: number; cascade: number };
  sectorInk: { dividend: number; divisor: number; quotient: number; cascade: number };
  inkTotal: number;
  method: string;
  bbox: BoundingBox | null;
  hLine: { y: number; x0: number; x1: number; len: number; angleDeg?: number } | null;
  vLine: { x: number; y0: number; y1: number; len: number; angleDeg?: number } | null;
  splitNorm: { x: number; y: number };
}

export interface NotebookEnhancementReport {
  applied: boolean;
  detectedKind: 'notebook_photo' | 'clean_digital';
  illuminationSpread: number;
  medianPaperLuma: number;
  paperChroma: number;
  pastelLinePixelsSuppressed: number;
  stepsApplied: string[];
}

export interface VectorArtifact {
  roiLabel: string;
  width: number;
  height: number;
  polylines: number[][][];
  sectors: SectorCalibration;
  ocr: OcrReading;
  wipedBytesCount: number;
  otsuThreshold: number;
  rawVertices: number;
  rdpVertices: number;
  pipelineVersion?: string;
  enhancement?: NotebookEnhancementReport;
  technicalError?: string;
}

export interface ExtractedCascadeStep {
  partialDividend: string;
  subtractedProduct: string;
  partialRemainder: string;
}

export interface FieldProvenance {
  rawText: string;
  confidence: number;
  boxes: BoundingBox[];
  modelVersion: string;
}

export interface ExtractedChaveAttempt {
  hasChaveGeometry: boolean;
  dividend: string;
  divisor: string;
  quotient: string;
  finalRemainder: string;
  cascadeSteps: ExtractedCascadeStep[];
  rawCascadeRows?: string[];
  provenance?: {
    pipelineVersion: string;
    modelVersion: string;
    preprocessingVersion: string;
    dividend: FieldProvenance;
    divisor: FieldProvenance;
    quotient: FieldProvenance;
    cascadeRows: FieldProvenance[];
  };
}

export type DiagnosticStatus =
  | 'CHAVE_COMPLETA'
  | 'APROXIMACAO_METODO'
  | 'RESULTADO_SEM_CHAVE'
  | 'ERRO_NO_ALGORITMO'
  | 'LEITURA_INCONCLUSIVA'
  | 'ESTRUTURA_SEM_SUPORTE'
  | 'FALHA_TECNICA';

export type AuditableStatus =
  | 'CHAVE_COMPLETA'
  | 'APROXIMACAO_METODO'
  | 'RESULTADO_SEM_CHAVE'
  | 'ERRO_NO_ALGORITMO';

export interface StepDiff {
  stepIndex: number;
  state: 'OK' | 'WARN' | 'ERR' | 'MISSING';
  expected: ExpectedChaveStep;
  got: ExtractedCascadeStep | null;
  note: string;
}

export interface DiagnosticResult {
  status: DiagnosticStatus;
  feedbackCode: string;
  title: string;
  guidance: string;
  recoveryAction?: 'ajustar_recorte' | 'melhorar_luz' | 'nova_foto' | 'tentar_novamente' | 'usar_decimal_manual';
  resultExact?: boolean;
  quotientMatch?: boolean;
  remainderMatch?: boolean;
  structuralSimilarity?: number;
  divergenceStep: number | null;
  breakdown?: {
    sGeometry: number;
    sSetup: number;
    sCascade: number;
    sExplicitSub: number;
  };
  stepDiffs: StepDiff[];
}

export type AuditDecision =
  | {
      kind: 'AUDITABLE';
      extracted: ExtractedChaveAttempt;
    }
  | {
      kind: 'INCONCLUSIVE' | 'UNSUPPORTED_STRUCTURE' | 'TECHNICAL_FAILURE';
      diagnostic: DiagnosticResult;
      uncertainFields: string[];
      provisionalExtracted?: ExtractedChaveAttempt;
      provisionalDiagnostic?: DiagnosticResult;
      handwritingPlan?: string[];
    };

export interface AttemptRecord {
  attemptId: string;
  sessionToken: string;
  questionId: string;
  status: AuditableStatus;
  structuralSimilarity: number;
  divergenceStep: number | null;
  feedbackCode: string;
  quadrantSelected: string;
  extractedMath: ExtractedChaveAttempt;
  vectorPaths: number[][][];
  pipelineVersion?: string;
  createdAt: string;
}

export interface SessionData {
  schemaVersion: 1;
  sessionToken: string;
  createdAt: string;
  attempts: AttemptRecord[];
}
