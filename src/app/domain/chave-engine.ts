import {
  addDependencies,
  bignumberDependencies,
  create,
  equalDependencies,
  multiplyDependencies
} from 'mathjs';
import type {
  DiagnosticResult,
  ExpectedChaveStep,
  ExpectedChaveTree,
  ExtractedChaveAttempt,
  QuestionMode,
  ReferenceVector,
  StepDiff
} from './models';

const math = create({
  bignumberDependencies,
  addDependencies,
  multiplyDependencies,
  equalDependencies
});

export const OCR_ACCEPT_CONFIDENCE = 0.78;
export const PIPELINE_VERSION = '2.1.0-angular-cv-tesseract';

/**
 * Verifica a prova real da divisão euclidiana (`divisor * quociente + resto = dividendo`)
 * com aritmética BigNumber exata via `mathjs`.
 */
export function verifyEuclideanIdentityWithMathJs(
  dividend: string,
  divisor: string,
  quotient: string,
  remainder: string
): boolean {
  try {
    const D = math.bignumber(dividend.replace(',', '.'));
    const d = math.bignumber(divisor.replace(',', '.'));
    const q = math.bignumber(quotient.replace(',', '.'));
    const r = math.bignumber((remainder || '0').replace(',', '.'));
    const lhs = math.add(math.multiply(d, q), r);
    return Boolean(math.equal(lhs, D));
  } catch {
    return false;
  }
}

function countDecimals(numStr: string): number {
  const parts = numStr.trim().split(',');
  return parts.length === 2 ? parts[1].length : 0;
}

function scaleDecimalString(numStr: string, places: number): string {
  const [intPart, fracPart = ''] = numStr.trim().replace(/\./g, '').split(',');
  const padded = fracPart.padEnd(places, '0');
  const combined = `${intPart}${padded}`.replace(/^0+(?=\d)/, '');
  return combined || '0';
}

function defaultReferenceVector(): ReferenceVector {
  return {
    chaveBracket: [
      [
        [0.52, 0.08],
        [0.52, 0.34]
      ],
      [
        [0.52, 0.34],
        [0.92, 0.34]
      ]
    ],
    sectors: {
      dividend: { x: 0.05, y: 0.08, w: 0.44, h: 0.24 },
      divisor: { x: 0.55, y: 0.08, w: 0.37, h: 0.24 },
      quotient: { x: 0.55, y: 0.38, w: 0.37, h: 0.24 },
      cascade: { x: 0.05, y: 0.36, w: 0.44, h: 0.58 }
    }
  };
}

function buildLeftLines(
  firstLineDividend: string,
  steps: ExpectedChaveStep[]
): string[] {
  const leftLines: string[] = [];
  const padLeft = (str: string, rightCol: number): string => {
    const spaces = Math.max(0, rightCol - str.length + 2);
    return ' '.repeat(spaces) + str;
  };

  leftLines.push(' ' + firstLineDividend);
  steps.forEach((st, i) => {
    const rightPos = st.alignCol;
    if (i > 0) {
      leftLines.push(padLeft(st.partialDividend, rightPos));
    }
    const subStr = '-' + st.subtractedProduct;
    leftLines.push(padLeft(subStr, rightPos));
    const barLen = Math.max(subStr.length, st.partialDividend.length);
    leftLines.push(padLeft('-'.repeat(barLen), rightPos));
    if (i === steps.length - 1) {
      leftLines.push(padLeft(st.partialRemainder, rightPos));
    }
  });

  return leftLines;
}

/**
 * Gera a árvore determinística oficial do Método da Chave brasileiro em
 * aritmética inteira exata (BigInt, sem ponto flutuante), mantendo paridade
 * integral com scripts/seed-db.mjs.
 */
