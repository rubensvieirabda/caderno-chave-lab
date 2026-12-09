# Model card — mnist-digits.onnx

## Resumo

Classificador de digitos 0–9 usado localmente (Web Worker) para ler o quociente
e os numeros da chave na foto do caderno. Nenhuma imagem sai do navegador.

- Arquivo: `public/models/mnist-digits.onnx`
- Arquitetura: MLP `784 → 128 (ReLU) → 10 (softmax)`
- Entrada: `float32[batch, 784]`, 28×28 em `[0,1]`, tinta=1, fundo=0,
  digito normalizado para 20×20 e centralizado.
- Saida: `float32[batch, 10]` com probabilidades.
- Treino: `ml/train_digits.py` (numpy + OpenCV), seed `20261207`.
- Metadados/acuracia: `public/models/mnist-digits.meta.json`.
- SHA-256: `models/mnist-digits.onnx.sha256` (verificado no build).
- Tamanho: 407.407 bytes.

## Integração no app

O Web Worker (`src/app/vision/vision.worker.ts`) pré-trata fotos de caderno (`notebook-enhancer.ts`), calibra a chave em `L` com OpenCV.js `4.12.0-release.1`, recorta os quatro setores (dividendo, divisor, quociente e todas as linhas da cascata), segmenta os dígitos por componentes de tinta, normaliza cada um para 28×28 e classifica o lote com ONNX Runtime Web (WASM, single-thread). A imagem nunca sai do navegador e os buffers são zerados ao concluir (*zero-retention*).

- Todos os setores principais (dividendo, divisor, quociente) e todas as linhas da cascata precisam atingir confiança `>= 0.78` para gerar uma auditoria oficial (`AUDITABLE`) gravada no histórico.
- Quando qualquer setor ou linha da cascata fica abaixo de `0.78`, o `TesseractOcrService` (Tesseract.js 7 WASM offline + `eng.traineddata.gz` locais em `public/vendor/tesseract/`) refina os campos incertos consumindo a máscara limpa `geom.cleaned` (com consenso e proteção contra truncamento de dígitos).
- Se ainda restarem campos incertos após o conjunto OCR, a auditoria permanece em **`LEITURA_INCONCLUSIVA`** (fora do histórico oficial), exibindo diagnóstico provisório transparente, plano prático de escrita e revisão assistida opt-in pelo usuário.
- Runtime, modelo ONNX, OpenCV.js e dados do Tesseract são servidos localmente pelo próprio site (`public/vendor/` e `public/models/`), sem CDN.

## Dados

MNIST (60.000 treino / 10.000 teste), CC BY-SA 3.0, Yann LeCun, Corinna Cortes e
Christopher Burges. O dataset nao e versionado; apenas os pesos treinados.

## Validacao

- MNIST teste (10.000 amostras): **98,21%**.
- MNIST teste com augmentacao (proxy para foto): **95,69%**.
- Fixtures versionadas em `tests/fixtures/mnist-digits.json` (2 por dígito):
  **19/20**; o teste automatizado exige pelo menos 18/20 para detectar
  regressões grosseiras sem falhar pelo erro residual do modelo.
- Foto real `prints-calibragem/001.jpeg` (luz interna cotidiana, `84 ÷ 2`):
  leitura `dividendo=84`, `divisor=2`, `quociente=42` (confiança `0.82` no
  runner Node e `0.86` no Chrome headless com o pipeline completo). A foto é
  pessoal, não versionada, e o teste de calibragem é ignorado quando ela não
  existe.

## Limitacoes

- Treinado em MNIST com augmentacao (rotacao, escala, translacao, espessura),
  nao em fotos reais de caderno. Letra cursiva, digitos colados e caneta muito
  fraca podem falhar.
- A aplicacao usa um limiar de confianca e mantem a edicao manual como
  fallback; leituras duvidosas nao sao aplicadas automaticamente.
- Numeros decimais (virgula) e simbolos nao sao classificados por este modelo.
- O modelo le um digito por vez; o agrupamento de tracos partidos e heuristico
  e pode juntar ou separar componentes em caligrafia muito irregular.

## Licenca

Pesos treinados neste repositorio: MIT (mesma licenca do projeto). MNIST:
CC BY-SA 3.0.
