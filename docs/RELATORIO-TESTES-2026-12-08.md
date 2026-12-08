# Relatório de Testes Finais (14 Imagens Reais), Apontamentos e Direcionamento — 08/12/2026

- **Branch:** `feat/angular-opencv-migration`
- **Commit avaliado:** `f18860a`
- **Pipeline ativo:** Camada `ENH` (`notebook-enhancer.ts`) + OpenCV.js `4.12.0-release.1` (WASM) + ONNX (`mnist-digits.onnx`, `7e7b561fd8e8...`) + ensemble `tesseract.js@7.0.0` (WASM offline + `@tesseract.js-data/eng`) + `mathjs`.
- **Pasta local de evidências:** `prints-calibragem/sessao-2026-12-08/` (14 imagens anexadas + 1 print anterior; ignorada no Git pelo `.gitignore` e bloqueada em `dist/` conforme `ADR-004`).

---

## 1. Resumo Executivo do Lote (14 Imagens)

| Métrica | Calibrador Node (`OpenCV + ENH + ONNX`) | Aplicação Web Real (`+ Tesseract.js`) |
| --- | --- | --- |
| **Aprovadas automaticamente (`CHAVE_COMPLETA`, `S=1.000`)** | `3 / 14` (`09`, `10`, `12`) | **`5 / 14`** (`03`, `09`, `10`, `11`, `12`) |
| **Pré-análise provisória com veredito exato** | — | **`2 / 14`** (`01` → `Provisório: ERRO_NO_ALGORITMO` no Passo 1; `07` → `Provisório: CHAVE_COMPLETA 100%`) |
| **Retidas com segurança em `LEITURA_INCONCLUSIVA`** | `10 / 14` | `9 / 14` |
| **Falsos positivos (`CHAVE_COMPLETA` indevida em conta errada ou ruído)** | **`0 / 14`** | **`0 / 14`** |
| **Resgates comprovados pelo `Tesseract.js` WASM local** | — (CLI ainda sem Tesseract, `ISS-005`) | **`3` campos resgatados** (`03` divisor `5: 66%→99%`; `02` divisor `9(54%)→4(93%)`; `07` dividendo `145: 53%→67%`) |

---

## 2. Comparativo Completo: Esperado × Calibrador Node × Aplicação Web (Chromium)

