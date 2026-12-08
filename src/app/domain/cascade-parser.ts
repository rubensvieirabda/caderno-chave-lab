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
 * Suporta tanto o método longo com subtrações explícitas (`2 * quociente` linhas)
 * quanto o método breve com subtração mental (`quociente` linhas).
 */
export function parseCascadeRows(
  dividend: string,
  quotient: string,
  rows: CascadeRowReading[]
): CascadeParseResult {
  const firstLength = dividend.length - quotient.length + 1;
  const isExplicitMode = rows.length === quotient.length * 2;
  const isShortMode = rows.length === quotient.length;

  if (firstLength < 1 || (!isExplicitMode && !isShortMode)) {
    return {
      ok: false,
      reason: 'As linhas da cascata não puderam ser confirmadas pela foto.',
      recoveryAction: 'ajustar_recorte'
    };
  }

  const cascadeSteps: ExtractedCascadeStep[] = [];
  let partialDividend = dividend.slice(0, firstLength);

  for (let i = 0; i < quotient.length; i++) {
    const subtractedProduct = isExplicitMode ? rows[i * 2].text : '';
    const nextRow = isExplicitMode ? rows[i * 2 + 1].text : rows[i].text;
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
