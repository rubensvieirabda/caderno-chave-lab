# Registro de ISSUES — Caderno Chave Lab

Backlog técnico gerado a partir dos testes finais sobre **14 fotos reais de caderno/bloco/digital** + print de regressão em `prints-calibragem/sessao-2026-12-08/` (08/12/2026).

---

## ISS-001 — Detecção de folha/ROI falha diante de fundo complexo (mesa, borracha, dedo, capa dobrada ou outra conta)

- **Prioridade:** Crítica
- **Status:** Parcialmente resolvida (rodada `2026-12-08-vision-v8`)
- **Avanço verificado:** `detectInkBlocks` passou a isolar o papel comparando cor/brilho das bordas com o perfil central da folha (flood-fill externo). `14` passou para **`CHAVE_COMPLETA` (`S=1.000`)**, `06` eliminou 100% borracha/tecido/dedo (`Bloco #1 328×296`, `L-lines`) e `05` isolou dedo/parede/data no Node (`380×360`, `split=282,125`); resta apenas estabilizar `05` no browser quando há outra conta colada à esquerda da barra divisória.
- **Evidências originais (`prints-calibragem/sessao-2026-12-08/`):**
  - `05-n1-q03-145-div-5-caderno-espiral-dedo.jpg`: `Bloco #1 (540×936)` fundiu folha + dedo + outra conta + parede escura; `split=(392,131)` prendeu na linha de data `__/__`.
  - `06-n1-q03-145-div-5-caderno-borracha-fundo.jpg`: `Bloco #1 (540×936)` englobou borracha e tecido estampado colorido no topo (`split=(184,301)` falso).
  - `14-n1-q02-96-div-3-bloco-escuro-com-tabuada.jpg`: `Bloco #1 (770×184)` selecionou a dobra escura no topo do bloco em vez da região da conta.
- **Causa raiz:** `detectInkBlocks` opera diretamente sobre a imagem inteira sem segmentar previamente o polígono/região clara da folha de papel nem descartar bordas externas escuras/coloridas.
- **Arquivos impactados:** `src/app/vision/ink-blocks.ts`, `src/app/vision/notebook-enhancer.ts`.
- **Critério de aceite:**
  - Isolar automaticamente a região de papel claro antes de buscar blocos de escrita (descartando fundo colorido, borracha, mesa, dedos nas bordas e dobra superior de bloco).
  - `05`, `06` e `14` selecionam a região da divisão `145÷5` / `96÷3` como `Bloco #1` principal sem exigir recorte manual.

---

## ISS-002 — `detectInkBlocks` corta a metade inferior da cascata em contas espaçadas verticalmente

- **Prioridade:** Crítica
- **Status:** Resolvida (rodada `2026-12-08-vision-v8`)
- **Evidência de resolução:** Merge iterativo até ponto fixo com tolerância de sobreposição/gap vertical em `src/app/vision/ink-blocks.ts`. `02` (`648×696`) e `14` (`344×456`) atingiram **`CHAVE_COMPLETA` (`S=1.000`)**; `08` (`424×680`, cascata `9/06/6/0`) e `13` (`744×744`, cascata completa) passaram a enquadrar até o resto final `0`.
- **Evidências originais (`prints-calibragem/sessao-2026-12-08/`):**
  - `02-n1-q04-328-div-4-lapis-claro.jpg`: leu `328 (88%)`, `4 (93% via Tesseract)` e `82 (96%)`, mas `Bloco #1 (584×296)` cortou `-8 / 0` na parte inferior.
  - `08-n1-q02-96-div-3-lapis-traco-vertical.jpg`: `Bloco #1 (536×440)` deixou a segunda subtração (`6 / 0`) fora do recorte.
  - `13-n1-q02-96-div-3-caderno-lapis-pautado.jpg`: `Bloco #1 (728×472)` deixou `-6 / 0` fora do recorte.
- **Causa raiz:** `tryMerge` em `ink-blocks.ts` exige proximidade vertical curta entre o bloco principal e restos abaixo, descartando passos inferiores quando o aluno escreve espaçado ou com traço de subtração fino.
- **Arquivos impactados:** `src/app/vision/ink-blocks.ts`.
- **Critério de aceite:**
  - Fundir blocos verticalmente alinhados abaixo da coluna esquerda do dividendo (até ~1.2× a altura do cabeçalho da chave), mantendo separadas contas independentes abaixo de uma linha divisória ou com outra chave em `L`.
  - `02`, `08` e `13` incluem toda a cascata até o resto final `0` no `Bloco #1`.

