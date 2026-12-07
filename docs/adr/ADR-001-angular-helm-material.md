# ADR-001: Angular modular com Helm editável e Angular Material/CDK

- **Status:** Aceito (Etapa 0)
- **Data:** `2026-12-07`
- **Requisitos relacionados:** `R1`, `R2`, `R8`, `R9`

## Contexto

A aplicação legada concentra UI, estado, motor matemático, persistência e código de Web Worker dentro de `index.html` (3.608 linhas), dificultando testes unitários isolados dos estágios de visão/OCR, acessibilidade consistente e manutenção humana.

## Decisão

Adotar **Angular 22.3.x** com componentes standalone, TypeScript estrito, signals para estado local e separação explícita em:
- `src/app/domain/`: parser da cascata, motor determinístico e políticas de auditabilidade em TypeScript puro;
- `src/app/vision/`: Worker, pré-processamento OpenCV.js/WASM, geometria, segmentação e inferência ONNX;
- `src/app/data/`: catálogo SQLite/WASM, sessão local, migração, exportação e limpeza em escopo;
- `src/app/features/`: telas e fluxos por etapa;
- `src/app/ui/`: tokens visuais compartilhados, componentes visuais Helm (spartan/ui com Tailwind 4+) e primitivos acessíveis via Angular Material/CDK (diálogos, gerenciamento de foco, overlays) e `@spartan-ng/brain` quando exigido.

## Consequências operacionais

- Atualizações futuras exigem revisar `peerDependencies` entre Angular, Material/CDK e `@spartan-ng/brain`, além dos componentes Helm copiados para `src/app/ui/`.
- Cada novo componente de terceiros deve preservar tokens visuais únicos (claro/escuro, foco visível, WCAG 2.2 AA) e evitar acoplamento de testes E2E a detalhes internos de DOM.
