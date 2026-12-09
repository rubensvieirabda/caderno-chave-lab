import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DIST_PAGES = path.join(ROOT, 'dist', 'github-pages');
const IMG_001 = path.join(ROOT, 'prints-calibragem', '001.jpeg');
const IMG_F3_1 = path.join(ROOT, 'prints-calibragem', 'folha3-erro-repetido', 'calculo-correto-1.jpeg');
const IMG_F3_2 = path.join(ROOT, 'prints-calibragem', 'folha3-erro-repetido', 'calculo-correto-2.png');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
  '.gz': 'application/gzip',
  '.db': 'application/octet-stream',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
};

function startSubpathServer(rootDir: string, basePrefix = '/caderno-chave-lab/') {
  return new Promise<{ server: http.Server; port: number }>((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (!urlPath.startsWith(basePrefix)) {
        res.statusCode = 404;
        res.end('Not found');
        return;
      }
      let rel = urlPath.slice(basePrefix.length);
      if (!rel || rel.endsWith('/')) rel += 'index.html';
      const safePath = path.normalize(path.join(rootDir, rel));
      if (!safePath.startsWith(rootDir) || !fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
        res.statusCode = 404;
        res.end('Not found');
        return;
      }
      const ext = path.extname(safePath).toLowerCase();
      res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
      res.end(fs.readFileSync(safePath));
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: typeof addr === 'object' && addr ? addr.port : 4173 });
    });
  });
}

