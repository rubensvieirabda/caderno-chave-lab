import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DIST_PAGES = path.join(ROOT, 'dist', 'github-pages');

const MIME_TYPES = {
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

function startSubpathServer(rootDir, basePrefix = '/caderno-chave-lab/') {
  return new Promise((resolve) => {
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

test.describe('Smoke test sob /caderno-chave-lab/ (Etapa 1)', () => {
  let server;
  let baseUrl;

  test.beforeAll(async () => {
    const started = await startSubpathServer(DIST_PAGES);
    server = started.server;
    baseUrl = `http://127.0.0.1:${started.port}/caderno-chave-lab/`;
  });

  test.afterAll(async () => {
    await new Promise((resolve) => server?.close(resolve));
  });

  test('abre catálogo, diálogo Material, alterna tema e recarrega rota profunda com hash', async ({ page }) => {
    const externalRequests = [];
    page.on('request', (req) => {
      const url = req.url();
      if (!url.startsWith('http://127.0.0.1:') && !url.startsWith('data:') && !url.startsWith('blob:')) {
        externalRequests.push(url);
      }
    });

    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { name: /Catálogo de Exercícios/i })).toBeVisible();

    // Testa componente Angular Material (MatDialog) + foco
    await page.getByTestId('open-architecture-dialog').click();
    await expect(page.getByText('Processamento local e privacidade')).toBeVisible();
    await page.getByRole('button', { name: 'Fechar' }).click();

    // Testa alternância de tema e persistência
    await page.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveClass(/dark/);

    // Navega para /#/exercicios/N1-Q02 e testa recarregamento direto
    await page.getByTestId('link-n1-q02').waitFor({ state: 'visible' });
    await page.getByTestId('link-n1-q02').click();
    await expect(page).toHaveURL(/#\/exercicios\/N1-Q02$/);
    await expect(page.getByTestId('exercise-id')).toHaveText('N1-Q02');

    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByTestId('exercise-id')).toHaveText('N1-Q02');

    // Confere resposta 200 dos artefatos de runtime locais sob o subcaminho
    for (const asset of [
      'data/caderno_chave.db',
      'wasm/sql-wasm.wasm',
      'wasm/sql-wasm.js',
      'vendor/ort.wasm.min.js',
      'vendor/opencv.js',
      'vendor/tesseract/worker.min.js',
      'vendor/tesseract/eng.traineddata.gz',
      'models/mnist-digits.onnx'
    ]) {
      const res = await page.request.get(`${baseUrl}${asset}`);
      expect(res.status(), asset).toBe(200);
    }

    expect(externalRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