export function buildBrazilianChaveTree(
  dividendDisplay: string,
  divisorDisplay: string,
  mode: QuestionMode
): ExpectedChaveTree {
  let workDividend = dividendDisplay.trim().replace(/\./g, '');
  let workDivisor = divisorDisplay.trim().replace(/\./g, '');
  let scaleFactor = 1;

  if (mode === 'decimal_divisor') {
    const maxDec = Math.max(countDecimals(workDividend), countDecimals(workDivisor));
    scaleFactor = 10 ** maxDec;
    workDividend = scaleDecimalString(workDividend, maxDec);
    workDivisor = scaleDecimalString(workDivisor, maxDec);
  }

  const divisorBig = BigInt(workDivisor);
  const [intDigitsStr, fracDigitsStr = ''] = workDividend.split(',');
  const cascadeSteps: ExpectedChaveStep[] = [];
  const quotientChars: string[] = [];
  let current = 0n;
  let started = false;
  let stepIndex = 0;

  // 1. Parte inteira
  for (let i = 0; i < intDigitsStr.length; i++) {
    const digit = BigInt(intDigitsStr[i]);
    current = current * 10n + digit;

    if (!started) {
      if (current < divisorBig && i < intDigitsStr.length - 1) {
        continue;
      }
      started = true;
    }

    const qDigit = current / divisorBig;
    const product = qDigit * divisorBig;
    const rem = current - product;
    const currentStepIdx = stepIndex++;

    quotientChars.push(qDigit.toString());
    cascadeSteps.push({
      stepIndex: currentStepIdx,
      partialDividend: current.toString(),
      quotientDigit: qDigit.toString(),
      subtractedProduct: product.toString(),
      partialRemainder: rem.toString(),
      broughtDownDigit: i === 0 ? null : intDigitsStr[i],
      isIntercalatedZero: qDigit === 0n && stepIndex > 1,
      crossedDecimal: false,
      isDecimalStep: false,
      alignCol: i
    });
    current = rem;
  }

  // 2. Parte fracionária do dividendo (Nível 6)
  if (fracDigitsStr.length > 0) {
    quotientChars.push(',');
    for (let i = 0; i < fracDigitsStr.length; i++) {
      const digit = BigInt(fracDigitsStr[i]);
      current = current * 10n + digit;
      const qDigit = current / divisorBig;
      const product = qDigit * divisorBig;
      const rem = current - product;

      quotientChars.push(qDigit.toString());
      cascadeSteps.push({
        stepIndex: stepIndex++,
        partialDividend: current.toString(),
        quotientDigit: qDigit.toString(),
        subtractedProduct: product.toString(),
        partialRemainder: rem.toString(),
        broughtDownDigit: fracDigitsStr[i],
        isIntercalatedZero: qDigit === 0n,
        crossedDecimal: i === 0,
        isDecimalStep: true,
        alignCol: intDigitsStr.length + i
      });
      current = rem;
    }
  }

  // 3. Continuação decimal por acréscimo de zeros (Nível 5)
  if (mode === 'continue_decimal' && current > 0n) {
    quotientChars.push(',');
    let guard = 0;
    while (current > 0n && guard < 4) {
      current = current * 10n;
      const qDigit = current / divisorBig;
      const product = qDigit * divisorBig;
      const rem = current - product;

      quotientChars.push(qDigit.toString());
      cascadeSteps.push({
        stepIndex: stepIndex++,
        partialDividend: current.toString(),
        quotientDigit: qDigit.toString(),
        subtractedProduct: product.toString(),
        partialRemainder: rem.toString(),
        broughtDownDigit: '0',
        isIntercalatedZero: qDigit === 0n,
        crossedDecimal: guard === 0,
        isDecimalStep: true,
        alignCol: intDigitsStr.length + fracDigitsStr.length + guard
      });
      current = rem;
      guard++;
    }
  }

  const expectedQuotient = quotientChars.join('');
  const expectedRemainder = current.toString();
  const hadDecimalInput = dividendDisplay.includes(',') || divisorDisplay.includes(',');
  const firstLineDividend = intDigitsStr + fracDigitsStr;

  const proof =
    current === 0n
      ? `${expectedQuotient} * ${divisorDisplay} = ${dividendDisplay}`
      : `${expectedQuotient} * ${divisorDisplay} + ${expectedRemainder} = ${dividendDisplay}`;

  return {
    originalDividend: dividendDisplay,
    originalDivisor: divisorDisplay,
    normalizedDividend: workDividend,
    normalizedDivisor: workDivisor,
    scaleFactor,
    hadDecimalInput,
    normalizationNote:
      mode === 'decimal_divisor' && scaleFactor > 1
        ? `[NORMALIZAÇÃO] Igualando casas decimais: ${dividendDisplay} : ${divisorDisplay} ==> ${workDividend} : ${workDivisor}`
        : '',
    expectedQuotient,
    expectedRemainder,
    isExact: current === 0n ? 1 : 0,
    steps: cascadeSteps,
    leftLines: buildLeftLines(firstLineDividend, cascadeSteps),
    proof,
    referenceVector: defaultReferenceVector()
  };
}

