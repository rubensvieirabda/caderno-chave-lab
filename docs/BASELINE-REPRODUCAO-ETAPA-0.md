# Linha de Base e Reprodução — Etapa 0

Data de levantamento: `2026-12-07`  
Referência do plano: `PLANO-IMPLEMENTACAO-ANTIGRAVITY.md` (Etapa 0)

---

## 1. Linha de base do repositório legado

- **Branch base:** `main` @ `bd8bca1` (`fix: concluir leitura OCR da conta inclinada`)
- **Versão em `package.json`:** `1.0.0` (sem tags Git criadas no repositório)
- **Stack atual (legado):**
  - UI monolítica em `index.html` (3.608 linhas) + Vite `5.4.11` + Tailwind CSS `3.4.15` + `@fontsource/fira-code` `5.1.0`
  - Catálogo SQLite WASM (`sql.js@1.11.0`) gerado a partir de `content/catalog.json` (7 níveis, 28 questões)
  - OCR local em Web Worker inline (`<script id="vision-worker-source">`) com `onnxruntime-web@1.31.1` e modelo `public/models/mnist-digits.onnx` (SHA-256 `7e7b561fd8e8b857c5572f765e67678ce2cbf84acccb719c00175bf52ffbccca`)
  - Testes atuais (`npm test`): **38/38 passando** (`tests/chaveEngine.test.mjs`, `tests/ocr.test.mjs`, `tests/calibration/vision.test.mjs`, `tests/calibration/submission.test.mjs`)
  - Build reprodutível (`npm run verify`): **PASS** (dois builds idênticos em `dist/`)

### Inventário de esquema e contratos públicos atuais (R1, R5, R6)

1. **`localStorage`:**
   - `chave_lab::v1::session`: `{ schemaVersion: 1, sessionToken: string, createdAt: ISOString, attempts: AttemptRecord[] }`
   - `chave_lab::v1::theme`: `'light' | 'dark'`
   - Campos de `AttemptRecord`: `attemptId`, `sessionToken`, `questionId`, `status` (`CHAVE_COMPLETA | APROXIMACAO_METODO | RESULTADO_SEM_CHAVE | ERRO_NO_ALGORITMO`), `structuralSimilarity`, `divergenceStep`, `feedbackCode`, `quadrantSelected`, `extractedMath`, `vectorPaths`, `createdAt`.
2. **Exportação JSON:** download `chave_lab_session_<8chars>.json` serializando `session` com indentação de 2 espaços.
3. **Catálogo (`content/catalog.json`):** 28 IDs (`N1-Q01`..`N7-Q04`), modos `euclidean` (níveis 1–4), `continue_decimal` (nível 5), `decimal_dividend` (nível 6) e `decimal_divisor` (nível 7).
   - *Observação de paridade:* `index.html` converte todos os modos não-euclidianos para `'decimal'`, enquanto `scripts/seed-db.mjs` preserva os 4 modos distintos e limita continuação decimal a 4 casas (`guard < 4` vs `decIter < 6` no HTML). Na Etapa 2 o motor único em TypeScript consolidará a paridade contra os 28 gabaritos.

---

## 2. Verificação de ambiente e versões instaláveis (Seção 3 do plano)

### Ambiente local verificado

- **SO:** Windows (`d:\Workspace\Academic\Academicos-Projetos\caderno-chave-lab\ccl`)
- **Node local:** `v26.13.1` (`npm 11.20.0`). O arquivo `.nvmrc` aponta para `24` (o CI `ubuntu-24.04` usa Node `24.22.3`).
- **Python local:** `3.15.2` (com `opencv-python 5.1.0`, `numpy 2.5.5`)
- **Navegadores locais:** Chrome e Edge presentes; `@playwright/test` (`1.65.2`) disponível no registro npm.

### Versões consultadas no registro npm (`npm view`)