---

## ISS-003 — Pautas pretas/escuras grossas de caderno não são removidas antes da detecção de blocos e da chave

- **Prioridade:** Alta
- **Status:** Parcialmente resolvida (rodada `2026-12-08-vision-v8`)
- **Avanço verificado:** `ink-blocks.ts` passou a usar gradiente horizontal para separar dígitos de pautas escuras e `stripNotebookLinesAndSpeckles` corrigiu a verificação de espessura de banda (`<= 6 px` retas, `<= 5 px` inclinadas via `HoughLinesP`), reduzindo `04` de `539×936` para `Bloco #1 (472×344)` com `L-lines` (`split=192,149`), `9903 px` de pautas removidas e divisor `5 (99%)`. Permanece aberto o refinamento de dígitos escritos diretamente sobre pautas pretas grossas.
- **Evidências originais (`prints-calibragem/sessao-2026-12-08/`):**
  - `04-n1-q03-145-div-5-caderno-pautado-escuro.jpg`: caderno com pautas pretas grossas inclinadas gerou `Bloco #1 (539×936)`, `22987px` de pautas removidas tarde demais e `split=(110,582)` falso.
- **Causa raiz:** O filtro atual de pautas atua apenas após o recorte ROI e limita espessura a `<= 4 px`; pautas impressas fortes (5–7 px) sobrevivem e fundem todos os blocos no `detectInkBlocks`.
- **Arquivos impactados:** `src/app/vision/notebook-enhancer.ts`, `src/app/vision/ink-blocks.ts`, `src/app/vision/opencv-pipeline.ts`.
- **Critério de aceite:**
  - Usar morfologia horizontal direcional OpenCV (`MORPH_OPEN` com kernel horizontal longo) para identificar e remover pautas periódicas escuras (inclusive de 5–8 px) preservando a haste `H` da chave (que é curta e conectada a `V`) e os traços de subtração.
  - `04` localiza corretamente a chave `145 | 5` (`29`) sem falso `splitY`.

---

## ISS-004 — Marcas pedagógicas auxiliares (arco sobre o dividendo, pontilhados e rascunhos de tabuada) interferem nos setores

- **Prioridade:** Alta
- **Status:** Parcialmente resolvida (rodada `2026-12-08-vision-v8`)
- **Avanço verificado:** `isHighlightAnnotationPixel` neutraliza arcos laranja/vermelhos (`03` e `07`), `filterDigitComponents` descarta arcos rasos acima do dividendo e `rightBandX1` + `detectInkBlocks` isolam tabuadas laterais (`14` → **`CHAVE_COMPLETA`**; `07` isola a tabuada e lê `5 (99%)` / `29 (99%)`, ficando pendente apenas o `4` arredondado de `145` e o `5` tocando a barra de subtração).
- **Evidências originais (`prints-calibragem/sessao-2026-12-08/`):**
  - `07-n1-q03-145-div-5-digital-com-tabuada.png`: arco laranja sobre `14` derrubou a confiança de `145` para `67%` (embora o diagnóstico provisório já tenha acertado `CHAVE_COMPLETA 100%`).
  - `03-n1-q03-145-div-5-digital-arco-laranja.png`: arco laranja + pontilhados verticais abaixo do `5`.
  - `14-n1-q02-96-div-3-bloco-escuro-com-tabuada.jpg`: rascunho manuscrito `3×2=[6] / 3×3=9` à direita da chave.
- **Causa raiz:** Anotações rasas/largas (arcos de agrupamento com `w/h > 2.2` acima do dividendo) ou tinta colorida de destaque não são descartadas em `filterDigitComponents`.
- **Arquivos impactados:** `src/app/vision/opencv-pipeline.ts` (`filterDigitComponents`, `ocrSectorRects`).
- **Critério de aceite:**
  - Descartar componentes rasos e largos acima da linha de topo dos dígitos do dividendo (arcos de agrupamento) e limitar o limite direito de `divisor`/`quotient` à extensão de `hLine` para excluir tabuadas laterais.
  - `07` promove de `Provisório: CHAVE_COMPLETA` para `CHAVE_COMPLETA` auditável (`>= 78%`).

