# Manual de Manutenção — Caderno Chave Lab

Este manual permite reproduzir o ambiente de desenvolvimento, validar o pipeline de visão computacional e OCR, testar a aplicação localmente e publicar builds conferidos no GitHub Pages e em servidor Apache, sem depender de histórico de conversa ou assistentes externos.

> Documento vivo mantido junto ao código em `docs/`. Cada incremento aprovado deve atualizar as seções correspondentes aos comandos, caminhos ou comportamentos alterados.

---

## 1. Pré-requisitos e instalação

### Ambiente suportado

- **Node.js:** linha **24 LTS** (`.nvmrc` = `24`, mínimo `24.15.0` para Angular 22; também compatível com Node `>=26.0.0` conforme `engines` do Angular 22).
- **npm:** `10+` ou `11+` (sempre usar `npm ci` em ambiente limpo/CI).
- **Git** e **GitHub CLI (`gh`)** (opcional, para PRs e inspeção de runs).
- **Python 3** (opcional, apenas para scripts de treino em `ml/`, fora do build da aplicação web).
- **Navegadores de referência:** Chrome, Edge, Firefox e Safari (com ensaio manual de câmera em Android e iOS em contexto HTTPS).

### Instalação em máquina limpa (Linux / macOS / Windows)

1. Clone o repositório e entre no diretório do projeto:
   ```bash
   git clone https://github.com/rubensvieirabda/caderno-chave-lab.git
   cd caderno-chave-lab
   ```
   *(Se o workspace possuir o subdiretório `ccl/`, entre nele antes de executar os comandos.)*

2. Selecione a versão do Node indicada em `.nvmrc`:
   - Linux/macOS (`nvm`): `nvm use`
   - Windows (`nvm-windows` ou instalação direta): garanta `node -v` na linha 24 LTS (`>= 24.15.0`) ou compatível.

3. Instale as dependências exatamente como travadas no lockfile:
   ```bash
   npm ci
   ```
   - **Resultado esperado:** instalação limpa sem alteração de `package-lock.json`.
   - **Erro comum (`EENGINE`):** ocorre quando `.npmrc` tem `engine-strict=true` e a versão local do Node diverge do campo `engines.node` de `package.json`. Alinhe o Node com `.nvmrc`.

---

## 2. Comandos de trabalho (estado atual e evolução por etapa)

| Comando | Diretório | Resultado esperado | Observações / erros usuais |
| --- | --- | --- | --- |
| `npm test` | Raiz do projeto (`ccl/`) | Executa `pretest` (`prepare:assets`), a suíte Angular/Vitest (`ng test --watch=false`) e os testes de catálogo/modelo/calibração (`node --test`). | Sem fotos locais em `prints-calibragem/`, os testes de calibração real fazem *skip* seguro. |
| `npm run typecheck` | Raiz do projeto (`ccl/`) | Valida TypeScript estrito de `tsconfig.app.json` e `tsconfig.spec.json` sem emitir arquivos. | Erros de tipos em templates Angular aparecem aqui (`strictTemplates: true`). |
| `npm run dev` | Raiz do projeto (`ccl/`) | Prepara banco SQLite, WASM/ORT/OpenCV/Tesseract e inicia servidor Angular (`ng serve`). | Porta `4200` ocupada: encerre instâncias anteriores ou passe `--port`. |
| `npm run build:pages` | Raiz do projeto (`ccl/`) | Compila Angular com `baseHref=/caderno-chave-lab/` e gera `dist/github-pages/` validado por allowlist e `SHA256SUMS`. | Falha se `.htaccess`, `.map`, fotos ou extensões proibidas aparecerem no staging. |
| `npm run build:apache` | Raiz do projeto (`ccl/`) | Compila Angular e gera `dist/apache/` com `deploy/apache/.htaccess` e `SHA256SUMS`. | Valide também no servidor Apache com `apachectl -t` e cabeçalhos HTTP. |
| `npm run verify` | Raiz do projeto (`ccl/`) | Confere o SHA-256 do modelo ONNX e valida os diretórios empacotados (`dist/github-pages/` e `dist/apache/`). | Execute `npm run build:all` antes quando testar a árvore limpa. |
| `npm run verify:repro` | Raiz do projeto (`ccl/`) | Gera `dist/github-pages/` duas vezes consecutivas e exige `SHA256SUMS` idêntico entre ambos os builds. | Prova determinismo de build antes de cortes de release. |
| `npm run e2e:smoke` | Raiz do projeto (`ccl/`) | Executa smoke test Playwright sobre `dist/github-pages/` servido sob `/caderno-chave-lab/`. | Exige `npm run build:pages` prévio e binários do Playwright (`npx playwright install chromium`). |
| `npm run e2e` | Raiz do projeto (`ccl/`) | Executa toda a suíte Playwright (`smoke.spec.ts` + `app.spec.ts` com `@axe-core/playwright` WCAG 2.2 AA e Worker real). | Valida 28 questões, tema claro/escuro, mobile/desktop, folha 3 no navegador e limpeza em escopo. |
| `npm run calibrate` | Raiz do projeto (`ccl/`) | Executa o pipeline TypeScript compartilhado (`OpenCV.js/WASM` + `ONNX` + `Tesseract.js` offline) na foto local padrão (`001.jpeg`) ou caminho informado (`npm run calibrate -- <arquivo>`). | Suporta JPEG e PNG via `magic-bytes` e `scripts/png-decoder.mjs`; passe `--no-tesseract` para rodar apenas OpenCV + ONNX. |

