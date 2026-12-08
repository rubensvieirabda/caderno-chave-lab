import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCalibration } from '../../scripts/calibration-runner.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const IMAGE = path.join(ROOT, 'prints-calibragem', '001.jpeg');
const INCLINED_IMAGE = path.join(ROOT, 'prints-calibragem', '002.jpeg');
const FOLHA3_1 = path.join(ROOT, 'prints-calibragem', 'folha3-erro-repetido', 'calculo-correto-1.jpeg');
const FOLHA3_2 = path.join(ROOT, 'prints-calibragem', 'folha3-erro-repetido', 'calculo-correto-2.png');
const Q_N1_Q01 = { id: 'N1-Q01', mode: 'euclidean', dividend: '84', divisor: '2' };
const Q_N1_Q02 = { id: 'N1-Q02', mode: 'euclidean', dividend: '96', divisor: '3' };
const skip = fs.existsSync(IMAGE)
  ? false
  : 'foto local prints-calibragem/001.jpeg ausente (imagem pessoal nao versionada)';

test('calibragem 001: ROI e chave em L em foto real de caderno', { skip }, async () => {
  const r = await runCalibration({ imagePath: IMAGE, silent: true });
  assert.ok(r, 'runner deve retornar relatorio com a imagem presente');

  // ROI: a conta inteira (84 / 2), nao um digito isolado nem a borda do caderno.
  assert.ok(r.blocks.length >= 1, 'deve detectar ao menos um bloco de tinta');
  assert.equal(r.selectedBlock.label, 'Bloco #1');
  assert.ok(r.selectedBlock.x >= 60 && r.selectedBlock.x <= 170, `x do ROI fora do esperado: ${r.selectedBlock.x}`);
  assert.ok(r.selectedBlock.y >= 140 && r.selectedBlock.y <= 260, `y do ROI fora do esperado: ${r.selectedBlock.y}`);
  assert.ok(r.selectedBlock.w >= 280 && r.selectedBlock.w <= 500, `w do ROI fora do esperado: ${r.selectedBlock.w}`);
  assert.ok(r.selectedBlock.h >= 200 && r.selectedBlock.h <= 400, `h do ROI fora do esperado: ${r.selectedBlock.h}`);
  assert.ok(r.roi.x <= 130, 'ROI deve comecar antes do primeiro digito da conta');
  assert.ok(r.roi.x + r.roi.w >= 480, 'ROI deve cobrir o lado direito da conta');
  assert.ok(r.roi.y <= 220, 'ROI deve comecar antes da chave');
  assert.ok(r.roi.y + r.roi.h >= 450, 'ROI deve cobrir a cascata inferior');

  // Pre-processamento: Otsu separa tinta de papel em luz comum.
  assert.ok(r.otsuThreshold >= 60 && r.otsuThreshold <= 210, `Otsu inesperado: ${r.otsuThreshold}`);
  assert.ok(r.cleanedInk >= 2000, `tinta limpa insuficiente: ${r.cleanedInk}`);

  // Chave: as duas hastes desenhadas devem ser encontradas.
  assert.equal(r.sectors.method, 'L-lines');
  assert.equal(r.sectors.chaveGeometryDetected, true);
  assert.ok(r.sectors.hLine, 'haste horizontal da chave nao encontrada');
  assert.ok(r.sectors.vLine, 'haste vertical da chave nao encontrada');

  const bbox = r.sectors.bbox;
  assert.ok(bbox, 'bbox de tinta nao calculada');
  const hRel = (r.sectors.hLine.y - bbox.y) / bbox.h;
  const vRel = (r.sectors.vLine.x - bbox.x) / bbox.w;
  assert.ok(hRel > 0.18 && hRel < 0.40, `altura relativa da haste H fora do esperado: ${hRel.toFixed(3)}`);
  assert.ok(vRel > 0.35 && vRel < 0.60, `posicao relativa da haste V fora do esperado: ${vRel.toFixed(3)}`);

  // Intersecao dentro dos limites conhecidos do caso 001 (ROI 408x296).
  assert.ok(r.sectors.splitX >= 170 && r.sectors.splitX <= 230, `splitX inesperado: ${r.sectors.splitX}`);
  assert.ok(r.sectors.splitY >= 70 && r.sectors.splitY <= 120, `splitY inesperado: ${r.sectors.splitY}`);

  // Os 4 setores precisam existir para a calibragem ser util.
  for (const [name, ink] of Object.entries(r.sectors.sectorInk)) {
    assert.ok(ink > 0, `setor ${name} ficou vazio`);
  }

  // OCR local: le a conta inteira da foto (84 / 2 = 42) sem digitacao manual.
  assert.equal(r.ocr.available, true, 'OCR local deveria estar disponivel com o modelo versionado');
  assert.equal(r.ocr.sectors.dividend.candidateCount, 2, 'dividendo deveria ter 2 digitos');
  assert.equal(r.ocr.sectors.divisor.candidateCount, 1, 'divisor deveria ter 1 digito');
  assert.equal(r.ocr.sectors.quotient.candidateCount, 2, 'quociente deveria ter 2 digitos');
  assert.equal(r.ocr.sectors.dividend.text, '84');
  assert.equal(r.ocr.sectors.divisor.text, '2');
  assert.equal(r.ocr.sectors.quotient.text, '42');
  assert.ok(
    r.ocr.sectors.quotient.confidence >= 0.78,
    `confianca do quociente abaixo do limiar: ${r.ocr.sectors.quotient.confidence}`
  );

  // Contrato de traceabilidade: o relatorio deve expor o metodo e a geometria.
  assert.equal(r.checks.chaveGeometryDetected, true);
  assert.equal(r.checks.methodIsLLines, true);
  assert.equal(Object.values(r.checks).every(Boolean), true, 'todos os checks do runner devem passar');
});

