# Caderno Chave Lab

[![Deploy GitHub Pages](https://github.com/rubensvieirabda/caderno-chave-lab/actions/workflows/deploy.yml/badge.svg)](https://github.com/rubensvieirabda/caderno-chave-lab/actions/workflows/deploy.yml)
[![GitHub Pages](https://img.shields.io/badge/GitHub%20Pages-online-222222?logo=github&logoColor=white)](https://rubensvieirabda.github.io/caderno-chave-lab/)
[![Release](https://img.shields.io/badge/Release-v2.0.0-2563eb)](https://github.com/rubensvieirabda/caderno-chave-lab/releases/tag/v2.0.0)
[![Angular](https://img.shields.io/badge/Angular-22-DD0031?logo=angular&logoColor=white)](https://angular.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![OpenCV.js](https://img.shields.io/badge/OpenCV.js-4.12_WASM-5C3EE8?logo=opencv&logoColor=white)](https://opencv.org/)
[![ONNX Runtime Web](https://img.shields.io/badge/ONNX_Runtime-Web_WASM-005CED?logo=onnx&logoColor=white)](https://onnxruntime.ai/)
[![Tesseract.js](https://img.shields.io/badge/Tesseract.js-7_WASM_Offline-0f766e)](https://tesseract.projectnaptha.com/)
[![SQLite WASM](https://img.shields.io/badge/SQLite-sql.js_(WASM)-003B57?logo=sqlite&logoColor=white)](https://sql.js.org/)
[![Node](https://img.shields.io/badge/Node-24.x-339933?logo=node.js&logoColor=white)](.nvmrc)
[![WCAG 2.2 AA](https://img.shields.io/badge/Acessibilidade-WCAG_2.2_AA-15803d)](#acessibilidade-e-privacidade)

> Laboratório web **100% local-first** para praticar e auditar o algoritmo da divisão pelo **Método da Chave brasileiro**, construído em **Angular 22**, **OpenCV.js (WASM)**, conjunto OCR offline (**ONNX Runtime Web + Tesseract.js 7 WASM**) e catálogo determinístico em **SQLite (WASM)**.

**Aplicação online (GitHub Pages):** https://rubensvieirabda.github.io/caderno-chave-lab/

---

## O que há de novo na v2.0.0

- **Arquitetura Angular 22 + Tailwind CSS 4 + Angular Material/CDK + Spartan UI**, com roteamento compatível com subcaminho (`/caderno-chave-lab/`), tema claro/escuro e auditoria automatizada **WCAG 2.2 AA** via `axe-core`.
- **Splashscreen de inicialização limpa**: detecta trocas de versão e remove automaticamente Service Workers legados, `CacheStorage` antigo, IndexedDB e chaves antigas do app (preservando dados de outras aplicações na mesma origem — `ADR-004`).
- **Experiência interativa estilo Google Lens**: visor de câmera com retículo e foco, detecção automática de blocos com cantoneiras clicáveis, alças de recorte arrastáveis (`NW`/`NE`/`SW`/`SE`) + teclado acessível, feixe animado de varredura e inspeção interativa sobre a foto real com *overlays* SVG e *tooltips* por dígito.
- **Camada automática de pré-tratamento para fotos de caderno (`ENH`)**: distingue fotos manuscritas de capturas digitais limpas, equilibra iluminação irregular (`MORPH_CLOSE` + campo plano divisivo), atenua pautas coloridas pastel e arcos de destaque laranja/vermelhos, e adapta a limpeza de verso (*bleed-through*) para preservar grafite muito claro.
- **Pipeline OpenCV.js 4.12 + Ensemble OCR offline (`ONNX + Tesseract.js 7`)**:
  - Segmentação de folha que isola bordas externas (mesa, tecido, borracha, dedos, dobra de bloco) e funde a cascata completa até o resto `0`.
  - Calibração geométrica em `L` com correção de inclinação (`warpAffine`), remoção de pautas horizontais/inclinadas e passagem adaptativa de fallback sob sombras fortes.
  - Classificação local via `mnist-digits.onnx` (ONNX Runtime Web) + refinamento de setores e linhas incertas da cascata via **Tesseract.js 7 WASM offline** consumindo a máscara limpa `geom.cleaned` (com *zero-retention* imediato).
  - Prova real simbólica da identidade euclidiana via `mathjs`, diagnóstico provisório transparente e plano prático de escrita manual quando a auditoria fica em `LEITURA_INCONCLUSIVA`.
- **Paridade total CLI × Navegador**: `scripts/calibration-runner.mjs` executa o mesmo pipeline TypeScript + OpenCV + ONNX + Tesseract.js offline do navegador.
- **Pacotes estáticos verificáveis para dois destinos**: `dist/github-pages/` (GitHub Pages) e `dist/apache/` (servidor Apache com `.htaccess`), ambos com `SHA256SUMS`, `release-manifest.json` e bloqueio de arquivos sensíveis/pessoais.

---

## Como funciona a esteira pedagógica

1. **Catálogo (`/`)** — 28 exercícios estruturados em 7 níveis de complexidade carregados do SQLite determinístico (`public/data/caderno_chave.db`), com filtros por nível, busca e folha pautada A4 imprimível.
2. **Captura e Recorte (`#/exercicios/:id`)** — câmera do dispositivo (`getUserMedia`, priorizando câmera traseira no celular) ou envio/arraste de PNG/JPEG, com detecção automática de blocos e ajuste fino do ROI estilo Lente.
3. **Processamento em Web Worker** — validação de *Magic Bytes* (`CDR`), camada de caderno (`ENH`), OpenCV.js (`CV`/`ROI`/`VEC`), inferência `ONNX` + refinamento `Tesseract.js` (`OCR`) e descarte imediato dos buffers em memória (*zero-retention*).
4. **Calibração e Vetor** — inspeção visual em camadas (*Foto Original*, *Foto Tratada*, *Vetor + Lente*), setores da chave e leitura dígito a dígito.
5. **Diagnóstico Pedagógico e Histórico (`#/historico`)** — comparação determinística passo a passo em `BigInt` (sem ponto flutuante), similaridade estrutural, feedback contextual e persistência local apenas para leituras auditáveis e conclusivas (confiança `>= 78%`).

---

## Stack tecnológica

| Camada | Tecnologia |
|---|---|
| Frontend & UI | Angular 22 (`@angular/build`), Tailwind CSS 4, Angular Material/CDK, Spartan UI (`@spartan-ng/brain`), `@fontsource/fira-code` |
| Visão Computacional | OpenCV.js `4.12.0-release.1` (WASM local em Web Worker) |
| OCR Local (Offline) | ONNX Runtime Web `1.31.1` (`mnist-digits.onnx` MLP `784→128→10`) + Tesseract.js `7.0.0` (WASM + `@tesseract.js-data/eng` locais) |
| Motor Pedagógico | Aritmética inteira exata (`BigInt`) + validação euclidiana via `mathjs` |
| Dados & Sessão | SQLite via `sql.js` (WASM) determinístico + `localStorage` em escopo isolado + `luxon` |
| Testes & Qualidade | Vitest (`28` testes Angular/domínio/visão) · `node --test` (`37` testes legados/catálogo/modelo) · Playwright + `axe-core` (`4` suítes E2E + WCAG 2.2 AA) |
| Deploy & Empacotamento | GitHub Actions → GitHub Pages (`dist/github-pages/`) e artefato Apache (`dist/apache/` com `.htaccess`) |

---

## Como rodar localmente

Requisitos: **Node 24+** (`.nvmrc`).

```bash
nvm use
npm ci
npm run typecheck      # TypeScript (app + specs)
npm test               # Vitest (28 testes) + Node legacy/catálogo/modelo (37 testes)
npm run dev            # servidor Angular de desenvolvimento
```

### Build de produção, verificação e E2E

```bash
npm run build:pages    # prepara assets + ng build (pages) + dist/github-pages/
npm run build:apache   # prepara assets + ng build (apache) + dist/apache/ + .htaccess
npm run build:all      # gera ambos os destinos
npm run verify         # verifica SHA-256 do modelo ONNX e allowlist dos pacotes dist/
npm run e2e            # suíte Playwright E2E + WCAG 2.2 AA sobre dist/github-pages/
```

### Calibragem local por linha de comando (opcional)

```bash
npm run calibrate -- caminho/para/foto.jpg
# ou sem Tesseract (somente OpenCV + ONNX):
npm run calibrate -- caminho/para/foto.jpg --no-tesseract
```

> Fotos pessoais de teste devem ficar em `prints-calibragem/` (ignorado pelo `.gitignore` e bloqueado pelo empacotador em `dist/`).

---

## Estrutura do repositório

```text
.
├── .github/workflows/
│   ├── ci.yml                     # CI de PR (Conventional Commits, typecheck, testes, builds, E2E)
│   └── deploy.yml                 # Build + E2E + deploy automático no GitHub Pages (branch main)
├── content/catalog.json           # Fonte única de verdade (7 níveis, 28 questões, feedbacks)
├── deploy/apache/.htaccess        # Configuração Apache (SPA + MIME WASM/ONNX/GZ + headers)
├── docs/
│   ├── MANUAL-MANUTENCAO.md       # Guia operacional, builds, calibragem e troubleshooting
│   ├── RELATORIO-TESTES-2026-12-08.md # Benchmark em 14 fotos reais (Rodadas 1 e 2)
│   ├── ISSUES.md                  # Backlog técnico rastreado (ISS-001..ISS-009)
│   ├── BASELINE-REPRODUCAO-ETAPA-0.md
│   └── adr/                       # Decisões arquiteturais (ADR-001 a ADR-004)
├── ml/                            # Scripts de treino MNIST e fixtures de referência (fora do build)
├── models/
│   ├── MODEL_CARD.md              # Proveniência, SHA-256, acurácia e limitações do modelo ONNX
│   └── mnist-digits.onnx.sha256   # Hash conferido em todo build e no CI
├── public/models/                 # Modelo ONNX versionado
├── scripts/
│   ├── seed-db.mjs                # Gera public/data/caderno_chave.db (determinístico)
│   ├── copy-ocr-assets.mjs        # Copia ORT, OpenCV.js e Tesseract.js WASM para public/vendor/
│   ├── package-targets.mjs        # Empacota e valida dist/github-pages/ e dist/apache/
│   ├── calibration-runner.mjs     # Calibrador CLI com paridade OpenCV + ONNX + Tesseract.js
│   ├── png-decoder.mjs            # Decoder/Encoder PNG puro em Node.js
│   ├── verify-model.mjs           # Validação de integridade SHA-256 do modelo ONNX
│   └── verify-repro.mjs           # Prova de reprodutibilidade entre builds consecutivos
├── src/app/
│   ├── core/                      # Splashscreen e limpeza de versões/caches anteriores
│   ├── domain/                    # Motor BigInt da chave, parser de cascata e política de auditoria
│   ├── vision/                    # ink-blocks, notebook-enhancer, opencv-pipeline, tesseract-fusion, worker
│   ├── data/                      # CatalogService (SQLite WASM) e SessionStoreService
│   ├── pages/                     # Catálogo, Exercício, Histórico, Configurações
│   └── ui/                        # Captura Lens, Visor Vetorial, Diagnóstico, Folha A4, Diálogo
└── tests/                         # Testes legados (catálogo/OCR/calibragem) e Playwright E2E
```

---

## Acessibilidade e privacidade

- **100% local e sem CDNs**: nenhum arquivo, foto ou inferência sai do dispositivo do usuário; todas as bibliotecas WASM (`sql.js`, `onnxruntime-web`, `opencv.js`, `tesseract.js` + `eng.traineddata.gz`) e fontes (`@fontsource/fira-code`) são servidas localmente pelo próprio pacote.
- **Zero-retention de imagens**: buffers de entrada (`rawBytes`, `rgba`), buffers intermediários do OpenCV e a máscara temporária do Tesseract são zerados (`.fill(0)`) imediatamente após a conclusão do processamento.
- **Auditoria transparente (`ADR-002`)**: o gabarito nunca sobrescreve ou contamina a leitura do OCR; resultados abaixo de `78%` ficam retidos em `LEITURA_INCONCLUSIVA` e fora do histórico oficial.
- **Acessibilidade WCAG 2.2 AA**: navegação por teclado (incluindo ajuste de recorte ROI por setas), anúncios ARIA (`LiveAnnouncer`), contraste verificado em temas claro e escuro via `@axe-core/playwright`.

---

## Deploy e publicação

- **GitHub Pages:** automático no `push` para `main` via [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) (publica `dist/github-pages/` sob `/caderno-chave-lab/`).
- **Servidor Apache / subpasta própria:** gere `npm run build:apache` e publique o conteúdo de `dist/apache/` (já inclui `.htaccess`, `SHA256SUMS` e `release-manifest.json`).

---

## Documentação

- [Manual de Manutenção](docs/MANUAL-MANUTENCAO.md)
- [Model Card do OCR ONNX](models/MODEL_CARD.md)
- [Relatório de Testes em 14 Imagens Reais](docs/RELATORIO-TESTES-2026-12-08.md)
- [Backlog de Issues (ISS-001..ISS-009)](docs/ISSUES.md)
- [Decisões de Arquitetura (ADRs)](docs/adr/)

---

Feito para apoiar o aprendizado transparente do algoritmo da divisão.
