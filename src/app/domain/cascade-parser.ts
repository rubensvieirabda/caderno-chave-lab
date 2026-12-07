import type { CascadeRowReading, ExtractedCascadeStep } from './models';

export type CascadeParseResult =
  | {
      ok: true;
      steps: ExtractedCascadeStep[];
      finalRemainder: string;
      rawRows: string[];
    }
  | {
      ok: false;
      reason: string;
      recoveryAction: 'ajustar_recorte' | 'melhorar_luz' | 'nova_foto';
    };

/**
 * Converte as linhas da cascata lidas pelo OCR (preservando tokens brutos como
 * "06" e "04") em passos estruturados da divisão pelo Método da Chave.
 */
export function parseCascadeRows(
  dividend: string,
  quotient: string,
  rows: CascadeRowReading[]
): CascadeParseResult {
  const firstLength = dividend.length - quotient.length + 1;
  if (firstLength < 1 || rows.length !== quotient.length * 2) {
    return {
      ok: false,
      reason: 'As linhas da cascata não puderam ser confirmadas pela foto.',
      recoveryAction: 'ajustar_recorte'
    };
  }

  const cascadeSteps: ExtractedCascadeStep[] = [];
  let partialDividend = dividend.slice(0, firstLength);

  for (let i = 0; i < quotient.length; i++) {
    const subtractedProduct = rows[i * 2].text;
    const nextRow = rows[i * 2 + 1].text;
    const isLast = i === quotient.length - 1;

    if (!isLast && !nextRow.endsWith(dividend[firstLength + i])) {
      return {
        ok: false,
        reason: 'O dígito baixado na cascata ficou incerto.',
        recoveryAction: 'melhorar_luz'
      };
    }

    cascadeSteps.push({
      partialDividend,
      subtractedProduct,
      partialRemainder: isLast ? nextRow : nextRow.slice(0, -1) || '0'
    });
    partialDividend = nextRow;
  }

  return {
    ok: true,
    steps: cascadeSteps,
    finalRemainder: rows[rows.length - 1].text,
    rawRows: rows.map((r) => r.text)
  };
}
