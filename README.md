# Caderno Chave Lab

[![Deploy GitHub Pages](https://github.com/rubensvieirabda/caderno-chave-lab/actions/workflows/deploy.yml/badge.svg)](https://github.com/rubensvieirabda/caderno-chave-lab/actions/workflows/deploy.yml)
[![GitHub Pages](https://img.shields.io/badge/GitHub%20Pages-online-222222?logo=github&logoColor=white)](https://rubensvieirabda.github.io/caderno-chave-lab/)
[![Node](https://img.shields.io/badge/Node-24.x-339933?logo=node.js&logoColor=white)](.nvmrc)
[![Vite](https://img.shields.io/badge/Vite-5-646CFF?logo=vite&logoColor=white)](https://vitejs.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-3-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![SQLite WASM](https://img.shields.io/badge/SQLite-sql.js_(WASM)-003B57?logo=sqlite&logoColor=white)](https://sql.js.org/)
[![Local-first](https://img.shields.io/badge/local--first-privacy_by_design-0f766e)](#privacidade)
[![Feito para educação](https://img.shields.io/badge/educa%C3%A7%C3%A3o-matem%C3%A1tica-1d4ed8)](#sobre)

> Laboratório web **local-first** para praticar e diagnosticar o algoritmo da divisão pelo **Método da Chave** (divisão longa no formato brasileiro), com captura por **câmera (celular/tablet/desktop)**, pipeline seguro em **Web Worker** e catálogo determinístico em **SQLite (WASM)**.

**Demo (GitHub Pages):** https://rubensvieirabda.github.io/caderno-chave-lab/

---

## Sobre

O **Caderno Chave Lab** guia o estudante em uma esteira de 5 etapas:

1. **Catálogo** — escolhe um exercício (28 questões, 7 níveis).
2. **Captura** — envia/arrasta a foto da folha **ou usa a câmera do dispositivo** e seleciona o quadrante (ROI).
3. **Pipeline seguro (Web Worker)** — sanitização (magic bytes), binarização/visão computacional, vetorização e preparação para avaliação.
4. **Calibragem visual** — conferência/ajuste dos campos detectados (contrato estrito de entrada matemática).
5. **Diagnóstico** — avaliação determinística com gabarito oficial, semelhança estrutural e feedback pedagógico.

## Destaques

- 📷 **Captura por câmera** no celular, tablet ou desktop (`getUserMedia`, câmera traseira preferencial em mobile) + upload/arrastar-e-soltar.
- 🔒 **Privacidade/local-first**: a imagem é processada no navegador; o pipeline descarta o bitmap após a vetorização (zero-retention do raster).
- 🧮 **Motor determinístico** da chave: gabarito gerado por aritmética inteira/BigInt (sem float), com testes automatizados.
- 🗃️ **Catálogo em SQLite (WASM)** gerado no build a partir de `content/catalog.json` (fonte única de verdade).
- 🧵 **Processamento em Web Worker** para manter a UI responsiva.
- 🖨️ **Molde A4 (4 quadrantes)** imprimível para organizar a folha do caderno.
- 🌗 **Tema claro/escuro**.
- 📦 **Build reprodutível** (hash do `dist/` verificado com `npm run verify`).

## Captura por câmera (mobile/tablet/desktop)

Na etapa **[02] Captura**, clique em **"Usar câmera"**:

- **Celular/tablet:** o navegador solicita permissão e prioriza a câmera traseira (`facingMode: environment`).
- **Desktop:** usa a webcam disponível.
- **GitHub Pages/HTTPS:** a API de câmera funciona em contexto seguro (HTTPS ou `localhost`).

Se a câmera não estiver disponível ou a permissão for negada, use **"Escolher arquivo"** ou arraste a imagem PNG/JPEG para a área de captura.

> A validação de **magic bytes** aceita apenas PNG/JPEG reais (mitigação contra arquivos disfarçados).

## Stack

| Camada | Tecnologia |
|---|---|
| UI | HTML + Tailwind CSS (compilado no build) + Fira Code (@fontsource) |
| Build | Vite 5 (base relativa, compatível com GitHub Pages) |
| Dados | SQLite via `sql.js` (WASM), gerado no build |
| Processamento | Web Worker + Canvas API |
| Testes | `node --test` (28 questões / 29 testes) |
| Deploy | GitHub Actions → GitHub Pages |

## Como rodar localmente

```bash
nvm use            # Node 24 (.nvmrc)
npm ci
npm test           # 28 questões verificadas com aritmética BigInt
npm run dev        # servidor local (Vite)
```

### Build de produção

```bash
npm run build      # seed (sql.js, sem timestamp) + copia wasm + vite -> dist/
npm run verify     # builda 2x e exige dist/ idêntico (gera dist/SHA256SUMS)
npm run preview    # serve o dist/ localmente
```

## Estrutura do projeto

```text
.
├── .github/workflows/deploy.yml   # CI + deploy no GitHub Pages
├── content/catalog.json           # fonte única: níveis, questões, feedback
├── scripts/
│   ├── seed-db.mjs                # gera public/data/caderno_chave.db (determinístico)
│   └── verify-repro.mjs           # prova de build reprodutível
├── src/main.js                    # entrada Vite/Tailwind
├── tests/chaveEngine.test.mjs     # valida o gabarito das 28 questões
├── index.html                     # app (UI + pipeline)
├── vite.config.js                 # base "./" para GitHub Pages
└── .nvmrc                         # Node 24
```

## Deploy (GitHub Pages)

O deploy é automático via GitHub Actions ao fazer push na branch `main`:

- Workflow: [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)
- Configuração do repositório: **Settings → Pages → Source: GitHub Actions**

O workflow executa `npm ci`, `npm test`, `npm run verify` (build reprodutível) e publica o `dist/`.

## Privacidade

- O processamento da imagem acontece **localmente no navegador**.
- Não há upload da foto para servidor.
- A sessão/tentativas ficam no `localStorage` do navegador (exportáveis em JSON).

## Roadmap (ideias)

- [ ] Modelo ONNX para OCR/assistência de leitura (Fase D do plano técnico)
- [ ] PWA/offline installable
- [ ] Mais exercícios e trilhas adaptativas
- [ ] Exportação de relatório pedagógico

## Licença

Defina a licença do projeto conforme sua necessidade (ex.: MIT) e adicione um arquivo `LICENSE`.

---

Feito para apoiar o aprendizado transparente do algoritmo da divisão. #education #math #edtech #javascript #vite #tailwindcss #sqlite #webassembly #webworker #github-pages #local-first #privacy
