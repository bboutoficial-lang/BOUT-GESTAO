# BOUT Business · Roadmap

Uma etapa por vez. Cada etapa só começa com comando do proprietário.

## Etapa 1 · Fundação (concluída em 01/12/2026)
Documentação, arquitetura, banco principal, Design System, autenticação, multiempresa, onboarding, temas e Aparência, navegação, central de módulos, dashboard inicial, Meu Dia, Clientes e Tarefas (entidades centrais), testes.

## Etapa 2 · Google, pagamentos e automações (concluída em 01/12/2026)
Página pública indexável, robots, sitemap e dados estruturados; Asaas (mensal e único) com webhook verificado e conciliação; Painel BOUT mínimo; rotinas automáticas (backup, conciliação, lembretes, limpeza); deploy automático e healthcheck.

## Etapa 3 · Pronto para produção (recomendada a seguir)
- Configurar e-mail (Resend) e testar verificação, recuperação e convites por e-mail.
- Seletor de cliente com busca no formulário de tarefas (hoje lista os 25 primeiros).
- Editar preços e benefícios dos planos pelo Painel BOUT.
- Homologar pagamentos no sandbox do Asaas com conta real e depois virar para produção.
- Exportação de dados da empresa (LGPD) e política de retenção.
- Notificações push no PWA (preferências por pessoa).

## Etapa 4 · Comercial e financeiro
- **BOUT CRM** (§14): leads, funis Kanban, follow-ups, propostas, metas, motivos de perda.
- **BOUT Finance** (§15): receitas, despesas, contas a pagar/receber, fluxo de caixa, DRE. Ativa os cards de faturamento, lucro, margem e contas.

## Etapa 5 · Agenda e saúde
- **BOUT Schedule** (§16): agendas, bloqueio de conflitos no banco, página pública.
- **BOUT Health** (§17): administrativo de clínicas (sem dados clínicos).

## Etapa 6 · Vendas e estoque
- **BOUT Stock** (§19), **BOUT Commerce** (§18, reaproveitando as integrações da v7), **BOUT PDV** (§20).

## Etapa 7 · Operação e equipe
- **BOUT Operations** (§21), **BOUT Projects** (§24), **BOUT People** (§23), **BOUT Documents** (§28).

## Etapa 8 · Inteligência e atendimento
- **BOUT Intelligence** (§25, provedor de IA no servidor, confirmação antes de alterar dados), **BOUT Automations** (§26), **BOUT Inbox** (§27, WhatsApp oficial já iniciado na v7), **BOUT Reports** (§32).

## Etapa 9 · Crescimento e serviços
- **BOUT Marketing** (§22), **BOUT Website** (§31), **White Label** (§7), **Academy** (§33), **Live** (§34), **Consulting** (§35), **Legal** (§29), **Accounting** (§30), central de suporte (§40).

## Infraestrutura (quando houver ambiente com instalação de pacotes)
Migração para Next.js + Supabase conforme ARCHITECTURE.md.