| # | Arquivo (`prints-calibragem/sessao-2026-12-08/`) | Exercício / Gabarito Humano | Calibrador Node (`ROI`, `Otsu`, `OCR`, `Status`) | Aplicação Web Real (`ENH`, `OCR`, `Tesseract`, `Status`) | Diagnóstico / Issue |
| --- | --- | --- | --- | --- | --- |
| **01** | `01-n2-q01-75-div-4-erro-proposital.jpg` | `N2-Q01` (`75÷4`) · **Erro real do aluno:** escreveu `19` (`-3 / 45 / -45 / 0`) · Esperado: **`ERRO_NO_ALGORITMO`** | `Bloco #1 (456×424)` · `Otsu=35` · `75(98%)/4(98%)/39(60%)` · `cas=[3, 45]` · `LEITURA_INCONCLUSIVA` | `[ENH]` caderno (`fundo=195`) · `456×680`, `75(98%)/4(97%)/39(59%)`, `cas=[3(100%), 45(94%), 45(78%), 0(95%)]` · **`Provisório: ERRO_NO_ALGORITMO` (Passo 1)** · `LEITURA_INCONCLUSIVA` | `1` com base serifada em `19` lido como `3` (`ISS-006`) |
| **02** | `02-n1-q04-328-div-4-lapis-claro.jpg` | `N1-Q04` (`328÷4=82`, `-32 / 08 / -8 / 0`) · Esperado: **`CHAVE_COMPLETA`** | `Bloco #1 (600×296)` · `Otsu=25` · `328(88%)/9(53%)/82(95%)` · `cas=[22]` · `LEITURA_INCONCLUSIVA` | `[ENH]` limpa (`fundo=255`) · `584×296` · **Tesseract corrigiu divisor `9(54%)→4(93%)`** · `328(88%)/4(93%)/82(96%)`, `cas=[22]` · `LEITURA_INCONCLUSIVA` | `detectInkBlocks` cortou metade inferior da cascata `-8 / 0` (`ISS-002`) |
| **03** | `03-n1-q03-145-div-5-digital-arco-laranja.png` | `N1-Q03` (`145÷5=29`, `-10 / 45 / -45 / 0`, arco laranja) · Esperado: **`CHAVE_COMPLETA`** | `Bloco #1 (632×760)` · `Otsu=151` · `145(95%)/5(63%)/29(99%)` · `cas=[10, 45, 45, 0]` · `LEITURA_INCONCLUSIVA` | `[ENH]` limpa · **Tesseract resgatou divisor `5: 66%→99%`** · **`CHAVE_COMPLETA` (`S=1.000`)** | **PASS no App** (CLI sem Tesseract: `ISS-005`) |
| **04** | `04-n1-q03-145-div-5-caderno-pautado-escuro.jpg` | `N1-Q03` (`145÷5=29`, pautas pretas grossas + dedo) · Esperado: **`CHAVE_COMPLETA`** | `Bloco #1 (539×936)` · `Otsu=43` · `split=(107,517)` · `7/848856/—` · `LEITURA_INCONCLUSIVA` | `[ENH]` caderno (`var=142, fundo=149`) · `539×936`, `22987px` pautas removidas, `split=(110,582)` · `LEITURA_INCONCLUSIVA` | Pautas pretas grossas e dedo fundem bloco da página inteira e criam chave falsa (`ISS-001`, `ISS-003`) |
| **05** | `05-n1-q03-145-div-5-caderno-espiral-dedo.jpg` | `N1-Q03` (`145÷5=29`, barra vertical à esq., outra conta, fundo escuro, dedo) · Esperado: **`CHAVE_COMPLETA`** | `Bloco #1 (540×936)` · `Otsu=43` · `split=(206,454)` · `421/1464555254/6` · `LEITURA_INCONCLUSIVA` | `[ENH]` caderno (`var=63, pautas pastel=14222px`) · `540×936`, `split=(392,131)` no `__/__` · `LEITURA_INCONCLUSIVA` | Fundo escuro/dedo/outra conta dominam ROI e linha de data gera chave falsa (`ISS-001`) |
| **06** | `06-n1-q03-145-div-5-caderno-borracha-fundo.jpg` | `N1-Q03` (`145÷5=29`, borracha + tecido estampado no topo + dedo) · Esperado: **`CHAVE_COMPLETA`** | `Bloco #1 (540×936)` · `Otsu=43` · `split=(179,306)` · `986438482/266828/1` · `LEITURA_INCONCLUSIVA` | `[ENH]` caderno (`var=137, fundo=151`) · `540×936`, `split=(184,301)` · `LEITURA_INCONCLUSIVA` | Objeto externo (borracha + tecido colorido) domina detecção de bloco (`ISS-001`) |
| **07** | `07-n1-q03-145-div-5-digital-com-tabuada.png` | `N1-Q03` (`145÷5=29`, arco laranja + tabuada digitada à direita) · Esperado: **`CHAVE_COMPLETA`** | `Bloco #1 (600×824)` · `Otsu=49` · `195(54%)/0(86%)/261(85%)` · `LEITURA_INCONCLUSIVA` | `[ENH]` limpa · `145(67% com Tesseract)/5(99%)/29(99%)`, `cas=[10(99%), 45(94%), 45(98%), 0(99%)]` · **`Provisório: CHAVE_COMPLETA (100%)`** · `LEITURA_INCONCLUSIVA` | Arco laranja acima do `14` reduz confiança de `145` para `67%`; tabuada lateral já foi isolada no browser (`ISS-004`, `ISS-006`) |
| **08** | `08-n1-q02-96-div-3-lapis-traco-vertical.jpg` | `N1-Q02` (`96÷3=32`, lápis claro + borda colorida + traço vertical no `6`) · Esperado: **`CHAVE_COMPLETA`** | `Bloco #1 (536×440)` · `Otsu=35` · `96(97%)/—(0%)/76(88%)`, `cas=[9, 06]` · `LEITURA_INCONCLUSIVA` | `[ENH]` caderno (`var=31, fundo=154`) · `536×440`, `threshold=209`, divisor `—(0%)`, `cas=[1, 4, 06]` · `LEITURA_INCONCLUSIVA` | `Bloco #1` cortou base (`6/0`) e lápis claro no divisor `3` foi apagado por `v >= 210` (`ISS-002`, `ISS-007`) |
| **09** | `09-n1-q02-96-div-3-digital-limpo.png` | `N1-Q02` (`96÷3=32`) · Esperado: **`CHAVE_COMPLETA`** | `Bloco #1 (808×760)` · `Otsu=152` · `96(99%)/3(100%)/32(98%)` · **`CHAVE_COMPLETA` (`S=1.000`)** | `[ENH]` limpa · `threshold=151` · **`CHAVE_COMPLETA` (`S=1.000`)** | **PASS total** |
| **10** | `10-n1-q02-96-div-3-foto-escura.jpg` | `N1-Q02` (`96÷3=32`, foto escura) · Esperado: **`CHAVE_COMPLETA`** | `Bloco #1 (520×680)` · `Otsu=178` · `96(97%)/3(100%)/32(99%)` · **`CHAVE_COMPLETA` (`S=1.000`)** | `[ENH]` caderno (`var=31, fundo=107`) · `threshold=178` · **`CHAVE_COMPLETA` (`S=1.000`)** | **PASS total** |
| **11** | `11-n1-q01-84-div-2-inclinada.jpg` | `N1-Q01` (`84÷2=42`, inclinada `-9.12°`) · Esperado: **`CHAVE_COMPLETA`** | `Bloco #1 (600×696)` · `Otsu=211` · `84(79%)/2(87%)/42(99%)`, `cas=[5, 04, 4, 0]` · `ERRO_NO_ALGORITMO` | `[ENH]` caderno (`fundo=166`) · adaptativa `threshold=49` · **`CHAVE_COMPLETA` (`S=1.000`)** | **PASS no App** (divergência JPEG decoder Node vs Canvas browser: `ISS-005`) |
| **12** | `12-n1-q01-84-div-2-caderno-pautado.jpg` | `N1-Q01` (`84÷2=42`, pautas azuis) · Esperado: **`CHAVE_COMPLETA`** | `Bloco #1 (408×296)` · `Otsu=192` · `84(100%)/2(100%)/42(97%)` · **`CHAVE_COMPLETA` (`S=1.000`)** | `[ENH]` caderno (`fundo=174`) · `threshold=192` · **`CHAVE_COMPLETA` (`S=1.000`)** | **PASS total** |
| **13** | `13-n1-q02-96-div-3-caderno-lapis-pautado.jpg` | `N1-Q02` (`96÷3=32`, caderno pautado cinza a lápis) · Esperado: **`CHAVE_COMPLETA`** | `Bloco #1 (728×472)` · `Otsu=214` · `96(83%)/17(98%)/32(80%)`, `cas=[2(67%), 06(95%)]` · `LEITURA_INCONCLUSIVA` | `[ENH]` caderno (`fundo=206`) · `728×472`, `96(89%)/7(97%)/32(82%)`, `cas=[2(66%), 06(96%)]` · `LEITURA_INCONCLUSIVA` | `Bloco #1` cortou `-6 / 0` na base; `3` reto em cima lido como `7` e `-9` com traço encostado lido como `2` (`ISS-002`, `ISS-006`) |
| **14** | `14-n1-q02-96-div-3-bloco-escuro-com-tabuada.jpg` | `N1-Q02` (`96÷3=32`, bloco escuro com dobra no topo + tabuada `3x2=6`) · Esperado: **`CHAVE_COMPLETA`** | `Bloco #1 (770×184)` · `Otsu=211` · `split=(483,80)` · `—/888468/—` · `LEITURA_INCONCLUSIVA` | `[ENH]` caderno (`var=151, fundo=100`) · `Bloco #1 (770×184)` prendeu na dobra do topo · `bbox-fallback` · `LEITURA_INCONCLUSIVA` | `detectInkBlocks` elegeu a capa/dobra escura no topo (`770×184`) como `Bloco #1` em vez da folha (`ISS-001`) |

