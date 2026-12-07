import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const functions = [
  'normalizeNumericToken', 'evaluateChaveAttempt',
  'validateCalibration', 'runDeterministicEvaluation'
].map(name => {
  const start = html.indexOf('      function ' + name + '(');
  const end = html.indexOf('\n      }', start);
  assert.ok(start >= 0 && end > start, name);
  return html.slice(start, end + '\n      }'.length);
}).join('\n');

function calibration({ simulated = false, canSave = true } = {}) {
  const fields = new Map();
  const writes = [];
  const rendered = [];
  const context = vm.createContext({
    appState: {
      activeQuestion: { id: 'N1-Q01' },
      activeTree: {
        expectedQuotient: '42', expectedRemainder: '0',
        originalDividend: '84', normDividend: '84',
        originalDivisor: '2', normDivisor: '2',
        steps: [
          { stepIndex: 1, partialDividend: '8', subtractedProduct: '8', partialRemainder: '0' },
          { stepIndex: 2, partialDividend: '4', subtractedProduct: '4', partialRemainder: '0' }
        ]
      },
      vectorArtifact: { roiLabel: 'Manual', polylines: [] },
      calibrationSimulated: simulated,
      cascadeDraft: []
    },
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
  field('cal-has-chave').checked = true;
  field('cal-dividend').value = '84';
  field('cal-divisor').value = '2';
  field('cal-quotient').value = '42';
  field('cal-remainder').value = '0';
  context.appState.cascadeDraft = [
    { partialDividend: '8', subtractedProduct: '8', partialRemainder: '0' },
    { partialDividend: '04', subtractedProduct: '4', partialRemainder: '0' }
  ];
  return { context, field, writes, rendered };
}

test('folha 002: campos vazios deixam a transcrição pendente e não geram tentativa', () => {
  const { context, field, writes, rendered } = calibration();
  field('cal-remainder').value = '';
  context.appState.cascadeDraft[0].partialRemainder = '';
  context.runDeterministicEvaluation();
  assert.match(field('cal-validation').textContent, /resto final/);
  field('cal-remainder').value = '0';
  context.runDeterministicEvaluation();
  assert.match(field('cal-validation').textContent, /passo 1/);
  assert.equal(writes.length, 0);
  assert.equal(rendered.length, 0);
});

test('folha 002: a transcrição com 04 e resto 0 é salva como chave completa', () => {
  const { context, writes, rendered } = calibration();
  context.runDeterministicEvaluation();
  assert.equal(rendered[0].status, 'CHAVE_COMPLETA');
  assert.equal(writes[0].attempts[0].extractedMath.cascadeSteps[1].partialDividend, '04');
  assert.equal(context.session.attempts.length, 1);
});

test('simulação e falha de gravação não entram no histórico da sessão', () => {
  const simulation = calibration({ simulated: true });
  simulation.context.runDeterministicEvaluation();
  assert.equal(simulation.writes.length, 0);
  assert.equal(simulation.rendered[0].status, 'CHAVE_COMPLETA');

  const failure = calibration({ canSave: false });
  failure.context.runDeterministicEvaluation();
  assert.equal(failure.context.session.attempts.length, 0);
  assert.match(failure.field('diag-saved-badge').textContent, /Falha/);
});