---

## ISS-005 — Assimetria entre calibrador CLI (Node) e aplicação web (Tesseract.js e decoder JPEG)

- **Prioridade:** Média
- **Status:** Resolvida (rodada `2026-12-08-vision-v8`)
- **Evidência de resolução:** `scripts/calibration-runner.mjs` agora executa o mesmo conjunto offline `tesseract.js` (`public/vendor/tesseract/eng.traineddata.gz`, `encodeGrayPng` puro em `scripts/png-decoder.mjs` e módulo compartilhado `src/app/vision/tesseract-fusion.ts`), alcançando **14/14 de concordância de status** com o Chromium (`7/14` `CHAVE_COMPLETA` em ambos, incluindo `02`, `03`, `11` e `14`).
- **Evidências originais (`prints-calibragem/sessao-2026-12-08/`):**
  - `03-n1-q03-145-div-5-digital-arco-laranja.png`: `LEITURA_INCONCLUSIVA` no Node (`5` em `63%`), mas **`CHAVE_COMPLETA`** no navegador (`Tesseract.js` elevou `5` para `99%`).
  - `11-n1-q01-84-div-2-inclinada.jpg`: `ERRO_NO_ALGORITMO` no Node (`jpeg-js` + `Otsu=211` leu `5` na 1ª linha), mas **`CHAVE_COMPLETA`** no navegador (`createImageBitmap` + passagem adaptativa `threshold=49`).
- **Arquivos impactados:** `scripts/calibration-runner.mjs`, `src/app/vision/tesseract-ocr.service.ts`.
- **Critério de aceite:**
  - Integrar o mesmo ensemble `tesseract.js` no `calibration-runner.mjs` e documentar eventuais diferenças de decodificação JPEG entre `jpeg-js` e Chromium.

---

## ISS-006 — Limitações do MNIST 28×28 em caligrafia brasileira (`1` serifado, `3` reto, `-9` encostado) e entrada do Tesseract.js

- **Prioridade:** Média
- **Status:** Parcialmente resolvida (rodada `2026-12-08-vision-v8`)
- **Avanço verificado:** `TesseractOcrService` passou a consumir `geom.cleaned` (deskewed e sem pautas, transferida e zerada imediatamente após o uso), refinamento linha a linha da cascata e proteção contra truncamento (`32` não vira `3`), promovendo `02` para **`CHAVE_COMPLETA`**, corrigindo `-9` em `13` (`2→9`, `89%`), atualizando linha `45` em `01` (`61%→98%`) e lendo `"19"` em `01` (com confiança baixa). Segue aberto o estudo de reconhecedor ONNX multi-dígito local para caligrafias brasileiras (`1` serifado em `01`, `3` de topo reto em `13`, grafite estilizado em `06`/`08`).
- **Evidências originais (`prints-calibragem/sessao-2026-12-08/`):**
  - `01-n2-q01-75-div-4-erro-proposital.jpg`: dígito `1` com base horizontal em `19` foi lido como `3` (`39`, `59%`) pelo MNIST e ignorado pelo Tesseract (`"9"`).
  - `13-n1-q02-96-div-3-caderno-lapis-pautado.jpg`: dígito `3` com barra superior reta lido como `7` (`97%`) e `-9` com traço próximo lido como `2` (`66%`).
- **Causa raiz:** MNIST 28×28 foi treinado em estilo norte-americano (onde `1` é haste pura sem gancho/base e `7` não tem corte), e `TesseractOcrService` ainda re-binariza a partir do RGBA bruto em vez de consumir a máscara limpa e sem inclinação `geom.cleaned` produzida pelo OpenCV.
- **Arquivos impactados:** `src/app/vision/tesseract-ocr.service.ts`, `src/app/vision/vision.worker.ts`, `src/app/vision/opencv-pipeline.ts`.
- **Critério de aceite:**
  - Alimentar o `TesseractOcrService` com recortes limpos derivados de `geom.cleaned` (deskewed e sem pautas) e avaliar reconhecedor ONNX multi-dígito local (ex.: PaddleOCR rec ONNX) validado contra o corpus de 14 imagens + controles negativos.

---

## ISS-007 — Corte de *bleed-through* (`v >= 210`) apaga traços muito claros de lápis grafite

