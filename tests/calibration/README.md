# Casos de Calibração

Esta pasta armazena metadados públicos e expectativas geométricas/numéricas de amostras reais usadas na calibração da visão computacional e do OCR local.

## Regras
- **Nunca** versionar fotos pessoais do caderno: as imagens brutas ficam exclusivamente em `prints-calibragem/` (ignorado pelo `.gitignore` e bloqueado pelo empacotador em `dist/`).
- Cada caso versionado fica em `tests/calibration/<id>.case.json` (sem imagem).
- A imagem nunca sai da máquina: o runner lê localmente, processa em memória e descarta os buffers.

## Runner compartilhado (`scripts/calibration-runner.mjs`)

`npm run calibrate` executa os **mesmos módulos TypeScript** usados pelo Web Worker Angular (`src/app/vision/ink-blocks.ts`, `notebook-enhancer.ts`, `opencv-pipeline.ts`, `tesseract-fusion.ts` e `src/app/domain/`), via OpenCV.js 4.12 + ONNX Runtime + Tesseract.js 7 offline:

- `npm run calibrate -- <caminho/para/foto.jpg>` (ou padrão `prints-calibragem/001.jpeg`).
- `npm run calibrate -- <caminho/para/foto.jpg> --no-tesseract` (executa apenas OpenCV + ONNX).
- Com a foto presente, imprime ROI selecionada, limiar, geometria em `L`, leitura OCR de dividendo/divisor/quociente/cascata e veredito `PASS`/`FAIL`.
- Sem a foto local (CI ou máquina limpa), os testes em `tests/calibration/vision.test.mjs` fazem *skip* seguro e encerram com código `0`.

## Casos registrados
- `001.case.json`: foto real de caderno pautado sob luz interna (`84 ÷ 2 = 42`, cascata `8 / 04 / 4 / 0`).
- `002.case.json`: foto real com chave inclinada (`84 ÷ 2 = 42`, deskew automático via `warpAffine`).
- `folha3.case.json`: regressão `96 ÷ 3 = 32` (`calculo-correto-1.jpeg` escuro/sombreado e `calculo-correto-2.png` claro/traço fino).
- Relatório estendido em 14 imagens reais: ver `docs/RELATORIO-TESTES-2026-12-08.md` e `docs/ISSUES.md`.