### Teste extra de controle (`002.jpeg` em *Folha inteira*)
- Em `002.jpeg` com `Bloco #1` (`600×696`): **`CHAVE_COMPLETA` (`S=1.000`)**.
- Em `002.jpeg` com *Folha inteira* (`723×960`): leu **`184 ÷ 2`** (`ERRO_NO_ALGORITMO`) porque a borda esquerda da página (`minX = 0`) entrou no setor `dividend` como dígito fantasma `"1"` (`ISS-008`).

---

## 3. Apontamentos Consolidados — Por que cada falha aconteceu

Os 9 casos que permaneceram `LEITURA_INCONCLUSIVA` se concentram em **apenas 4 causas raízes bem definidas** (não em problemas aleatórios):

1. **Segmentação inicial da folha / `detectInkBlocks` (impacta `02`, `04`, `05`, `06`, `08`, `13`, `14` — 7 de 9 falhas!):**
   - **Excesso de fusão com fundo externo / pautas escuras (`04`, `05`, `06`, `14`)**: quando há borracha, mesa estampada, parede escura, dedo ou dobra do topo do bloco, `detectInkBlocks` classifica o objeto externo ou a página inteira como `Bloco #1`.
   - **Corte vertical prematuro da cascata (`02`, `08`, `13`)**: quando há espaço vertical um pouco maior entre os passos da cascata (ou lápis claro), `detectInkBlocks` para na metade da conta (`h = 296..472 px`) e deixa `-8 / 0` ou `-6 / 0` de fora do `Bloco #1`!
