# Caderno Chave Lab: plano de build reprodutível para GitHub Pages

> Objetivo: sair do protótipo HTML monolítico (Fase 1) e do pacote técnico (Vite + TS + sql.js + onnxruntime-web) para um repositório onde **qualquer pessoa, com `git clone && npm ci && npm run build`, gere byte a byte o mesmo `dist/`**, publicado automaticamente no GitHub Pages por GitHub Actions.

---

## 0. Diagnóstico: o que falta para ficar "real e reprodutível"

Li o pacote técnico (os dois `.md` anexados são idênticos) e o protótipo HTML. Os pontos que hoje impedem um build reprodutível ou quebram no GitHub Pages:

| # | Problema | Onde | Impacto |
|---|---|---|---|
| 1 | **Catálogo divergente.** O protótipo e o `seed-db.mjs` têm os mesmos 28 IDs, mas contas diferentes (ex.: `N1-Q01` é `84 ÷ 4` no HTML e `84 ÷ 2` no seed; `N7-Q02` é `14,4 ÷ 0,12` no HTML e `7,5 ÷ 1,5` no seed). Os modos também diferem (`decimal` vs. `continue_decimal / decimal_dividend / decimal_divisor`). | HTML linha ~1206 vs. seed linha ~84 | Sem fonte única de verdade, o gabarito muda conforme o arquivo. |
| 2 | **`generated_at = new Date()` dentro do `.db`.** | `seed-db.mjs` | O SHA-256 do banco muda a cada build. Quebra a reprodutibilidade por definição. |
| 3 | **Dois motores da chave.** `generateExpectedChaveTree` existe no HTML (JS) e outro gerador no seed. | HTML + seed | Risco de o gabarito no banco discordar da correção em tempo de execução. |
| 4 | **Modelo `.onnx` não existe.** O pacote referencia `public/models/emnist-digits-int8.onnx`, mas não há origem, script de treino nem hash. | Seção 3 do pacote | O build não consegue ser reproduzido sem esse artefato; é a maior lacuna. |
| 5 | **Arquivos WASM do onnxruntime-web.** Sem `ort.env.wasm.wasmPaths`, o ORT pode buscar `.wasm` em CDN (jsDelivr) ou num caminho que não respeita o subdiretório do Pages. | worker | Falha offline e em `https://<user>.github.io/<repo>/`. |
| 6 | **Dependências de CDN em runtime.** `cdn.tailwindcss.com` e Google Fonts no HTML. | `<head>` do protótipo | Build não é autocontido; o Tailwind CDN não é para produção. |
| 7 | **`better-sqlite3` é módulo nativo.** Compila/baixa binário por plataforma e versão do Node. | `devDependencies` | Fonte comum de divergência entre máquinas e CI. |
| 8 | **`vercel.json` não vale no Pages.** Pages não aceita headers customizados (Cache-Control, COOP/COEP, X-Frame-Options). | pacote seção 2 | Headers somem; multi-thread do ORT fica impossível (o pacote já previu `numThreads = 1`, correto). |
| 9 | **Worker via Blob URL de `<script type="text/plain">`.** | HTML linha ~780 | Não passa pelo bundler/TypeScript; precisa virar módulo real. |
| 10 | **Referência a `QuadrantCapture.tsx`** sem React nas dependências. | checklist do pacote | Decidir: vanilla TS ou React. |

---

## 1. Decisões de arquitetura (recomendadas)

1. **Fonte única de verdade do catálogo:** `content/catalog.json` (níveis + questões + armadilhas), validado por Zod. O seed lê esse arquivo; o app nunca embute catálogo próprio. Primeiro passo: escolher qual versão das 28 questões vale (HTML ou seed) e congelar.
2. **Um só motor da chave, em TypeScript puro:** `src/domain/chaveEngine.ts`, sem DOM, usado **pelo seed (em Node) e pelo app (no navegador)**. Aritmética só com inteiros/BigInt sobre strings normalizadas (o seed já evita float; manter isso como regra).
3. **Gerar o `.db` com `sql.js` também no Node, em vez de `better-sqlite3`.** Mesma engine (mesma versão do SQLite compilada em WASM) no build e no runtime, zero binário nativo, zero diferença entre Linux/macOS/Windows. Exportar com `db.export()`.
4. **Sem timestamp no banco.** Trocar `generated_at` por `content_sha256` (hash do `catalog.json`) e `engine_version` (do `package.json`). Se precisar de data, usar `SOURCE_DATE_EPOCH` (padrão de builds reprodutíveis) ou a data do último commit.
5. **Frontend em Vite + TypeScript vanilla** (casa com o pacote e com o protótipo, que é DOM puro). React só se a Fase 2 pedir componentes mais complexos; aí renomeia-se `QuadrantCapture`.
6. **Tudo autohospedado:** Tailwind via PostCSS no build, `@fontsource/fira-code`, WASM do sql.js e do ORT copiados para `public/` com versão fixada.
7. **ORT single-thread** (`numThreads = 1`), como o pacote já decidiu. Se um dia quiser multi-thread no Pages, a saída é o `coi-serviceworker` (injeta COOP/COEP via service worker), mas eu deixaria fora da Fase 1.