test('calibragem 002: le todos os campos da auditoria com a chave inclinada', {
  skip: fs.existsSync(INCLINED_IMAGE) ? false : 'foto local 002.jpeg ausente'
}, async () => {
  const result = await runCalibration({ imagePath: INCLINED_IMAGE, silent: true });
  assert.equal(result.sectors.method, 'L-lines');
  assert.equal(result.sectors.chaveGeometryDetected, true);
  assert.equal(result.ocr.available, true);
  for (const [name, expected] of Object.entries({ dividend: '84', divisor: '2', quotient: '42' })) {
    const reading = result.ocr.sectors[name];
    assert.equal(reading.text, expected, name);
    assert.ok(reading.confidence >= 0.78, `${name}: confiança ${reading.confidence}`);
  }
  assert.deepEqual(Array.from(result.ocr.cascadeRows, row => row.text), ['8', '04', '4', '0']);
  for (const row of result.ocr.cascadeRows) {
    assert.ok(row.confidence >= 0.78, `linha ${row.text}: confiança ${row.confidence}`);
  }
});

test('calibragem folha3: calculo-correto-1.jpeg e calculo-correto-2.png validam 96 / 3 = 32 com CHAVE_COMPLETA', {
  skip: fs.existsSync(FOLHA3_1) && fs.existsSync(FOLHA3_2)
    ? false
    : 'imagens locais de folha3 ausentes'
}, async () => {
  for (const imgPath of [FOLHA3_1, FOLHA3_2]) {
    const r = await runCalibration({ imagePath: imgPath, silent: true, question: Q_N1_Q02 });
    assert.equal(r.sectors.method, 'L-lines', path.basename(imgPath));
    assert.equal(r.sectors.chaveGeometryDetected, true, path.basename(imgPath));
    assert.equal(r.ocr.available, true, path.basename(imgPath));
    assert.equal(r.ocr.sectors.dividend.text, '96', path.basename(imgPath));
    assert.equal(r.ocr.sectors.divisor.text, '3', path.basename(imgPath));
    assert.equal(r.ocr.sectors.quotient.text, '32', path.basename(imgPath));
    assert.deepEqual(Array.from(r.ocr.cascadeRows, row => row.text), ['9', '06', '6', '0'], path.basename(imgPath));
    assert.ok(r.ocr.sectors.dividend.confidence >= 0.78);
    assert.ok(r.ocr.sectors.divisor.confidence >= 0.78);
    assert.ok(r.ocr.sectors.quotient.confidence >= 0.78);
    for (const row of r.ocr.cascadeRows) {
      assert.ok(row.confidence >= 0.78, `${path.basename(imgPath)} cascata ${row.text}: ${row.confidence}`);
    }
    assert.equal(r.audit?.kind, 'AUDITABLE', path.basename(imgPath));
    assert.equal(r.diagnostic?.status, 'CHAVE_COMPLETA', path.basename(imgPath));
  }
});

test('resubmissao entre exercicios distintos (N1-Q01 vs N1-Q02) preserva isolacao de diagnostico', {
  skip
}, async () => {
  const onMatch = await runCalibration({ imagePath: IMAGE, silent: true, question: Q_N1_Q01 });
  const onOther = await runCalibration({ imagePath: IMAGE, silent: true, question: Q_N1_Q02 });
  assert.equal(onMatch.diagnostic?.status, 'CHAVE_COMPLETA');
  assert.equal(onOther.diagnostic?.status, 'ERRO_NO_ALGORITMO');
});
