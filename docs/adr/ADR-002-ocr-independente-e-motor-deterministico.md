# ADR-002: OCR independente do gabarito e avaliação determinística baseada em evidência

- **Status:** Aceito (Etapa 0)
- **Data:** `2026-12-07`
- **Requisitos relacionados:** `R3`, `R4`, `R5`, `R6`

## Contexto

Na linha de base, falhas de geometria ou agrupamento de dígitos na folha 3 geram leitura incerta ou mascaramento de erros, e há risco pedagógico se o catálogo ou ID do exercício influenciar a identificação dos dígitos lidos da foto.

## Decisão

Manter separação estrita entre extração visual/OCR e avaliação determinística:
1. O pipeline OpenCV.js/WASM + ONNX Runtime Web opera exclusivamente sobre a imagem fornecida, sem acesso ao gabarito nem condicionamento por ID de questão ou arquivo.
2. Cada campo (dividendo, divisor, quociente e linhas da cascata) preserva texto bruto, caixas, confiança e versão do modelo/pipeline.
3. O catálogo e o gabarito entram apenas após a extração, no motor determinístico puro (`domain/`).
4. Resultados inconclusivos (`LEITURA_INCONCLUSIVA`) ou estrutura decimal ainda sem suporte automático exibem diagnóstico claro e ações de recuperação, ficando fora do histórico persistido.
5. Qualquer alteração no limiar de confiança (`0,78`) exige medição prévia em controles negativos para evitar falsos aceites.

## Consequências operacionais

- A liberação exige aprovação simultânea de acurácia em casos positivos (folhas 1, 2 e 3) e rejeição segura em controles negativos.
- O usuário mantém caminho explícito de recuperação (reprocessamento, ajuste de recorte ou nova foto) sempre que a evidência for insuficiente.