---

## 2. Estrutura alvo do repositório

```
caderno-chave-lab/
├─ .github/workflows/
│  ├─ ci.yml               # PR: lint, typecheck, testes, build, checagem de hash
│  └─ deploy-pages.yml     # main: build + upload-pages-artifact + deploy-pages
├─ .nvmrc                  # ex.: 24.11.0 (versão exata)
├─ .npmrc                  # engine-strict=true, save-exact=true
├─ package.json            # versões exatas (sem ^), "engines"
├─ package-lock.json       # commitado; CI usa npm ci
├─ content/
│  └─ catalog.json         # fonte única: 7 níveis, 28 questões, feedback_catalog
├─ models/
│  ├─ MODEL_CARD.md        # origem, dataset, acurácia, licença
│  └─ emnist-digits-int8.onnx.sha256
├─ scripts/
│  ├─ schema.sql
│  ├─ seed-db.ts           # usa sql.js + chaveEngine; saída determinística
│  ├─ copy-wasm.ts         # copia sql-wasm.wasm e ort-wasm-*.wasm
│  ├─ fetch-model.ts       # baixa/verifica o .onnx por SHA-256 (ou usa o versionado)
│  └─ verify-artifacts.ts  # smoke test do .db e hashes do dist
├─ ml/                     # opcional: pipeline de treino (Python) reprodutível
│  ├─ train.py  export_onnx.py  quantize.py  requirements.lock
├─ public/                 # gerado no build (não commitado, exceto se escolhido)
│  ├─ data/caderno_chave.db
│  ├─ wasm/  (sql.js + ort)
│  └─ models/emnist-digits-int8.onnx
├─ src/
│  ├─ domain/chaveEngine.ts        # motor puro (Node + browser)
│  ├─ domain/evaluate.ts           # diagnóstico da tentativa
│  ├─ infrastructure/sqliteCatalog.ts
│  ├─ infrastructure/sessionStore.ts  # localStorage (como no protótipo)
│  ├─ workers/visionPipeline.worker.ts
│  ├─ ui/stages/stage1..stage5.ts   # as 5 etapas do protótipo
│  ├─ styles/main.css               # Tailwind
│  └─ main.ts
├─ tests/
│  ├─ chaveEngine.test.ts   # 28 questões: quociente, resto, árvore
│  ├─ seed.test.ts          # COUNT=28, foreign_key_check, json_valid
│  └─ e2e/smoke.spec.ts     # Playwright contra vite preview com base do Pages
├─ index.html
├─ vite.config.ts
└─ tsconfig.json
```

---

## 3. Fases de execução

### Fase A: Fundação reprodutível (1 a 2 dias)
- Criar repo, `.nvmrc`, `.npmrc` (`save-exact=true`, `engine-strict=true`), `engines.node` no `package.json`.
- Fixar versões exatas: `vite`, `typescript`, `sql.js`, `onnxruntime-web`, `zod`, `tailwindcss`, `vitest`, `@playwright/test`.
- Commitar `package-lock.json`; CI e scripts sempre com `npm ci`.
- **Critério de aceite:** `npm ci && npm run build` funciona em máquina limpa e no CI.

### Fase B: Catálogo e motor únicos (1 a 2 dias)
- Decidir a versão oficial das 28 questões (HTML ou seed) e gravar em `content/catalog.json`.
- Extrair `normalizeDecimalPair` / `generateExpectedChaveTree` / `evaluateChaveAttempt` do HTML para `src/domain/` em TS.
- Testes de tabela para as 28 questões (quociente, resto, `is_exact`, número de passos, zeros intercalados, cruzamento da vírgula).
- **Critério:** `npm test` verde; HTML e seed deixam de ter catálogo próprio.