---

## 3. Árvore do projeto e guias rápidos de alteração

- `content/catalog.json`: fonte única de verdade dos 7 níveis, 28 questões e códigos de feedback.
- `scripts/seed-db.mjs` e `scripts/schema.sql`: geram `public/data/caderno_chave.db` de forma determinística via `sql.js`.
- `models/MODEL_CARD.md` e `models/mnist-digits.onnx.sha256`: proveniência e integridade do modelo ONNX local.
- `tests/`: testes do motor da chave, segmentação, OCR e casos de calibração.
- `docs/adr/`: decisões de arquitetura (ADR-001 a ADR-004).
- `docs/BASELINE-REPRODUCAO-ETAPA-0.md`: linha de base histórica da v1, inventário de versões e reprodução da folha 3.
- `docs/RELATORIO-TESTES-2026-12-08.md` e `docs/ISSUES.md`: benchmark em 14 imagens reais e backlog técnico rastreado.

### Roteiros rápidos de alteração

1. **Alterar um exercício:** editar `content/catalog.json`, executar `npm run seed` e rodar `npm test` (paridade dos 28 exercícios).
2. **Alterar token visual ou componente Helm / Material:** editar os tokens compartilhados e componentes em `src/app/ui/` e validar contraste WCAG 2.2 AA (`npm run e2e`) e build de produção.
3. **Alterar regra de auditoria:** editar o domínio puro em `src/app/domain/`, cobrir com testes unitários positivos e negativos e verificar se não há alteração no contrato de exportação sem bump de versão.

---

## 4. Visão computacional, OCR, fixtures e reprodução de falhas

### Convenções de privacidade e armazenamento

- Fotos reais do caderno ficam exclusivamente em `prints-calibragem/` (ignorado pelo `.gitignore`) e **nunca** entram no bundle de produção (`dist/`).
- Metadados públicos de calibração (sem imagem) ficam em `tests/calibration/<id>.case.json`.
- Fixtures sintéticas ou com licença compatível (ex.: amostras MNIST em `tests/fixtures/mnist-digits.json`) podem ser versionadas para CI.
- O modelo ONNX (`public/models/mnist-digits.onnx`) é validado por SHA-256 antes de qualquer build (`scripts/verify-model.mjs`).
- O limiar mínimo de confiança do OCR (`0,78`) não deve ser reduzido sem bateria prévia de controles negativos medindo falsos aceites.

### Pipeline OpenCV.js/WASM + ONNX + Tesseract.js offline (v2.0.0)

