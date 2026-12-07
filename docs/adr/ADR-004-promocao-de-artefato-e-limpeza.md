# ADR-004: Publicação por promoção do artefato aprovado e limpeza de dados em escopo

- **Status:** Aceito (Etapa 0)
- **Data:** `2026-12-07`
- **Requisitos relacionados:** `R3`, `R5`, `R7`, `R8`

## Contexto

A publicação contínua precisa garantir que o pacote testado e aprovado por revisão humana seja exatamente o pacote promovido para produção, sem rebuild após o aceite, e que a limpeza de dados de ensaio em um navegador não apague dados de outros projetos na mesma origem.

## Decisão

1. Vincular cada release a um SHA de commit, lista de arquivos e digest (`SHA256SUMS`), promovendo exatamente o artefato aprovado (sem rebuild pós-aprovação) com exclusão mútua de deploys.
2. Manter o artefato aprovado anterior e seu manifesto pelo período de rollback acordado.
3. Implementar em Configurações a ação **Limpar dados deste dispositivo** (com opção de exportar JSON antes), removendo exclusivamente chaves conhecidas da aplicação (`chave_lab::v1::session`, `chave_lab::v1::theme` e eventuais chaves explicitamente documentadas introduzidas pelo Angular), preservando dados de outros apps na mesma origem.

## Consequências operacionais

- A limpeza de um perfil pessoal de testes depende de executar a ação diretamente naquele perfil do navegador.
- Qualquer nova chave de armazenamento introduzida pela aplicação deve ser registrada no esquema documentado e na rotina de limpeza.