### Fase C: Banco SQLite determinístico (1 dia)
- `seed-db.ts` com `sql.js` em Node: aplica `schema.sql`, insere em ordem estável (ordenar por `id`), `JSON.stringify` com chaves em ordem fixa, `VACUUM`, `db.export()`.
- `db_metadata`: `schema_version`, `engine_version`, `content_sha256`. **Sem data.**
- Gravar `caderno_chave.db.sha256` e comparar no CI (build duas vezes, hashes iguais).
- **Critério:** dois builds seguidos geram o mesmo SHA-256 do `.db`.

### Fase D: Modelo ONNX com proveniência (2 a 5 dias, maior risco)

> **Status (protótipo atual):** implementado pelo caminho D2 em `ml/train_digits.py`
> (MLP `784-128-10`, MNIST, seed `20261207`). O artefato
> `public/models/mnist-digits.onnx` é versionado com SHA-256 em
> `models/mnist-digits.onnx.sha256`; `scripts/verify-model.mjs` barra o build se
> o hash divergir. A inferência no navegador usa ORT Web/WASM single-thread com
> artefatos locais. Validação real: `001.jpeg` (`84 ÷ 2`) lê `84`, `2` e `42`
> (confiança `0.82` no runner e `0.86` no Chrome headless); fixtures MNIST
> marcam 19/20 e o teste exige >= 18/20.

Escolher um caminho:
- **D1 (rápido):** usar um modelo MNIST/EMNIST público com licença compatível, converter e quantizar para INT8 uma vez, **versionar o `.onnx` no repo** (180 a 450 KB cabem sem Git LFS) com `MODEL_CARD.md` e SHA-256.
- **D2 (completo):** pipeline `ml/` em Python com seeds fixas, `requirements.lock`, export ONNX e quantização. O treino não roda no deploy; roda manualmente e o artefato resultante é versionado. Treino de rede neural raramente é bit a bit reprodutível, então a reprodutibilidade do **site** vem de versionar o artefato e checar o hash.
- Medir acurácia num conjunto de fotos reais de caderno (mesmo pequeno), não só no EMNIST de teste.
- **Critério:** `scripts/fetch-model.ts` (ou o arquivo versionado) bate o SHA-256; teste de inferência em Node com `onnxruntime-node` ou `onnxruntime-web` classifica um lote fixo de 28×28 com o resultado esperado.

### Fase E: App Vite + Worker + WASM no subdiretório do Pages (2 a 3 dias)
- Portar as 5 etapas do protótipo para `src/ui/`, mantendo o visual (Fira Code, grade quadriculada, tema claro/escuro).
- Tailwind compilado no build; remover CDN e Google Fonts.
- Worker como módulo: `new Worker(new URL("./workers/visionPipeline.worker.ts", import.meta.url), { type: "module" })`.
- Todos os caminhos derivados de `import.meta.env.BASE_URL` (DB, WASM, modelo).
- Mesclar o pipeline geométrico do protótipo (Otsu, remoção de pautas, RDP, calibração de setores) com a etapa ONNX do pacote.
- **Critério:** `vite preview` servindo em `/caderno-chave-lab/` funciona de ponta a ponta, offline após o primeiro carregamento, sem nenhuma requisição a domínio externo (verificado no Playwright).

### Fase F: CI/CD no GitHub Pages (meio dia)
- Settings → Pages → Source: **GitHub Actions**.
- `ci.yml` em PR; `deploy-pages.yml` em push na `main`.
- **Critério:** push na `main` publica em `https://<usuario>.github.io/caderno-chave-lab/` e o job imprime os hashes do `.db`, do modelo e do `dist/`.

---

## 4. Trechos de configuração-chave

### `vite.config.ts`
```ts
import { defineConfig } from "vite";

// Nome do repositório = subdiretório no GitHub Pages.
// Para domínio próprio ou repo <usuario>.github.io, use "/".
const base = process.env.PAGES_BASE ?? "/caderno-chave-lab/";

export default defineConfig({
  base,
  optimizeDeps: { exclude: ["onnxruntime-web", "sql.js"] },
  worker: { format: "es" },
  build: {
    target: "es2022",
    sourcemap: false,
    assetsInlineLimit: 0 // nunca embutir .wasm/.onnx/.db como base64
  }
});
```

### Caminhos em runtime
```ts
const BASE = import.meta.env.BASE_URL; // ex.: "/caderno-chave-lab/"

await catalog.init(`${BASE}data/caderno_chave.db`, `${BASE}wasm/`);

// No worker, antes de criar a sessão:
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = `${BASE}wasm/`;   // nada de CDN
const modelUrl = `${BASE}models/emnist-digits-int8.onnx`;
```