2. **Pautas pretas/escuras grossas e marcas pedagógicas (`03`, `04`, `07`):**
   - Em `04`, as pautas impressas do caderno são **escuras e grossas (~5–7 px)**; o filtro atual (`<= 4 px`) não as apaga antes do `detectInkBlocks`, fundindo toda a página.
   - Em `03` e `07`, o **arco laranja** acima do `14` (notação escolar comum para agrupamento inicial) não é ignorado por cor/forma antes do OCR, derrubando a confiança do `145` em `07` (`67%`).
3. **Classificação de caligrafias brasileiras no MNIST 28×28 (`01`, `07`, `13`):**
   - Dígitos manuscritos comuns no Brasil — `1` com base serifada (`01`: `19` → `39`), `3` com topo reto (`13`: `3` → `7`) e `-9` com traço de subtração próximo (`13`: `-9` → `2`) — derrubam o MNIST 28×28 isolado.
   - O **Tesseract.js** já provou valor imediato em `02` (`9→4`, `93%`), `03` (`5: 66%→99%`) e `07` (`145: 53%→67%`), mas ainda recebe recortes re-binarizados do RGBA cru em vez da máscara limpa `geom.cleaned`.
4. **Lápis muito claro sob corte agressivo de fundo (`02`, `08`):**
   - Em `08`, o corte de *bleed-through* (`v >= 210 → 255`) apagou um `3` escrito a lápis muito claro no divisor (`0 cand.`).

---

## 4. Direções Priorizadas para os Próximos Passos

1. **Prioridade 1 — Reescrever a detecção de folha + blocos (`ISS-001` e `ISS-002`):**
   - Detectar primeiro o **contorno da folha de papel** (isolando mesa, borracha, tecido estampado, dedo e dobra superior do bloco — resolve `05`, `06`, `14`).
   - Remover pautas escuras/inclinadas (`<= 8 px`, usando morfologia horizontal OpenCV) **antes** do `detectInkBlocks` (resolve `04`).
   - Ampliar a tolerância vertical de fusão abaixo do dividendo em `detectInkBlocks` para capturar toda a cascata até o resto final `0` (resolve `02`, `08`, `13`).
2. **Prioridade 2 — Filtrar anotações pedagógicas e rascunhos laterais (`ISS-003`, `ISS-004`):**
   - Suprimir arcos de agrupamento (ex.: arco laranja/colorido ou traço largo raso acima do dividendo) e manter rascunhos de tabuada (`5×2=10`, `3×2=6`) fora dos setores do divisor/quociente.
3. **Prioridade 3 — Evoluir conjunto OCR + paridade CLI/Browser (`ISS-005`, `ISS-006`, `ISS-007`):**
   - Alimentar `Tesseract.js` diretamente com `geom.cleaned` (deskewed e sem pautas) e espelhá-lo no `calibration-runner.mjs`.
   - Adaptar a curva de limpeza de fundo em `notebook-enhancer.ts` ao contraste real dos traços (preservando lápis claro em `08`).
   - Avaliar modelo OCR de linha/dígitos manuscritos multi-caractere (ex.: PaddleOCR ONNX leve de reconhecimento) para `1` serifado, `3` reto e `-9`.
