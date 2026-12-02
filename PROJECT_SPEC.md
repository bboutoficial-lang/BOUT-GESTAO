# BOUT Business · Especificação do projeto

> Fonte completa dos requisitos: [`docs/PROMPT_MASTER.md`](docs/PROMPT_MASTER.md) (prompt master original, 46 seções).
> Este arquivo resume os requisitos e registra as **decisões** tomadas. Consulte só a seção necessária para cada tarefa.

## Produto
- **BOUT Business**: sistema operacional empresarial da BOUT Marketing & Consulting, modelo **SWaS** (software + IA + consultoria + educação + serviços).
- Multiempresa e multissegmento. Cada empresa personaliza módulos e identidade visual.
- Aplicação real: armazenamento persistente, segurança no servidor, sem dados fictícios em produção e sem integração simulada.

## Decisões registradas
| # | Decisão | Motivo |
|---|---------|--------|
| D1 | O BOUT Business substitui o **app interno** do BOUT Gestão v7. A **tela de login** mantém o layout, as cores e as animações da v7. | Pedido do proprietário (01/12/2026). |
| D2 | Stack **sem dependências**: Node 22.13+ (HTTP, `fetch`, `crypto` e **SQLite nativo `node:sqlite`**), front-end em **JavaScript ES modules** sem build, CSS próprio com design tokens. | O ambiente de desenvolvimento não permite instalar pacotes, e o projeto existente já roda sem dependências no Render. O prompt cita Next.js/Supabase como **preferência**; o caminho de migração está em ARCHITECTURE.md. |
| D3 | Isolamento multiempresa feito **no servidor** (toda consulta filtra por `company_id` vindo da sessão), no lugar do RLS do Postgres. | SQLite não tem RLS. As políticas RLS equivalentes estão rascunhadas em DATABASE.md para a migração. |
| D4 | As **integrações com marketplaces** da v7 (Mercado Livre, Shopee, Amazon, TikTok Shop, Shopify, Nuvemshop, WooCommerce, VTEX, WhatsApp) continuam no `server.js`, intactas, gravando em `data/db.json`. Só o administrador da plataforma acessa essas rotas até o módulo Commerce. | Preservar funcionalidade real já existente sem expor dados de uma única loja a outras empresas. |
| D5 | Contas da v7 são **migradas automaticamente** para o banco novo (mesma senha). O dono vira proprietário de "Minha empresa" e administrador da plataforma; a equipe vira Administrador. | Ninguém perde acesso. |
| D6 | Cadastro público de empresas **fechado por padrão** após a primeira conta (`ALLOW_SIGNUP=1` abre). | Evitar criação de empresas por terceiros antes da integração de pagamentos. |
| D7 | Recomendações do dashboard são **por regras** e dizem isso na tela. Não há IA configurada. | Regra do prompt (seção 25). |
| D8 | E-mail transacional só com provedor configurado (Resend). Sem provedor: convites geram link para copiar; recuperação de senha responde que não está configurada. | Não simular integrações. |
| D13 | Nome do produto: **BOUT Business** (centro de todos os apps BOUT). Nomes internos `bout-one` mantidos. | Pedido do proprietário: nome que abranja a empresa e seja entendido em inglês. |
| D10 | Página pública em `/` para o Google; app em `/entrar` (noindex). | O app é fechado por login; o Google precisa de uma página aberta com conteúdo. |
| D11 | Gateway **Asaas**: assinatura mensal (`MONTHLY`) e cobrança única, pagador escolhe Pix, boleto ou cartão. Plano só ativa com pagamento consultado no gateway. Troca de plano sem cobrança proporcional. | Pedido: pagamentos só únicos e mensais; regras §37–38 (sem cobrança dupla, confirmação explícita, sem dados de cartão, homologação primeiro). |
| D12 | Rotinas automáticas dentro do servidor, com histórico em `job_runs` e execução manual no Painel BOUT. | Sem dependências e uma única instância no Render. |
| D9 | Módulos não implementados aparecem na central como **Em desenvolvimento** e não podem ser ativados. Cards de dashboard que dependem deles mostram estado vazio explicativo. | Não habilitar recursos incompletos. |

## Requisitos por área (resumo)
- **Multiempresa (§4):** unidades, usuários, convites, troca de empresa, funções, permissões individuais, auditoria, autorização no servidor.
- **Identidade (§5–7):** paleta BOUT (#FFD500, #101010, #242424, #F7F8FA, #FFFFFF, #737373), fonte Geist/Inter, 6 temas predefinidos + personalizado, tokens semânticos, contraste validado, por empresa. White Label futuro.
- **Login (§8):** e-mail/senha, manter conectado, recuperar senha, verificação de e-mail, cadastro de empresa, convites, sair, MFA para perfis privilegiados.
- **Onboarding (§9):** perguntas sobre a empresa, recomendação de módulos e tema, 17 modelos de segmento.
- **Central de módulos (§10):** status, plano, dependências, ativar/desativar preservando dados. Acesso = plano + ativação + permissão.
- **Navegação (§11):** menu recolhível, favoritos, reorganização, busca universal Ctrl/⌘+K, notificações, perfil, seletor de empresa, ações rápidas, ajuda; barra inferior no celular.
- **Dashboard (§12):** cards adicionáveis, removíveis e reordenáveis, períodos e comparação, só dados reais.
- **Módulos operacionais (§13–35):** ver ROADMAP.md. Só **Meu Dia**, **Clientes** e **Tarefas** (entidades centrais) foram entregues na etapa 1.
- **Planos (§37):** START R$ 298,12 · ESSENTIAL R$ 594,21 · GROWTH R$ 1.198,94 · ENTERPRISE sob consulta. Configuráveis no banco (painel BOUT futuro).
- **Segurança (§44):** RLS/isolamento, validação, rate limit, auditoria, backups, LGPD, sem conformidade declarada sem validação.
