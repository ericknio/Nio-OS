# Auditoria Nio-OS — 2026-11-28

Escopo: app desktop (Next 16 + Electron + Prisma/SQLite) e `cloud-dashboard/`. Commit auditado: `97e1a24`.

## Crítico

| # | Achado | Onde | Status |
|---|--------|------|--------|
| C1 | Qualquer usuário logado (qualquer papel) envia `downloadUrl` arbitrária; o servidor baixa e **executa o .exe** (RCE na máquina servidora). Sem checagem de admin, de domínio nem de assinatura. | `app/api/atualizacoes/baixar/route.ts`, `instalar/route.ts` | Corrigido: exige admin, só aceita `https://github.com/<NIO_OS_GITHUB_REPO>/releases/download/…`, valida versão, espera o arquivo terminar de gravar antes de executar. Falta assinatura do instalador. |
| C2 | `next` com vulnerabilidades críticas, incluindo RCE não autenticado em servidores Windows (o cenário exato do modo Servidor LAN). Mais 9 pacotes high/moderate. | `package.json` | `next` 16.2.10 → 16.4.6. Restam 4 high em produção (`effect`/`deepmerge-ts` via prisma, só com `--force`) e 7 no `cloud-dashboard` (inclui `next` crítico), não mexidos. |

## Alto

| # | Achado | Onde | Status |
|---|--------|------|--------|
| A1 | O matcher do proxy (`/((?!.*\..*).*)`) pula qualquer caminho com ponto. `/api/runtime/uploads/anexos/x.jpg` não tem auth própria → anexos legados de O.S. acessíveis sem login. | `proxy.ts`, `app/api/runtime/uploads/[...path]/route.ts` | Corrigido (bloqueio de `anexos`) |
| A2 | Fotos reais versionadas no git (uma foto de cliente em `app/api/uploads/ordens/`), risco LGPD. Continuam no histórico. | `app/api/uploads/**` | Removidas da árvore; **histórico ainda contém** |

## Médio

- **M1** — Segredo de sessão divergente: `proxy.ts` usa só `AUTH_SECRET` do env (e em produção sem env retorna vazio → ninguém loga); `lib/authSistema.ts` cai para um arquivo `auth-session.key`. Funciona no Electron porque `desktop/main.cjs` injeta o segredo, mas `npm start` puro quebra o login. Unificar a fonte.
- **M2** — `proxy.ts` compara assinatura com `!==` (não é tempo constante). `authSistema` já usa `timingSafeEqual`.
- **M3** — Rate limit de login é por usuário e em memória: permite lockout de qualquer usuário (DoS) e reinicia com o processo.
- **M4** — Rotas de arquivo com ponto no caminho (`/api/uploads/produtos/*`, `/api/produtos/upload/*`) dependem só da própria rota para auth. Imagens de produto são públicas por design; qualquer rota nova com segmento de arquivo precisa checar auth explicitamente.
- **M5** — Cloud: CSP com `'unsafe-inline' 'unsafe-eval'`; `X-Forwarded-For` usado como chave de rate limit (falsificável fora da Vercel).
- **M6** — Senha mínima de 6 caracteres (desktop e cloud).

## Baixo / Manutenção

- Sem testes automatizados no app (só `scripts/schema-migrator/test-etapa3b.cjs`). Prioridade: `lib/estoqueTecnico`, cálculos financeiros da O.S. e `authSistema`.
- `main.cjs` com ~1960 linhas: difícil de revisar.
- `README.md` desatualizado: badge 0.1.4 vs `package.json` 0.1.5, link `file:///c:/projetos/sistema-os`, cita submódulo e `.gitmodules` que não existem mais, cita pasta `license/` ignorada.
- `data/*.json` versionados com IP de LAN.
- Fallbacks de versão `"0.1.4"` fixos nas rotas de atualização.

## Status da 2ª rodada (itens médios e baixos)

- M1 + M2 — Corrigido: `lib/sessaoToken.ts` é a única fonte do segredo e do token; `proxy.ts` usa `lerTokenSessao` (tempo constante). Self-check: `node --experimental-strip-types scripts/teste-sessao-token.mts`.
- Matcher do proxy — Corrigido: `/api/:path*` incluído; toda a API passa pela autenticação, inclusive caminhos com ponto.
- M3 — Mantido com comentário `shortcut:` (rate limit por usuário em memória).
- M4 — Resolvido pelo novo matcher.
- M5 — Cloud: `'unsafe-eval'` só em dev; `middleware.ts` → `proxy.ts` (deprecado no Next 16). `'unsafe-inline'` mantido com `shortcut:`.
- M6 — Senha mínima 8 para senhas novas (desktop e cloud). Senhas antigas continuam entrando.
- Cloud deps: `next` 16.4.6, sem crítico. Restam 4 high via Prisma nos dois apps (só Prisma 7 corrige, major).
- README corrigido; `data/*.json` fora do git; fallbacks `0.1.4` removidos.
- Mensagens do migrador de schema com acentuação quebrada (`incompatÃ­vel`) corrigidas.
- Testes (Antigravity): `npm test`, 14 testes de estoque, pagamentos, lucro/comissão e numeração concorrente, em banco temporário. Bugs achados e corrigidos:
  - Pagamentos 33%+33%+34% de R$ 10,01 somavam R$ 10,00: a parcela que fecha 100% agora leva o resto (`app/api/ordens/[id]/pagamento/route.ts`).
  - Aberturas simultâneas de O.S./venda davam erro 500 (deadlock do SQLite com várias conexões): `lib/prisma.ts` usa `connection_limit=1`.
- Pendente: lint com 317 erros antigos, purga do histórico, assinatura do instalador.

## Licença / nuvem

Removidos a tela `desktop/cloud-login.html` e os handlers IPC `cloud-login`, `sync-licenca`, `fechar-login` e `voltar-seletor`, que só ela usava. O app não depende do painel para funcionar. O login local (técnicos e atendentes) continua.

## Pontos positivos

- PBKDF2-SHA512 100k com salt, `timingSafeEqual` na senha.
- Electron: `contextIsolation`, `nodeIntegration: false`, `setWindowOpenHandler`/`will-navigate` tratados.
- Bootstrap do primeiro admin protegido por HMAC injetado só pelo Electron local.
- Anexos novos em `storage/` (fora de `public`) com RBAC.
- Cloud: isolamento revendedor/sub-revendedor checado nas server actions; débitos de crédito atômicos (`updateMany` com `gte`).
- Nenhum segredo, `.env` ou banco no histórico do git; só a chave **pública** Ed25519.

## Próximos passos sugeridos

1. Reescrever o histórico para remover as fotos de clientes (`git filter-repo --path app/api/uploads --invert-paths`) e fazer force-push. Ação destrutiva, decidir com calma.
2. Corrigir M1 + M2 juntos (uma fonte de segredo, compartilhada entre proxy e authSistema).
3. Atualizar deps do `cloud-dashboard` (Next exposto na internet).
4. Assinar o instalador (code signing) e validar a assinatura antes de executar a atualização.