4. **Prioridade 4 — Borda esquerda na folha inteira + higiene de build (`ISS-008`, `ISS-009`):**
   - Ancorar `dividend.x0` à esquerda de `vLine` evitando dígito fantasma `"1"` em `Folha inteira`, e configurar `allowedCommonJsDependencies` no `angular.json`.

---

## 5. Rodada 2 — Pós-Resolução das Issues Prioritárias (`2026-12-08-vision-v8`)

Após a execução da rodada de correções para `ISS-001`..`ISS-009` (`detectInkBlocks` com segmentação relativa do papel + gradiente horizontal + merge iterativo da cascata; `whiteFloor` adaptativo para lápis claro; neutralização de arco laranja; âncora esquerda em `ocrSectorRects`; `TesseractOcrService` alimentado com `geom.cleaned` + refinamento linha a linha da cascata + proteção contra truncamento; paridade CLI no `calibration-runner.mjs`; `allowedCommonJsDependencies` em `angular.json`), o lote completo das **14 imagens reais + controle `002.jpeg` (Folha inteira)** foi reexecutado em Node e no Chromium real (`dist/github-pages/`):

### Evolução Comparativa (Antes × Depois)

| Métrica | Rodada 1 (`f18860a`) Node / App | Rodada 2 (`vision-v8`) Node / App | Evolução |
| --- | --- | --- | --- |
| **Aprovadas automaticamente (`CHAVE_COMPLETA`, `S=1.000`)** | `3 / 14` (Node) · `5 / 14` (App) | **`7 / 14` (Node) · `7 / 14` (App)** (`02`, `03`, `09`, `10`, `11`, `12`, `14`) | **+4 no Node / +2 no App** |
| **Paridade de veredito Node CLI × App Chromium** | `11 / 14` | **`14 / 14` (100%)** | **Resolvida (`ISS-005`)** |
| **Controle `002.jpeg` em *Folha inteira*** | `ERRO_NO_ALGORITMO` (`184÷2`) | **`CHAVE_COMPLETA` (`S=1.000`)** | **Resolvida (`ISS-008`)** |
| **Falsos positivos (`CHAVE_COMPLETA` indevida)** | `0 / 14` | **`0 / 14`** | **Mantido em zero** |
| **Vitest + Legado + Playwright E2E** | `26` + `37` + `4` | **`28` + `37` + `4` (100% PASS)** | **+2 suítes de regressão** |
| **Warnings CommonJS no `ng build`** | `6` avisos | **`0` avisos** | **Resolvida (`ISS-009`)** |

### Destaques por Imagem na Rodada 2
- **`02` (`328÷4=82`, lápis claro):** promovida de `LEITURA_INCONCLUSIVA` → **`CHAVE_COMPLETA` (`S=1.000`)** em Node e App (cascata completa capturada; Tesseract resgatou `4 (93%)` e linha `32 (88%)`).
- **`14` (`96÷3=32`, bloco escuro com dobra no topo + tabuada):** promovida de `Bloco #1 (770×184)` na dobra → **`CHAVE_COMPLETA` (`S=1.000`)** direto no ONNX em Node e App, isolando completamente dobra superior e tabuada lateral.
- **`03` e `11`:** agora **`CHAVE_COMPLETA` (`S=1.000`)** em ambos Node CLI e App Web.
- **`04`, `06`, `08`, `13`:** avançaram fortemente em ROI/geometria (`04`: `472×344`, `L-lines`, `9903 px` de pautas removidas, divisor `5 (99%)`; `06`: borracha/tecido/dedo eliminados, `328×296`, `L-lines`; `08`: cascata completa `9/06/6/0` e divisor recuperado; `13`: cascata completa e `-9` corrigido pelo Tesseract para `9 (89%)`), permanecendo retidas com segurança em `LEITURA_INCONCLUSIVA` devido às limitações conhecidas do classificador MNIST 28×28 em caligrafia estilizada (`ISS-006`).
- **`01` (`75÷4=19`, erro proposital):** mantém `Provisório: ERRO_NO_ALGORITMO (Passo 1)` com `45` da 3ª linha elevado para `98%` e Tesseract já detectando `"19"` na máscara limpa (baixa confiança `39%`).
