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

O worker recorta os setores da chave, segmenta os dígitos por componentes de
tinta, normaliza cada um para 28×28 e classifica o lote com ONNX Runtime Web
(WASM, single-thread). A imagem nunca sai do navegador.

- O quociente é preenchido automaticamente apenas se **todos** os dígitos
  tiverem confiança `>= 0.78`.
- Abaixo do limiar, o campo fica vazio, a UI mostra aviso e a digitação manual
  segue disponível.
- O setor da cascata não é classificado automaticamente (várias linhas de
  subtração); permanece manual.
- Runtime e modelo são servidos pelo próprio site (`public/vendor/` e
  `public/models/`), sem CDN.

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