- **Prioridade:** Média
- **Status:** Resolvida (rodada `2026-12-08-vision-v8`)
- **Evidência de resolução:** Corte `whiteFloor` em `src/app/vision/notebook-enhancer.ts` tornado adaptativo ao percentil `p01` de `workData` (`210` para tinta escura como `001.jpeg`, elevando suavemente até `242` para grafite claro), recuperando o divisor a lápis em `08` (saindo de `0 cand.`), elevando `11` para `CHAVE_COMPLETA` no Node e mantendo `001.jpeg` com `37/37` nos testes legados.
- **Evidências originais (`prints-calibragem/sessao-2026-12-08/`):**
  - `08-n1-q02-96-div-3-lapis-traco-vertical.jpg`: `threshold=209` após `ENH` apagou o `3` a lápis claro no divisor (`0 cand.`).
- **Causa raiz:** O limiar fixo `v >= 210 → 255` em `notebook-enhancer.ts` funciona bem para caneta com tinta vazada do verso (`001.jpeg`), mas pode suprimir lápis grafite 2H muito claro.
- **Arquivos impactados:** `src/app/vision/notebook-enhancer.ts`.
- **Critério de aceite:**
  - Tornar o corte de limpeza de fundo adaptativo ao contraste mínimo dos traços no ROI (ou manter passagem adaptativa sobre `flatField` bruto antes do corte `>= 210`), recuperando o `3` em `08` sem reintroduzir o `"1"` fantasma em `001.jpeg`.

---

## ISS-008 — Modo "Folha inteira" gera dígito fantasma `"1"` no dividendo pela borda esquerda da página

- **Prioridade:** Média
- **Status:** Resolvida (rodada `2026-12-08-vision-v8`)
- **Evidência de resolução:** `ocrSectorRects` passou a ancorar `leftBandX0` à esquerda de `vLine`/`hLine` e `filterDigitComponents` descarta bordas finas nos 2,5% externos esquerdos em modo *Folha inteira*; controle `002.jpeg` em *Folha inteira* validado no Chromium real como **`CHAVE_COMPLETA` (`S=1.000`)**.
- **Evidência original:** `prints-calibragem/002.jpeg` em *Folha inteira* (`723×960`) leu `184 ÷ 2` (`ERRO_NO_ALGORITMO`), enquanto `Bloco #1` leu `84 ÷ 2` (`CHAVE_COMPLETA`, `S=1.000`).
- **Causa raiz:** `ocrSectorRects` usa `minX` do bbox global da folha inteira para `dividend.x0`, incluindo a sombra da margem esquerda como um componente vertical fino classificado como `"1"`.
- **Arquivos impactados:** `src/app/vision/opencv-pipeline.ts` (`ocrSectorRects`, `filterDigitComponents`).
- **Critério de aceite:**
  - Ancorar `dividend.x0` proporcionalmente à esquerda de `vLine` e descartar componentes colados nos 3% externos da folha inteira; `002.jpeg` passa em `Folha inteira` como `CHAVE_COMPLETA`.

---

## ISS-009 — Higiene de build (avisos CommonJS) e suporte futuro a OCR de decimais (`N5`–`N7`)

- **Prioridade:** Baixa
- **Status:** Parcialmente resolvida (build limpo sem warnings em `2026-12-08-vision-v8`; suporte futuro a OCR de decimais `N5`–`N7` mantido no roadmap)
- **Evidência de resolução:** `allowedCommonJsDependencies` configurado em `angular.json` (`tesseract.js`, `typed-function`, `javascript-natural-sort`, `tiny-emitter`, `escape-latex`, `seedrandom`); `npm run build:all` conclui com **0 warnings**. Suporte a decimais (`N5`–`N7`) segue aguardando ADR próprio.
- **Evidências originais:** Warnings CommonJS no `ng build` (`tesseract.js`, submódulos de `mathjs`); exercícios `N5`–`N7` permanecem em `ESTRUTURA_SEM_SUPORTE` com gabarito manual (`R6`).
- **Arquivos impactados:** `angular.json`, `src/app/domain/audit-policy.ts`.
- **Critério de aceite:**
  - Adicionar `allowedCommonJsDependencies` em `angular.json` para build limpo sem avisos e planejar ADR específico antes de habilitar OCR de vírgula decimal.