function makeWhitePngBuffer(width = 160, height = 160): Buffer {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const raw = Buffer.alloc(height * (1 + width * 3), 255);
  for (let y = 0; y < height; y++) raw[y * (1 + width * 3)] = 0;
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

test.describe('Fluxo completo E2E, OCR real, privacidade e WCAG 2.2 AA', () => {
  let server: http.Server;
  let baseUrl: string;

  test.beforeAll(async () => {
    const started = await startSubpathServer(DIST_PAGES);
    server = started.server;
    baseUrl = `http://127.0.0.1:${started.port}/caderno-chave-lab/`;
  });

  test.afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  test('carrega 28 questões SQLite, audita WCAG 2.2 AA em claro/escuro e valida desktop/mobile sem overflow', async ({
    page
  }) => {
    const externalRequests: string[] = [];
    page.on('request', (req) => {
      const url = req.url();
      if (!url.startsWith('http://127.0.0.1:') && !url.startsWith('data:') && !url.startsWith('blob:')) {
        externalRequests.push(url);
      }
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await expect(page.locator('[data-testid^="question-card-"]')).toHaveCount(28);

    // WCAG 2.2 AA no catálogo (tema claro)
    const axeCatalogLight = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axeCatalogLight.violations).toEqual([]);

    // Filtro por nível e busca
    await page.getByTestId('level-filter-3').click();
    await expect(page.getByTestId('question-card-N3-Q01')).toBeVisible();

    // Tema escuro + checagem WCAG no histórico e configurações
    await page.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await expect(page.getByTestId('theme-toggle')).toHaveCSS('background-color', 'rgb(22, 27, 34)');
    const axeCatalogDark = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axeCatalogDark.violations).toEqual([]);

    await page.goto(`${baseUrl}#/historico`, { waitUntil: 'networkidle' });
    const axeHistory = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axeHistory.violations).toEqual([]);

    await page.goto(`${baseUrl}#/configuracoes`, { waitUntil: 'networkidle' });
    const axeSettings = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axeSettings.violations).toEqual([]);

    // Viewport mobile sem barra horizontal
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${baseUrl}#/exercicios/N1-Q01`, { waitUntil: 'networkidle' });
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(hasOverflow).toBe(false);

    const axeExercise = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axeExercise.violations).toEqual([]);

    expect(externalRequests).toEqual([]);
  });

  test('rejeita magic bytes adulterados, folha em branco e preserva dados de outros apps ao limpar', async ({
    page
  }) => {
    await page.goto(`${baseUrl}#/exercicios/N1-Q01`, { waitUntil: 'networkidle' });

    // Prepara chave externa em localStorage para garantir limpeza em escopo estrito
    await page.evaluate(() => {
      localStorage.setItem('other_app::state', 'preservar');
    });

    // 1. SVG disfarçado de PNG bloqueado pelos Magic Bytes
    await page.getByTestId('file-input').setInputFiles({
      name: 'falso.png',
      mimeType: 'image/png',
      buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'utf8')
    });
    await expect(page.getByTestId('capture-error')).toBeVisible();

    // 2. Folha em branco válida -> LEITURA_INCONCLUSIVA e não salva no histórico
    await page.getByTestId('file-input').setInputFiles({
      name: 'branco.png',
      mimeType: 'image/png',
      buffer: makeWhitePngBuffer(180, 180)
    });
    await expect(page.getByTestId('roi-editor')).toBeVisible();

    // Ajuste por teclado no canvas de recorte ROI
    const canvas = page.locator('[data-testid="roi-editor"] canvas');
    await canvas.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowDown');

    await page.getByTestId('audit-submit-btn').click();
    await expect(page.getByTestId('diagnostic-status-badge')).toHaveText('LEITURA_INCONCLUSIVA', {
      timeout: 45_000
    });
    await expect(page.getByTestId('diagnostic-not-saved-badge')).toBeVisible();

    // 3. Folha simulada gera PNG local e executa pipeline real no worker
    await page.getByRole('button', { name: '1. Captura e Recorte' }).click();
    await page.getByTestId('simulate-sheet-btn').click();
    await expect(page.getByTestId('roi-editor')).toBeVisible();
    await page.getByTestId('audit-submit-btn').click();
    await expect(page.getByTestId('diagnostic-panel')).toBeVisible({ timeout: 45_000 });

    // 4. Limpar dados deste dispositivo preserva chave de outra aplicação
    await page.goto(`${baseUrl}#/configuracoes`, { waitUntil: 'networkidle' });
    await page.getByTestId('settings-clear-trigger').click();
    await page.getByTestId('settings-clear-confirm').click();
    await expect(page.getByTestId('settings-feedback')).toBeVisible();

    const otherKey = await page.evaluate(() => localStorage.getItem('other_app::state'));
    expect(otherKey).toBe('preservar');
  });

  test('executa folha 3 (96 ÷ 3 = 32) e resubmissão 001 no navegador real com Worker OpenCV+ONNX', async ({
    page
  }) => {
    test.setTimeout(90_000);
    test.skip(
      !fs.existsSync(IMG_F3_1) || !fs.existsSync(IMG_F3_2) || !fs.existsSync(IMG_001),
      'Fotos reais locais em prints-calibragem ausentes.'
    );

    // Folha 3 — calculo-correto-1.jpeg e calculo-correto-2.png em N1-Q02
    await page.goto(`${baseUrl}#/exercicios/N1-Q02`, { waitUntil: 'networkidle' });
    for (const filePath of [IMG_F3_1, IMG_F3_2]) {
      const capBtn = page.getByRole('button', { name: '1. Captura e Recorte' });
      if (await capBtn.isVisible()) {
        await capBtn.click();
      }
      await page.getByTestId('file-input').setInputFiles(filePath);
      await expect(page.getByTestId('roi-editor')).toBeVisible();
      await page.getByTestId('audit-submit-btn').click();

      await page.getByTestId('diagnostic-panel').waitFor({ state: 'visible', timeout: 45_000 });
      const statusText = (await page.getByTestId('diagnostic-status-badge').innerText()).trim();
      const guidanceText = await page.getByTestId('diagnostic-guidance').innerText();
      expect(statusText, `${path.basename(filePath)} guidance: ${guidanceText}`).toBe('CHAVE_COMPLETA');
      await expect(page.getByTestId('diagnostic-saved-badge')).toContainText('Salvo localmente');

      // Confere visor vetorial SVG interativo na aba de calibração
      await page.getByRole('button', { name: '3. Calibração e Vetor' }).click();
      await expect(page.getByTestId('calibration-viewer')).toBeVisible();
    }

    // Re-submissão da mesma imagem (001: 84 ÷ 2) em N1-Q01 (correto) vs N1-Q02 (erro algorítmico)
    await page.goto(`${baseUrl}#/exercicios/N1-Q01`, { waitUntil: 'networkidle' });
    await page.getByTestId('file-input').setInputFiles(IMG_001);
    await page.getByTestId('audit-submit-btn').click();
    await expect(page.getByTestId('diagnostic-status-badge')).toHaveText('CHAVE_COMPLETA', {
      timeout: 45_000
    });

    await page.goto(`${baseUrl}#/exercicios/N1-Q02`, { waitUntil: 'networkidle' });
    await page.getByTestId('file-input').setInputFiles(IMG_001);
    await page.getByTestId('audit-submit-btn').click();
    await expect(page.getByTestId('diagnostic-status-badge')).toHaveText('ERRO_NO_ALGORITMO', {
      timeout: 45_000
    });

    // Verifica histórico populado
    await page.goto(`${baseUrl}#/historico`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('history-total-count')).toHaveText('4');
  });
});
