# Caderno Chave Lab

[![Deploy GitHub Pages](https://github.com/rubensvieirabda/caderno-chave-lab/actions/workflows/deploy.yml/badge.svg)](https://github.com/rubensvieirabda/caderno-chave-lab/actions/workflows/deploy.yml)
[![GitHub Pages](https://img.shields.io/badge/GitHub%20Pages-online-222222?logo=github&logoColor=white)](https://rubensvieirabda.github.io/caderno-chave-lab/)
[![Node](https://img.shields.io/badge/Node-24.x-339933?logo=node.js&logoColor=white)](.nvmrc)
[![Vite](https://img.shields.io/badge/Vite-5-646CFF?logo=vite&logoColor=white)](https://vitejs.dev/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-3-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![SQLite WASM](https://img.shields.io/badge/SQLite-sql.js_(WASM)-003B57?logo=sqlite&logoColor=white)](https://sql.js.org/)
[![ONNX Runtime Web](https://img.shields.io/badge/ONNX_Runtime-Web_WASM-005CED?logo=onnx&logoColor=white)](https://onnxruntime.ai/)
[![Local-first](https://img.shields.io/badge/local--first-privacy_by_design-0f766e)](#privacidade)
[![Feito para educação](https://img.shields.io/badge/educa%C3%A7%C3%A3o-matem%C3%A1tica-1d4ed8)](#sobre)

> Laboratório web **local-first** para praticar e diagnosticar o algoritmo da divisão pelo **Método da Chave** (divisão longa no formato brasileiro), com captura por **câmera (celular/tablet/desktop)**, pipeline seguro em **Web Worker**, leitura local de dígitos por **ONNX/WASM** e catálogo determinístico em **SQLite (WASM)**.

**Demo (GitHub Pages):** https://rubensvieirabda.github.io/caderno-chave-lab/

---

## Sobre

O **Caderno Chave Lab** guia o estudante em uma esteira de 5 etapas:

1. **Catálogo** — escolhe um exercício (28 questões, 7 níveis).
2. **Captura** — envia/arrasta a foto da folha **ou usa a câmera do dispositivo** e escolhe um bloco detectado, recorta a conta em qualquer ponto da foto ou seleciona a folha inteira.
3. **Pipeline seguro (Web Worker)** — sanitização (magic bytes), binarização/visão computacional, vetorização e preparação para avaliação.
4. **Auditoria automática** — leitura local dos dígitos e das linhas da cascata da foto, sem formulário de transcrição.
5. **Diagnóstico** — avaliação determinística com gabarito oficial, semelhança estrutural e feedback pedagógico.

## Destaques

- 📷 **Captura por câmera** no celular, tablet ou desktop (`getUserMedia`, câmera traseira preferencial em mobile) + upload/arrastar-e-soltar.
- 🔒 **Privacidade/local-first**: a imagem é processada no navegador; o pipeline descarta o bitmap após a vetorização (zero-retention do raster).
- 🔎 **OCR local de dígitos**: segmentação por setor + MLP MNIST em ONNX Runtime Web (WASM), sem CDN e sem upload. O diagnóstico abre automaticamente após o processamento da foto.
- 🧮 **Motor determinístico** da chave: gabarito gerado por aritmética inteira/BigInt (sem float), com testes automatizados.
- 🗃️ **Catálogo em SQLite (WASM)** gerado no build a partir de `content/catalog.json` (fonte única de verdade).
- 🧵 **Processamento em Web Worker** para manter a UI responsiva.
- 🖨️ **Folha pautada A4** imprimível com área livre para os cálculos.
- 🌗 **Tema claro/escuro**.
- 📦 **Build reprodutível** (hash do `dist/` verificado com `npm run verify`).

## Captura por câmera (mobile/tablet/desktop)

Na etapa **[02] Captura**, clique em **"Usar câmera"**:

- **Celular/tablet:** o navegador solicita permissão e prioriza a câmera traseira (`facingMode: environment`).
- **Desktop:** usa a webcam disponível.
- **GitHub Pages/HTTPS:** a API de câmera funciona em contexto seguro (HTTPS ou `localhost`).

Se a câmera não estiver disponível ou a permissão for negada, use **"Escolher arquivo"** ou arraste a imagem PNG/JPEG para a área de captura.

> A validação de **magic bytes** aceita apenas PNG/JPEG reais (mitigação contra arquivos disfarçados).

## Leitura automática (OCR local)

Depois da binarização e da calibragem da chave em L, o mesmo Web Worker:

1. recorta os quatro setores (dividendo, divisor, quociente e cascata);
2. separa os dígitos por componentes de tinta e agrupa traços partidos;
3. normaliza cada dígito para `28×28` no padrão MNIST (tinta=1, fundo=0);
4. classifica o lote com `public/models/mnist-digits.onnx` via **ONNX Runtime Web/WASM** (single-thread, artefatos locais em `public/vendor/`).

A auditoria exige confiança de pelo menos `0.78` nos dígitos do dividendo, divisor, quociente e nas linhas da cascata reconhecidas. A leitura contempla divisões inteiras com linhas alternadas de produto e resto ou dividendo parcial. Se a foto não fornecer evidência suficiente ou a estrutura ainda não for suportada, o motor mostra **Leitura inconclusiva** e deixa a leitura fora do histórico. O modelo é um MLP `784 → 128 (ReLU) → 10 (softmax)` treinado em MNIST. A proveniência, o SHA-256 e as limitações estão em [`models/MODEL_CARD.md`](models/MODEL_CARD.md).

Validação real usada no desenvolvimento: foto `001.jpeg` (luz interna cotidiana), conta `84 ÷ 2`, leitura `dividendo=84`, `divisor=2`, `quociente=42` (confiança `0.82` no runner e `0.86` no Chrome headless). A foto não é versionada nem enviada a lugar algum.

## Stack

| Camada | Tecnologia |
|---|---|
| UI | HTML + Tailwind CSS (compilado no build) + Fira Code (@fontsource) |
| Build | Vite 5 (base relativa, compatível com GitHub Pages) |
| Dados | SQLite via `sql.js` (WASM), gerado no build |
| Processamento | Web Worker + Canvas API + ONNX Runtime Web (WASM) |
| OCR | MLP MNIST (`784-128-10`) exportado para ONNX, artefato versionado |
| Testes | `node --test` (34 testes: 28 questões, visão, segmentação e modelo) |
| Deploy | GitHub Actions → GitHub Pages |

## Como rodar localmente

```bash
nvm use            # Node 24 (.nvmrc)
npm ci
npm test           # 28 questões + calibragem/segmentação/OCR
npm run dev        # servidor local (Vite)
```

### Build de produção

```bash
npm run build      # seed + copia wasm/ORT + verifica SHA do modelo + vite -> dist/
npm run verify     # builda 2x, exige dist/ idêntico e confere o modelo
npm run preview    # serve o dist/ localmente
npm run calibrate  # opcional: roda a visão/OCR na foto local 001.jpeg
```

## Estrutura do projeto

```text
.
├── .github/workflows/deploy.yml   # CI + deploy no GitHub Pages
├── content/catalog.json           # fonte única: níveis, questões, feedback
├── ml/
│   ├── train_digits.py            # treino MNIST -> ONNX (manual, fora do build)
│   └── make_fixtures.py           # amostras fixas para o teste do modelo
├── models/
│   ├── MODEL_CARD.md              # proveniência, acurácia e limitações
│   └── mnist-digits.onnx.sha256   # hash conferido no build
├── public/models/                 # .onnx e metadados versionados
├── scripts/
│   ├── seed-db.mjs                # gera public/data/caderno_chave.db (determinístico)
│   ├── copy-ocr-assets.mjs        # copia ORT Web/WASM para public/vendor/
│   ├── verify-model.mjs           # confere o SHA-256 do modelo
│   ├── calibration-runner.mjs     # visão + OCR na foto real local
│   └── verify-repro.mjs           # prova de build reprodutível
├── src/main.js                    # entrada Vite/Tailwind
├── tests/
│   ├── chaveEngine.test.mjs       # valida o gabarito das 28 questões
│   ├── ocr.test.mjs               # segmentação + inferência ONNX
│   └── calibration/               # baseline e teste da foto 001
├── index.html                     # app (UI + pipeline + worker)
├── vite.config.js                 # base "./" para GitHub Pages
└── .nvmrc                         # Node 24
```

## Documentação e manutenção

- **Manual de manutenção humana:** [`docs/MANUAL-MANUTENCAO.md`](docs/MANUAL-MANUTENCAO.md)
- **Linha de base e reprodução (Etapa 0):** [`docs/BASELINE-REPRODUCAO-ETAPA-0.md`](docs/BASELINE-REPRODUCAO-ETAPA-0.md)
- **Decisões de arquitetura (ADRs):** [`docs/adr/`](docs/adr/)

## Deploy (GitHub Pages)

O deploy é automático via GitHub Actions ao fazer push na branch `main`:

- Workflow: [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)
- Configuração do repositório: **Settings → Pages → Source: GitHub Actions**

O workflow executa `npm ci`, `npm test`, `npm run verify` (build reprodutível + SHA do modelo) e publica o `dist/`.

## Privacidade

- O processamento da imagem e a inferência OCR acontecem **localmente no navegador**.
- Não há upload da foto para servidor.
- O modelo ONNX e o runtime WASM são servidos pelo próprio site (sem CDN).
- A sessão/tentativas ficam no `localStorage` do navegador (exportáveis em JSON).

## Roadmap (ideias)

- [x] Modelo ONNX para OCR/assistência de leitura (Fase D do plano técnico)
- [ ] PWA/offline installable
- [ ] Mais exercícios e trilhas adaptativas
- [ ] Exportação de relatório pedagógico

## Licença

Defina a licença do projeto conforme sua necessidade (ex.: MIT) e adicione um arquivo `LICENSE`.

---

Feito para apoiar o aprendizado transparente do algoritmo da divisão. #education #math #edtech #javascript #vite #tailwindcss #sqlite #webassembly #webworker #github-pages #local-first #privacy
