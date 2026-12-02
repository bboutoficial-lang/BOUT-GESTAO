# BOUT Business · Arquitetura

## Visão geral
Uma única aplicação Node (sem microsserviços), organizada em módulos independentes.

```
server.js                 Entrada HTTP: arquivos estáticos, /api/auth, /api/v1 e integrações herdadas da v7
server/
  db.js                   Conexão SQLite (node:sqlite), migrations versionadas, transações
  catalog.js              Catálogo: módulos, permissões, planos, funções padrão, segmentos, objetivos
  seed.js                 Grava o catálogo no banco; cria empresa (funções, unidade, assinatura, tema); migra contas da v7
  auth.js                 Cadastro, login, sessões, MFA (TOTP), recuperação, verificação, convites, troca de empresa
  access.js               Contexto da requisição e regra de acesso: plano + módulo ativo + permissão
  api.js                  API v1 (todas as rotas de negócio)
  audit.js                Registro de alterações (sem segredos)
  http.js                 Respostas, leitura de JSON, validação de entrada, rate limit, cabeçalhos de segurança
  mail.js                 E-mail transacional (Resend), opcional
  site.js                 Página pública (/), robots.txt e sitemap.xml
  billing.js              Assinatura mensal, cobrança única, webhook, Painel BOUT
  asaas.js                Adaptador do gateway Asaas (API v3)
  jobs.js                 Rotinas automáticas (agendador interno)
  backup.js               Cópia verificada do banco
  totp.js                 RFC 6238
db/migrations/*.sql       Schema versionado (aplicado na inicialização)
public/
  index.html              Tela de login (layout v7) + ponto de montagem do app
  css/app.css             Design System (tokens + componentes)
  css/login.css           Estilos da tela de login (preservados da v7)
  js/main.js              Decide login × app
  js/login.js             Fluxos de autenticação
  js/app.js               Shell: rotas, menu, busca universal, notificações, ações rápidas, empresas
  js/theme-core.js        Temas: presets, derivação de tokens, contraste WCAG (usado também pelo servidor)
  js/theme.js             Aplica tokens no documento
  js/ui.js                Componentes: ícones, toast, modal, gaveta, estados vazios, skeleton
  js/pages/*.js           Páginas carregadas sob demanda (import dinâmico)
scripts/backup.js         Cópia verificada do banco
tests/api.test.js         Testes de integração (node --test)
legacy/                   index.html e README da v7 (referência; não servidos)
```

## Fluxo de uma requisição da API
1. `server.js` recebe `/api/v1/...`. Para métodos que alteram dados, exige `Content-Type: application/json` e rejeita `Origin` de outro host (proteção CSRF junto com cookie `SameSite=Lax` + `HttpOnly`).
2. `auth.session()` valida o cookie `bout_one` (o banco guarda só o SHA-256 do token).
3. `access.context()` revalida no banco, a cada requisição: vínculo ativo com a empresa da sessão, função, permissões (função ± ajustes individuais), plano e módulos ativos.
4. A rota chama `need(ctx, 'permissao')`. Permissões de módulo só valem se o módulo estiver no plano **e** ativo.
5. Consultas filtram sempre por `ctx.company.id`. IDs vindos do navegador (cliente, unidade, responsável, tema) são verificados como pertencentes à mesma empresa.
6. Alterações relevantes vão para `audit_logs`.

## Regra de acesso (§42)
`plano contratado` ∧ `módulo ativo na empresa` ∧ `permissão da função/individual` ∧ `autorização do registro` (ex.: tarefas sem `tasks.view_all` só aparecem para responsável ou criador).

## Front-end
- Sem build. ES modules servidos com `Cache-Control: no-cache`; páginas carregadas por `import()` só quando abertas.
- Estado global mínimo em `S.boot` (`GET /api/v1/bootstrap`).
- CSP restritiva (`script-src 'self'`): nenhum script inline.
- PWA: `manifest.webmanifest` + `sw.js` (rede primeiro; nunca guarda a API).
- Responsivo: menu lateral vira gaveta abaixo de 900 px e aparece a barra inferior (Início, Meu Dia, Ações, Intelligence/Buscar, Menu).

## Rotas públicas
`/` página pública (indexável) · `/entrar` app (noindex) · `/robots.txt` · `/sitemap.xml` · `/healthz` · `/api/billing/webhook` (token do Asaas). Quem já tem sessão e abre `/` vai direto para `/entrar`. Links antigos com `#` na raiz são encaminhados para `/entrar`.

## Pagamentos
Asaas (Pix, boleto, cartão na página do próprio gateway). Fluxo mensal: perfil de cobrança → cliente no Asaas → assinatura `MONTHLY` → primeira fatura. Webhook validado por token em tempo constante, gravado em `billing_events` (idempotente) e processado depois, **sempre consultando a cobrança no Asaas** antes de mudar o estado. A rotina `billing-reconcile` cobre avisos perdidos.

## Integrações herdadas (v7)
Os adaptadores de Mercado Livre, Shopee, Amazon, TikTok Shop, Shopify, Nuvemshop, WooCommerce, VTEX e WhatsApp continuam em `server.js`, com o mesmo banco em arquivo (`data/db.json`) e a mesma sincronização a cada 5 minutos. Até o módulo **BOUT Commerce**, a leitura (`/api/status`, `/api/orders`, conexões) exige administrador da plataforma ou `APP_KEY`.

## Caminho de migração para Next.js + Supabase (quando houver ambiente com pacotes)
1. Portar `db/migrations/001_core.sql` para Postgres (tipos `uuid`, `timestamptz`, `numeric`/`bigint` centavos) e ativar as políticas RLS de DATABASE.md.
2. Trocar `auth.js` por Supabase Auth (MFA nativo), mantendo `memberships`/`roles` como estão.
3. Reaproveitar `theme-core.js`, `catalog.js` e as regras de `access.js` (viram funções do servidor/edge).
4. Front-end: as páginas em `public/js/pages` mapeiam 1:1 para rotas do App Router.
5. Os testes de `tests/api.test.js` servem de contrato para a nova implementação.

## Escalabilidade atual
As rotinas automáticas assumem **uma instância** do servidor (como hoje no Render). Com várias instâncias, mover para um Cron Job único.

SQLite em modo WAL atende bem uma instância com dezenas de empresas e baixa concorrência de escrita. Antes de crescer para várias instâncias ou alto volume, migrar para Postgres (acima).