- Os módulos reais executados pelo Web Worker em `src/app/vision/` (`magic-bytes.ts`, `ink-blocks.ts`, `notebook-enhancer.ts`, `opencv-runtime.ts`, `opencv-pipeline.ts`, `tesseract-fusion.ts`, `tesseract-ocr.service.ts`, `vision.worker.ts`) são os mesmos importados em Node via `scripts/calibration-runner.mjs`.
- Ativos copiados localmente para `public/vendor/` via `npm run copy:ocr`: runtime ONNX (`ort.wasm.min.js` e `.wasm`/`.mjs`), OpenCV.js `4.12.0-release.1` (`opencv.js`) e **Tesseract.js 7.0.0** (`public/vendor/tesseract/`: `worker.min.js`, núcleos WASM LSTM e `eng.traineddata.gz`), com zero acesso externo em runtime.
- `public/wasm/` recebe `sql-wasm.wasm` e `sql-wasm.js` via `npm run copy:wasm`.
- Interface Angular 22 (`src/app/features/`): catálogo filtrável com 28 questões, captura estilo Google Lens (arquivo/arrastar/câmera HTTPS/folha simulada/ROI por ponteiro e teclado), splashscreen de limpeza de versão (`src/app/core/startup-cleanup.ts`), progresso/cancelamento do Worker, visor vetorial SVG sobre foto real/tratada, diagnóstico passo a passo, molde A4 (`#print-molde-a4`), histórico e configurações de privacidade.
- `detectInkBlocks`: isola a folha de papel contra fundos externos, usa gradiente horizontal contra pautas grossas e funde iterativamente cabeçalho + cascata até o resto `0`.
- `enhanceNotebookPhotoWithOpenCv` (`ENH`): detecta fotos manuscritas de caderno/bloco, aplica equilíbrio de iluminação divisivo (`MORPH_CLOSE` + GaussianBlur), atenua pautas pastel e arcos de destaque coloridos e adapta o corte de *bleed-through* para preservar lápis grafite claro.
- `preprocessAndBinarizeWithOpenCv` + fallback `preprocessAdaptiveWithOpenCv`: binarização híbrida + remoção de pautas horizontais/inclinadas + calibração em `L` com `warpAffine`.
- `groupDigitComponents` + `renderDigit28` + `TesseractOcrService`: classifica via `mnist-digits.onnx` e aciona Tesseract.js 7 offline sobre a máscara limpa `geom.cleaned` (com refinamento linha a linha da cascata e proteção contra truncamento) sempre que algum setor/linha ficar abaixo de `0,78`.

### Como reproduzir e diagnosticar uma falha

1. Verifique primeiro se o arquivo de entrada é JPEG ou PNG válido (magic bytes em `src/app/vision/magic-bytes.ts`).
2. Execute `npm run calibrate -- <caminho>` e inspecione: tamanho de trabalho, ROI selecionada, limiar/binarização (`Otsu`), hastes `H`/`V` candidatas, `splitX`/`splitY`, recortes 28×28 e confiança por dígito.
3. Compare o resultado do runner Node com o processamento real no navegador compilado (diferenças de decodificação, escala ou recorte aparecem aí).
4. Consulte os casos registrados da folha 3 em `docs/BASELINE-REPRODUCAO-ETAPA-0.md` e `tests/calibration/folha3.case.json`.

---

## 5. Sessão local, esquema de dados e privacidade

- **Chaves no `localStorage`:**
  - `chave_lab::v1::session`: `{ schemaVersion: 1, sessionToken, createdAt, attempts[] }`.
  - `chave_lab::v1::theme`: `'light'` ou `'dark'`.
  - `chave_lab::v2::app_build`: carimbo da versão atual (`APP_BUILD_VERSION` em `src/app/core/startup-cleanup.ts`) usado pela splashscreen para limpar caches, Service Workers e estado antigo do app quando a versão muda.
- **Retenção zero de imagem:** fotos, bitmaps, Object URLs e buffers intermediários (`rawBytes`, `rgba`, `gray`, `binary`, `cleaned`, crops) são descartados/zerados ao concluir, cancelar ou falhar o processamento.
- **Limpeza em escopo:** a ação **Limpar dados deste dispositivo** (com opção prévia de exportar JSON) remove apenas as chaves conhecidas do Caderno Chave Lab, preservando chaves de outros apps na mesma origem.
- Resultados `LEITURA_INCONCLUSIVA` nunca são gravados no histórico da sessão.

---

## 6. Publicação e validação (GitHub Pages e Apache)

### Destino 1: GitHub Pages