export function normalizeNumericToken(val: unknown): string {
  if (val === null || val === undefined) return '';
  const s = String(val).trim();
  if (!s) return '';
  if (s.includes(',')) {
    const parts = s.split(',');
    const intPart = (parts[0] || '0').replace(/^0+(?=\d)/, '') || '0';
    const decPart = (parts[1] || '').replace(/0+$/, '');
    return decPart ? `${intPart},${decPart}` : intPart;
  }
  return s.replace(/^0+(?=\d)/, '') || '0';
}

/**
 * Avalia deterministicamente a tentativa extraída da foto contra a árvore oficial.
 */
export function evaluateChaveAttempt(
  tree: ExpectedChaveTree,
  extracted: ExtractedChaveAttempt
): DiagnosticResult {
  const expQ = normalizeNumericToken(tree.expectedQuotient);
  const expR = normalizeNumericToken(tree.expectedRemainder);
  const gotQ = normalizeNumericToken(extracted.quotient);
  const gotR = normalizeNumericToken(extracted.finalRemainder);

  const quotientMatch = gotQ !== '' && gotQ === expQ;
  const remainderMatch = gotR !== '' && gotR === expR;
  const resultExact = quotientMatch && remainderMatch;

  // Peso 0.25: Geometria da chave em L presente
  const sGeometry = extracted.hasChaveGeometry ? 0.25 : 0.0;

  // Peso 0.15: Dividendo e divisor armados (aceita original ou normalizado)
  const gotDivid = normalizeNumericToken(extracted.dividend);
  const gotDivis = normalizeNumericToken(extracted.divisor);
  const dividMatch =
    gotDivid === normalizeNumericToken(tree.originalDividend) ||
    gotDivid === normalizeNumericToken(tree.normalizedDividend);
  const divisMatch =
    gotDivis === normalizeNumericToken(tree.originalDivisor) ||
    gotDivis === normalizeNumericToken(tree.normalizedDivisor);
  const sSetup = (dividMatch ? 0.075 : 0) + (divisMatch ? 0.075 : 0);

  // Peso 0.35: Sequência de dividendos e restos parciais na cascata
  // Peso 0.25: Subtrações explícitas (produtos subtraídos)
  const expSteps = tree.steps;
  const gotSteps = extracted.cascadeSteps || [];
  let cascadeCoreHits = 0;
  let explicitSubHits = 0;
  let divergenceStep: number | null = null;
  let divergenceReason = '';
  const stepDiffs: StepDiff[] = [];

  expSteps.forEach((expSt, idx) => {
    const humanStepNum = expSt.stepIndex + 1;
    const gotSt = gotSteps[idx];
    if (!gotSt) {
      stepDiffs.push({
        stepIndex: humanStepNum,
        state: 'MISSING',
        expected: expSt,
        got: null,
        note: 'Passo omitido na cascata.'
      });
      if (divergenceStep === null && !resultExact) {
        divergenceStep = humanStepNum;
        divergenceReason = `Faltou executar o passo ${humanStepNum} (dividendo parcial ${expSt.partialDividend}).`;
      }
      return;
    }

    const pdMatch =
      normalizeNumericToken(gotSt.partialDividend) === normalizeNumericToken(expSt.partialDividend);
    const prMatch =
      normalizeNumericToken(gotSt.partialRemainder) === normalizeNumericToken(expSt.partialRemainder);
    const subProvided = (gotSt.subtractedProduct || '').trim() !== '';
    const subMatch =
      subProvided &&
      normalizeNumericToken(gotSt.subtractedProduct) === normalizeNumericToken(expSt.subtractedProduct);

    if (pdMatch && prMatch) {
      cascadeCoreHits += 1;
    } else if (pdMatch || prMatch) {
      cascadeCoreHits += 0.4;
    }

    if (subMatch) {
      explicitSubHits += 1;
    }

    let stState: StepDiff['state'] = 'OK';
    let note = 'Passo aderente ao algoritmo oficial.';
    if (!pdMatch || !prMatch || (subProvided && !subMatch)) {
      stState = 'ERR';
      if (!pdMatch) {
        note = `Dividendo parcial esperado: ${expSt.partialDividend} (lido: ${gotSt.partialDividend || '--'}).`;
      } else if (subProvided && !subMatch) {
        note = `Produto subtraído esperado: ${expSt.subtractedProduct} (lido: ${gotSt.subtractedProduct}).`;
      } else {
        note = `Resto parcial esperado: ${expSt.partialRemainder} (lido: ${gotSt.partialRemainder || '--'}).`;
      }
      if (divergenceStep === null) {
        divergenceStep = humanStepNum;
        divergenceReason = `Divergência no passo ${humanStepNum}: ${note}`;
      }
    } else if (!subProvided) {
      stState = 'WARN';
      note = 'Subtração explícita omitida (estilo método curto).';
    }

    stepDiffs.push({
      stepIndex: humanStepNum,
      state: stState,
      expected: expSt,
      got: gotSt,
      note
    });
  });

  const stepCount = Math.max(1, expSteps.length);
  const sCascade = (cascadeCoreHits / stepCount) * 0.35;
  const sExplicitSub = (explicitSubHits / stepCount) * 0.25;
  const structuralSimilarity = Math.min(
    1,
    Math.max(0, Number((sGeometry + sSetup + sCascade + sExplicitSub).toFixed(3)))
  );

  let status: DiagnosticResult['status'] = 'ERRO_NO_ALGORITMO';
  let feedbackCode = 'ALGO_DIVERGENCE';
  let title = 'Erro detectado na execução do algoritmo';
  let guidance = '';

  if (!dividMatch || !divisMatch) {
    feedbackCode = 'OPERANDS_MISMATCH';
    title = 'A conta lida diverge do exercício';
    guidance = `A folha contém ${extracted.dividend} ÷ ${extracted.divisor} e o exercício selecionado pede ${tree.originalDividend} ÷ ${tree.originalDivisor}.`;
    divergenceStep = null;
  } else if (!resultExact || divergenceStep !== null) {
    status = 'ERRO_NO_ALGORITMO';
    feedbackCode = divergenceStep
      ? `DIVERGENCE_STEP_${divergenceStep}`
      : 'QUOTIENT_REMAINDER_MISMATCH';
    title = divergenceStep
      ? `Erro no Algoritmo :: Primeira divergência no Passo ${divergenceStep}`
      : 'Erro no Algoritmo :: Quociente ou resto divergente';
    guidance = divergenceReason
      ? `${divergenceReason} Resultado esperado: quociente ${tree.expectedQuotient} e resto ${tree.expectedRemainder}. Revise a tabuada do divisor ${tree.normalizedDivisor} e o transporte de dígitos nesse passo.`
      : `O quociente lido (${extracted.quotient || '--'}) ou resto (${extracted.finalRemainder || '--'}) diverge do gabarito oficial (Q=${tree.expectedQuotient}, R=${tree.expectedRemainder}).`;
  } else if (structuralSimilarity >= 0.85) {
    status = 'CHAVE_COMPLETA';
    feedbackCode = 'CHAVE_EXACT_MATCH';
    title = 'Domínio Validado :: Método da Chave Completo';
    guidance = `Resultado exato (Q=${tree.expectedQuotient}, R=${tree.expectedRemainder}) e estrutura completa da chave brasileira validada com similaridade S=${structuralSimilarity.toFixed(3)}.`;
    divergenceStep = null;
  } else if (structuralSimilarity >= 0.4) {
    status = 'APROXIMACAO_METODO';
    feedbackCode = 'METHOD_SHORT_OR_PARTIAL';
    title = 'Aproximação do Método :: Resultado correto, etapas parciais';
    guidance = `Seu raciocínio se aproximou do Método da Chave e chegou ao resultado exato (Q=${tree.expectedQuotient}, R=${tree.expectedRemainder}), mas com similaridade estrutural S=${structuralSimilarity.toFixed(3)}. Registre cada subtração abaixo do dividendo parcial para consolidar o algoritmo completo.`;
  } else {
    status = 'RESULTADO_SEM_CHAVE';
    feedbackCode = 'RESULT_WITHOUT_CHAVE';
    title = 'Alerta Metodológico :: Resultado igual, mas fora do Método da Chave';
    guidance = `O resultado final (Q=${tree.expectedQuotient}, R=${tree.expectedRemainder}) está correto, porém a estrutura submetida (S=${structuralSimilarity.toFixed(3)}) não segue o Método da Chave. Arme a operação com dividendo, divisor na chave em L, quociente e cascata de restos parciais.`;
  }

  return {
    status,
    feedbackCode,
    title,
    guidance,
    resultExact,
    quotientMatch,
    remainderMatch,
    structuralSimilarity,
    divergenceStep,
    breakdown: {
      sGeometry: Number(sGeometry.toFixed(3)),
      sSetup: Number(sSetup.toFixed(3)),
      sCascade: Number(sCascade.toFixed(3)),
      sExplicitSub: Number(sExplicitSub.toFixed(3))
    },
    stepDiffs
  };
}
