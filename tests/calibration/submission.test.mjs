import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const functions = [
  'normalizeNumericToken', 'evaluateChaveAttempt',
  'readAuditEvidence', 'runDeterministicEvaluation'
].map(name => {
  const start = html.indexOf('      function ' + name + '(');
  const end = html.indexOf('\n      }', start);
  assert.ok(start >= 0 && end > start, name);
  return html.slice(start, end + '\n      }'.length);
}).join('\n');

function calibration({ canSave = true } = {}) {
  const fields = new Map();
  const writes = [];
  const rendered = [];
  const context = vm.createContext({
    appState: {
      activeQuestion: { id: 'N1-Q01', mode: 'euclidean' },
      activeTree: {
        expectedQuotient: '42', expectedRemainder: '0',
        originalDividend: '84', normDividend: '84',
        originalDivisor: '2', normDivisor: '2',
        steps: [
          { stepIndex: 1, partialDividend: '8', subtractedProduct: '8', partialRemainder: '0' },
          { stepIndex: 2, partialDividend: '4', subtractedProduct: '4', partialRemainder: '0' }
        ]
      },
      vectorArtifact: {
        roiLabel: 'Bloco #1', polylines: [],
        sectors: { chaveGeometryDetected: true },
        ocr: {
          available: true,
          sectors: {
            dividend: { text: '84', confidence: 0.95 },
            divisor: { text: '2', confidence: 0.95 },
            quotient: { text: '42', confidence: 0.95 }
          },
          cascadeRows: ['8', '04', '4', '0'].map(text => ({ text, confidence: 0.95 }))
        }
      }
    },
    OCR_ACCEPT_CONFIDENCE: 0.78,
    session: { sessionToken: 'test', attempts: [] },
    document: {
      getElementById(id) {
        if (!fields.has(id)) fields.set(id, { value: '', classList: { toggle() {} } });
        return fields.get(id);
      }
    },
    generateUuid: () => 'attempt',
    saveSession(next) {
      writes.push(next);
      return canSave;
    },
    updateHeader() {},
    renderDiagnosticStage(...args) { rendered.push(args.at(-1)); },
    goToStage() {}
  });
  vm.runInContext(functions, context);
  const field = id => context.document.getElementById(id);
  return { context, field, writes, rendered };
}

test('OCR incerto ou cascata incompleta gera diagnóstico inconclusivo fora do histórico', () => {
  const { context, writes, rendered } = calibration();
  const ocr = context.appState.vectorArtifact.ocr;
  ocr.sectors.dividend.confidence = 0.32;
  context.runDeterministicEvaluation();
  assert.match(rendered[0].guidance, /dividendo/);
  ocr.sectors.dividend.confidence = 0.95;
  ocr.cascadeRows.pop();
  context.runDeterministicEvaluation();
  assert.match(rendered[1].guidance, /cascata/);
  assert.equal(writes.length, 0);
  assert.equal(rendered[0].status, 'LEITURA_INCONCLUSIVA');
  assert.equal(rendered[1].status, 'LEITURA_INCONCLUSIVA');
});

test('uma leitura completa com 04 e resto 0 é auditada e salva sem formulário', () => {
  const { context, writes, rendered } = calibration();
  context.runDeterministicEvaluation();
  assert.equal(rendered[0].status, 'CHAVE_COMPLETA');
  assert.equal(writes[0].attempts[0].extractedMath.cascadeSteps[1].partialDividend, '04');
  assert.equal(context.session.attempts.length, 1);
});

test('falha de gravação não entra no histórico da sessão', () => {
  const failure = calibration({ canSave: false });
  failure.context.runDeterministicEvaluation();
  assert.equal(failure.context.session.attempts.length, 0);
  assert.match(failure.field('diag-saved-badge').textContent, /Falha/);
});