| Pacote | Versão consultada | `peerDependencies` / `engines` verificados |
| --- | --- | --- |
| `@angular/core` | `22.3.2` | `rxjs: ^6.5.3 \|\| ^7.4.0`, `zone.js: ~0.15.0 \|\| ~0.16.0`, `@angular/compiler: 22.3.2`; `node: ^22.22.3 \|\| ^24.15.0 \|\| >=26.0.0` |
| `@angular/cli` | `22.3.0` | `node: ^22.22.3 \|\| ^24.15.0 \|\| >=26.0.0` |
| `@angular/build` | `22.3.0` | `typescript: >=6.0 <6.1`, `tailwindcss: ^2 \|\| ^3 \|\| ^4`; `node: ^22.22.3 \|\| ^24.15.0 \|\| >=26.0.0` |
| `@angular/material` / `@angular/cdk` | `22.3.2` | `@angular/core: ^22.0.0 \|\| ^23.0.0` |
| `@spartan-ng/brain` | `1.11.3` | `tailwindcss: >=4.0.0`, `tw-animate-css: >=1.0.0`, `luxon: >=3.0.0`, `@angular/cdk: >=21.0.0 <23.0.0`, `@angular/core: >=21.0.0 <23.0.0` |
| `typescript` | `6.0.3` | Compatível com `>=6.0 <6.1` exigido pelo Angular 22.3 |
| `tailwindcss` | `4.x` (`>=4.0.0`) | Exigido pelo `@spartan-ng/brain@1.11.3` |
| `@techstark/opencv-js` | `4.12.0-release.1` | Build OpenCV 4.x WASM/JS instalável via npm e servível localmente |

> **Nota sobre `engines.node` e `.npmrc`:** O repositório atual define `engine-strict=true` em `.npmrc` e `"node": ">=24 <25"` em `package.json`. Como Angular 22 suporta `^24.15.0 || >=26.0.0`, na Etapa 1 o campo `engines.node` será alinhado para `^24.15.0 || >=26.0.0` mantendo `.nvmrc` na linha `24` LTS (ex.: `24.15.0` / `24.22.3` no CI), permitindo `npm ci` estrito tanto no CI (Node 24) quanto em estações com Node 26.

---

## 3. Reprodução registrada: calibração baseline e folha 3 (JPEG e PNG)

### Execução no runner legado (`scripts/calibration-runner.mjs`)

| Entrada | Resultado runner | Observação |
| --- | --- | --- |
| `prints-calibragem/001.jpeg` | `PASS` (runner) | `84 ÷ 2 = 42` (`0.98`, `1.00`, `0.92`), `split=(196,94)`, `L-lines` |
| `prints-calibragem/002.jpeg` | `PASS` (runner) | `84 ÷ 2 = 42` (`0.89`, `0.82`, `0.99`), `split=(284,189)`, `L-lines` |
| `prints-calibragem/folha3-erro-repetido/calculo-correto-1.jpeg` | `PASS` (runner, parcial) | Runner checa só quociente (`96` `0.93`, `3` `1.00`, `32` `0.97`). **Na auditoria real (`readAuditEvidence`), FALHA:** cascata retornou apenas 3 linhas (`9`, `06`, `6`), perdendo o `0` final na área escura/borda do bloco (`Bloco #1 @ (20,84) 520x552`, Otsu `68`). |
| `prints-calibragem/folha3-erro-repetido/calculo-correto-2.png` | **ERRO no runner** (`Error: SOI not found`) | `calibration-runner.mjs` usa apenas `jpeg-js` e **não suporta PNG**. |

### Reprodução do pipeline legado sobre `calculo-correto-2.png` e evidência do navegador (`print-resultado.png`)

Decodificando `calculo-correto-2.png` (`1152×997` → `960×831`, fundo branco, traço fino, haste horizontal longa e levemente inclinada) e passando pelas funções exatas de `index.html`:

1. **Divergência no pipeline local (escala `INTER_AREA`):**
   - `Bloco #1` em `(52,36) 808×760`, `Otsu=144`, `split=(300,205)` (`hLine y=205, x0=344..573`, `vLine x=300, y0=35..222`).
   - A haste horizontal inclinada perdeu a extremidade esquerda na busca de banda estreita (`y±1`), deslocando `splitY` para `205` (acima do encontro real em `y≈222`).
   - `dividendo` foi lido como **`8` (55%)** com **1 único componente agrupado** (`bbox {x:114, y:37, w:146, h:159}`): `groupDigitComponents` fundiu `9` e `6` em um único dígito porque `unionW <= maxH * 0.92` (`146 <= 146.28`) e `gapX <= maxGap` (`19px`).
   - Na cascata, os dois `6` de traço fino obtiveram confiança `0.4741` e `0.5866` (`< 0.78`), abaixo do limiar.