### `package.json` (scripts)
```json
{
  "scripts": {
    "prepare:assets": "tsx scripts/copy-wasm.ts && tsx scripts/fetch-model.ts && tsx scripts/seed-db.ts",
    "dev": "npm run prepare:assets && vite",
    "typecheck": "tsc --noEmit",
    "test": "vitest run",
    "build": "npm run prepare:assets && npm run typecheck && vite build && tsx scripts/verify-artifacts.ts",
    "preview": "vite preview",
    "e2e": "playwright test"
  }
}
```

### `.github/workflows/deploy-pages.yml`
```yaml
name: Deploy GitHub Pages
on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: true

jobs:
  build:
    runs-on: ubuntu-24.04
    env:
      PAGES_BASE: /${{ github.event.repository.name }}/
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
          cache: npm
      - run: npm ci
      - run: npm test
      - run: npm run build
      - name: Hashes dos artefatos
        run: |
          sha256sum public/data/caderno_chave.db public/models/*.onnx
          find dist -type f -print0 | sort -z | xargs -0 sha256sum | sha256sum
      - uses: actions/upload-pages-artifact@v3
        with:
          path: dist

  deploy:
    needs: build
    runs-on: ubuntu-24.04
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - id: deployment
        uses: actions/deploy-pages@v4
```
> Com deploy por Actions não é preciso `.nojekyll` nem branch `gh-pages`.

### `ci.yml` (resumo)
- `npm ci` → `npm run typecheck` → `npm test` → `npm run build` duas vezes, comparando o hash do `dist/` (prova de reprodutibilidade) → `npm run e2e` contra `vite preview`.

---

## 5. Regras de determinismo (checklist)

- [ ] Node fixado em `.nvmrc`; dependências com versão exata; `npm ci` sempre.
- [ ] Nenhum `Date.now()`, `Math.random()` ou `crypto.randomUUID()` em scripts de build.
- [ ] Inserções no SQLite e chaves de JSON em ordem estável.
- [ ] O mesmo motor TS gera o gabarito (build) e corrige a tentativa (runtime).
- [ ] Artefatos binários externos (`.onnx`, `.wasm`) com SHA-256 verificado.
- [ ] Nenhuma requisição a domínio externo em runtime.
- [ ] CI compara o hash de dois builds consecutivos.

---

## 6. Limitações do GitHub Pages a aceitar

| Recurso | No Vercel (pacote original) | No GitHub Pages | Alternativa |
|---|---|---|---|
| Headers customizados (Cache-Control, X-Frame-Options, nosniff) | `vercel.json` | Não suportado | Cache por nome com hash do Vite para JS/CSS; para `.db`/`.onnx`, incluir versão ou hash no nome (`caderno_chave.<hash>.db`). CSP via `<meta http-equiv>` (parcial; `frame-ancestors` não funciona em meta). |
| COOP/COEP (multi-thread ORT) | Possível | Não | `numThreads = 1` (já decidido) ou `coi-serviceworker`. |
| Rotas SPA | Rewrites | Não há rewrites | App de página única com etapas em memória (como o protótipo) ou hash routing (`#/etapa/2`). |
| HTTPS / domínio próprio | Sim | Sim (CNAME) | Ajustar `PAGES_BASE=/`. |

---

## 7. Riscos e pontos de decisão

1. **Qual catálogo vale** (HTML ou seed). Bloqueia a Fase B.
2. **Origem do modelo ONNX** (D1 público vs. D2 treino próprio) e a licença dele. Bloqueia a Fase D; o resto pode avançar com um modelo de placeholder e a calibragem manual que o protótipo já tem.
3. **Acurácia em caderno real:** ligaturas e vírgulas são os casos frágeis; o fallback de confirmação manual (`needsManualCalibration` com confiança < 0,78) precisa estar pronto desde o primeiro deploy.
4. **Privacidade:** manter o princípio do protótipo (imagem nunca sai do navegador, buffer zerado após o worker). No Pages isso é natural, pois não há backend.

---

## 8. Ordem sugerida das primeiras tarefas

1. Criar o repositório com a Fase A e um `index.html` mínimo publicado no Pages (valida o pipeline de deploy logo no dia 1).
2. Congelar `content/catalog.json` e portar o motor da chave com testes.
3. Seed com sql.js e checagem de hash no CI.
4. Portar a UI das 5 etapas, com o worker geométrico do protótipo.
5. Plugar o ONNX quando o modelo e o hash estiverem definidos.