- Build com `--base-href /caderno-chave-lab/` e roteamento com hash (`withHashLocation()`), garantindo recarregamento direto de URLs como `/caderno-chave-lab/#/exercicios/N1-Q02`.
- Pasta publicável gerada de forma limpa em `dist/github-pages/` apenas com ativos permitidos (HTML, JS, CSS, fontes, ícones, `.db`, `.onnx`, `.wasm` e manifesto de integridade).
- Publicação exclusivamente via `actions/upload-pages-artifact` + `actions/deploy-pages` após aprovação humana ligada ao SHA do commit e digest do pacote.

### Destino 2: Apache HTTP Server

- Modelo versionado em `deploy/apache/.htaccess` (criado na Etapa 1), incluído apenas no pacote Apache.
- Módulos necessários no VirtualHost HTTPS: `mod_dir`, `mod_mime`, `mod_headers` e `AllowOverrideList` autorizando as diretivas usadas.
- **Validação obrigatória antes de liberar:**
  1. Copie `dist/apache/` para o DocumentRoot ou subdiretório `/caderno-chave-lab/` do VirtualHost HTTPS.
  2. Rode `apachectl -t` sem erros de sintaxe.
  3. Valide os cabeçalhos e tipos MIME com `curl -sI`:
     - HTML principal retorna `Cache-Control: no-cache`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin` e `Permissions-Policy: camera=(self)`.
     - Assets com hash retornam `Cache-Control: public, max-age=31536000, immutable`.
     - Arquivos `.wasm` e `.mjs` servidos com `application/wasm` e `text/javascript`.
     - Asset inexistente retorna HTTP `404` real.
  4. Confirme no navegador em HTTPS que o Web Worker, OpenCV.js/WASM, ONNX Runtime Web e câmera (`getUserMedia` com `facingMode: environment`) funcionam e param ao sair do exercício.

### Rollback

- Manter arquivado o pacote aprovado anterior com seu SHA-256 (`SHA256SUMS`).
- Em caso de regressão após publicação, republicar o artefato aprovado anterior (sem rebuild) e validar HTTP 200, versão exibida e compatibilidade de sessão local.

---

## 7. Fluxo de versionamento, commits e PRs

- **SemVer 2.0.0:** `PATCH` para correções compatíveis, `MINOR` para novas capacidades compatíveis, `MAJOR` para quebras de contrato (URLs, JSON exportado ou schema persistido). Tags de release no formato `vMAJOR.MINOR.PATCH`.
- **Conventional Commits 1.0.0:** `tipo(escopo): descrição` (ex.: `feat(vision): integrar OpenCV ao worker`, `fix(ocr): reconhecer a cascata da folha 3`, `docs(manual): descrever rollback`).
- **PRs:** usar `.github/pull_request_template.md`, citando os IDs do plano (`R1`–`R9`, `Etapa 0`–`Etapa 5`, `ADR-001`–`ADR-004`). Merge na `main` somente após revisão humana e checks verdes.

---

## 8. Exercícios de manutenção e homologação (Etapa 5)

*(Roteiro reproduzível para validação independente em máquina limpa antes do corte na `main`.)*

1. **Alterar/inspecionar exercício no catálogo:** editar ou validar uma questão em `content/catalog.json`, executar `npm run seed` e rodar `npm test` (garantindo paridade entre `catalog.json`, `public/data/caderno_chave.db` e o motor BigInt).
2. **Reproduzir a folha 3 em Node e no navegador:** com fotos em `prints-calibragem/`, executar `npm run calibrate -- prints-calibragem/folha3-erro-repetido/calculo-correto-1.jpeg`, `npm run calibrate -- prints-calibragem/folha3-erro-repetido/calculo-correto-2.png` e `npm run e2e`, confirmando `96 ÷ 3 = 32`, cascata `9 / 06 / 6 / 0` e status `CHAVE_COMPLETA` no fluxo completo E2E.
3. **Gerar e conferir pacotes publicáveis em máquina limpa:** executar `npm ci && npm run typecheck && npm test && npm run build:all && npm run verify` e conferir `dist/github-pages/SHA256SUMS` e `dist/apache/SHA256SUMS` (sem `.htaccess` no Pages e com `.htaccess` no Apache).
   - *Observação Windows:* executar `npm run e2e` fora de sandboxes que bloqueiem conexões loopback para a porta temporária do Playwright (`127.0.0.1`).