2. **Evidência no navegador (`print-resultado.png`):**
   - Status exibido: **`LEITURA INCONCLUSIVA` (`N1-Q02 (96 : 3)`, fora do histórico)**.
   - Motivo exibido: **`A geometria da chave ficou incerta.`** (`chaveGeometryDetected === false` após reamostragem do `<canvas>` do navegador sobre traços finos e inclinados).
   - Telemetria OCR exibida: `Dividendo: 81 (55%) | Divisor: 3 (86%) | Quociente: 32 (83%) | Linhas da cascata: 9 (87%) · 06 (48%) · 6 (65%) · 0 (98%)`.

### Diagnóstico das causas raiz para corrigir na Etapa 3 (OpenCV.js/WASM + OCR)

1. **Iluminação / sombra (`calculo-correto-1.jpeg`):** Otsu global (`T=68`) e seleção de bloco estreita perdem o resto final `0` na sombra inferior. Solução: normalização de iluminação / limiarização adaptativa local no OpenCV e verificação de margem/inclusão completa da cascata.
2. **Haste fina e inclinada (`calculo-correto-2.png`):** busca estrita `y±1` fragmenta a haste horizontal inclinada e falha no navegador. Solução: detecção geométrica via OpenCV (morfologia direcional / transformada de Hough / contornos e ajuste de reta / pontuação multi-fator de pares H-V com ângulo e interseção), com preservação de traço fino antes da redução.
3. **Agrupamento de dígitos próximos (`9` e `6` fundidos em `8`):** `groupDigitComponents` agrupa componentes inteiros independentes quando a distância horizontal cai dentro de `0.12 * maxH`. Solução: separar critérios de agrupamento de traços quebrados (sobreposição horizontal significativa / componente pequeno sem altura cheia) de dígitos completos lado a lado.
4. **Normalização `28×28` de traços finos:** traços de 1–2 px ficam sub-representados após redução de área e produzem baixa confiança em `6` (`0.47`–`0.65`). Solução: espessamento controlado / filtragem consistente em OpenCV antes de normalizar para `20×20` em `28×28` + comparação em corpus anotado e controles negativos antes de alterar qualquer limiar.
5. **Runner unificado JPEG/PNG:** o executor offline compartilhará exatamente os mesmos módulos do Worker e suportará JPEG e PNG desde a Etapa 3.

---

## 4. Roteiro de validação dos dois destinos (Pages e Apache)

### GitHub Pages (`dist/github-pages/`)

1. Build com `base href="/caderno-chave-lab/"` e roteamento por hash (`withHashLocation()`).
2. Validar lista permitida do artefato (sem `.map`, fontes TS, fotos de `prints-calibragem/`, manuais ou sobras).
3. Gerar manifesto com SHA do commit e `SHA-256` de cada arquivo publicado.
4. Servir `dist/github-pages/` localmente sob o subcaminho `/caderno-chave-lab/` e testar em contexto limpo do navegador (Playwright):
   - abertura direta e reload de `/caderno-chave-lab/#/exercicios/N1-Q02`;
   - carregamento local de `caderno_chave.db`, Worker, OpenCV WASM, ORT WASM e `mnist-digits.onnx` sem requisições externas;
   - fluxo completo de upload até atualização do histórico.

### Apache (`deploy/apache/.htaccess`)

1. Gerar pacote Apache com `base href` correspondente ao subdiretório alvo e `deploy/apache/.htaccess` versionado.
2. Validar sintaxe com `apachectl -t` (com `mod_dir`, `mod_mime`, `mod_headers` e `AllowOverrideList` configurados no VirtualHost HTTPS).
3. Validar via HTTP real:
   - cabeçalhos de segurança (`X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `Permissions-Policy: camera=(self)`);
   - `index.html` com `Cache-Control: no-cache` e assets com hash de conteúdo com `Cache-Control: public, max-age=31536000, immutable`;
   - MIME types `.wasm` (`application/wasm`) e `.mjs` (`text/javascript`);
   - asset ausente retornando `404`;
   - carregamento do Worker, WASM e captura por câmera em HTTPS.
