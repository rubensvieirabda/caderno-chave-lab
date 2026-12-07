# ADR-003: Roteamento com hash e dois pacotes estáticos (GitHub Pages e Apache)

- **Status:** Aceito (Etapa 0)
- **Data:** `2026-12-07`
- **Requisitos relacionados:** `R2`, `R7`, `R8`

## Contexto

A aplicação precisa rodar tanto no subcaminho `/caderno-chave-lab/` do GitHub Pages (onde não há configuração de servidor HTTP para reescrita de rotas profundas nem cabeçalhos HTTP customizados) quanto em servidor Apache em subdiretório próprio com cabeçalhos de segurança e cache imutável.

## Decisão

1. Usar `withHashLocation()` no Angular Router (`/#/exercicios/N1-Q02`), evitando dependência de rewrites no servidor para refresh de rotas profundas.
2. Configurar `base href` por destino (`/caderno-chave-lab/` no build Pages; configurável para o subdiretório Apache) e resolver catálogo, modelo ONNX, OpenCV WASM e Worker relativamente à base da aplicação.
3. Gerar `dist/github-pages/` por whitelist estrita (sem mapas de fonte, fotos, manuais ou sobras).
4. Versionar `deploy/apache/.htaccess` apenas no pacote Apache, validando `apachectl -t`, cabeçalhos, MIME types (`.wasm`, `.mjs`) e HTTP 404 para assets ausentes.

## Consequências operacionais

- URLs compartilháveis incluem `#/`.
- Mudar para rotas limpas sem hash exigiria configurar fallback por servidor em ambos os destinos e revalidar toda a matriz de publicação.
