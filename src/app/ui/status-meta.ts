import type { DiagnosticStatus, QuestionMode } from '../domain/models';
import type { BadgeVariants } from './helm/hlm-badge.directive';

export interface StatusMeta {
  label: string;
  shortLabel: string;
  badgeVariant: BadgeVariants['variant'];
}

const STATUS_MAP: Record<DiagnosticStatus, StatusMeta> = {
  CHAVE_COMPLETA: {
    label: 'Chave completa',
    shortLabel: 'Chave completa',
    badgeVariant: 'success'
  },
  APROXIMACAO_METODO: {
    label: 'Aproximação no método',
    shortLabel: 'Aproximação',
    badgeVariant: 'warning'
  },
  RESULTADO_SEM_CHAVE: {
    label: 'Resultado sem chave',
    shortLabel: 'Sem chave',
    badgeVariant: 'warning'
  },
  ERRO_NO_ALGORITMO: {
    label: 'Erro no algoritmo',
    shortLabel: 'Erro algoritmo',
    badgeVariant: 'danger'
  },
  LEITURA_INCONCLUSIVA: {
    label: 'Leitura inconclusiva',
    shortLabel: 'Inconclusiva',
    badgeVariant: 'warning'
  },
  ESTRUTURA_SEM_SUPORTE: {
    label: 'Decimal (conferência manual)',
    shortLabel: 'Decimal',
    badgeVariant: 'neutral'
  },
  FALHA_TECNICA: {
    label: 'Falha técnica local',
    shortLabel: 'Falha técnica',
    badgeVariant: 'danger'
  }
};

const MODE_LABELS: Record<QuestionMode, { label: string; supportsOcr: boolean }> = {
  euclidean: { label: 'Euclidiana (OCR local)', supportsOcr: true },
  continue_decimal: { label: 'Continuação decimal', supportsOcr: false },
  decimal_dividend: { label: 'Dividendo decimal', supportsOcr: false },
  decimal_divisor: { label: 'Divisor decimal', supportsOcr: false }
};

export function getStatusMeta(status: DiagnosticStatus): StatusMeta {
  return STATUS_MAP[status];
}

export function getModeMeta(mode: QuestionMode): { label: string; supportsOcr: boolean } {
  return MODE_LABELS[mode];
}
