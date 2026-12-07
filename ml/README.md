# ml — pipeline local do classificador de digitos

Esta pasta guarda o pipeline de treino do modelo ONNX usado pela Etapa 04 para
ler os digitos da foto. **Nada daqui roda no build nem no deploy**: o site apenas
executa a inferencia localmente no Web Worker.

## Por que versionar o artefato

Treinar uma rede neural nao e reprodutivel byte a byte (ordem de operacoes,
BLAS, threads). O build do site e reprodutivel porque versionamos o `.onnx`
final em `public/models/` e conferimos o SHA-256 em `models/`.

## Dados

MNIST (CC BY-SA 3.0, Yann LeCun et al.). Baixe para `ml/data/` (ignorado pelo git):

```powershell
$base = 'https://storage.googleapis.com/cvdf-datasets/mnist/'
New-Item -ItemType Directory -Force ml/data | Out-Null
foreach ($f in @(
  'train-images-idx3-ubyte.gz','train-labels-idx1-ubyte.gz',
  't10k-images-idx3-ubyte.gz','t10k-labels-idx1-ubyte.gz'
)) { Invoke-WebRequest -Uri ($base + $f) -OutFile "ml/data/$f" }
```

## Treino + export ONNX

Requer Python 3 com `numpy`, `opencv-python` e `onnx` (apenas nesta maquina):

```powershell
python ml/train_digits.py --epochs 14 --seed 20261207
```

Saidas:
- `public/models/mnist-digits.onnx` — MLP `784-128-10`, entrada `float32[batch,784]`
  em `[0,1]` com tinta=1, saida softmax `[batch,10]`.
- `public/models/mnist-digits.meta.json` — hiperparametros, acuracia, SHA.
- `models/mnist-digits.onnx.sha256` — hash conferido pelo build (`npm run verify:model`).

## Fixtures de teste

`tests/fixtures/mnist-digits.json` contém 2 amostras do conjunto de teste por
dígito (20 no total), geradas localmente a partir do MNIST:

```powershell
python ml/make_fixtures.py
npm test
```

O teste usa `onnxruntime-node` (mesma versão do `onnxruntime-web`) para checar
o modelo versionado sem navegador. Ele exige pelo menos 18/20 acertos, coerente
com a acurácia de ~98,2% no MNIST completo.

## Pre-processamento no navegador

O worker recorta cada componente de tinta do setor, agrupa partes do mesmo
digito, normaliza para 20x20 centralizado em 28x28 (tinta=1) e classifica em
lote. O quociente so e preenchido quando todos os digitos passam de `0.78` de
confianca; caso contrario o campo fica vazio para edicao manual. A imagem
original continua sendo zerada logo apos a calibragem/OCR.
