# Instruções permanentes · BOUT Business

Leia só o necessário para a tarefa: PROJECT_SPEC.md (decisões), ARCHITECTURE.md (onde fica cada coisa), DATABASE.md, DESIGN_SYSTEM.md. Requisitos completos: `docs/PROMPT_MASTER.md` (consulte só a seção do módulo em questão).

## Regras
- Não reconstruir o que já funciona; não reescrever arquivos inteiros sem necessidade; reutilizar componentes de `public/js/ui.js` e classes de `public/css/app.css`.
- Não alterar a identidade visual nem a tela de login sem pedido.
- Sem dependências externas enquanto o ambiente não permitir instalar pacotes (Node 22.13+ nativo).
- Nunca usar cores fixas em componentes: só tokens (`var(--...)`).
- Nada de dados fictícios em produção, integração simulada, botão sem ação ou módulo incompleto liberado para clientes.
- Toda rota nova: `need(ctx, 'permissao')`, filtro por `ctx.company.id`, validação com `V.*`, auditoria em alterações.
- Toda tabela empresarial nova: `company_id` + índice; criar em nova migration `db/migrations/00N_*.sql` (nunca editar as antigas).
- Módulo novo: registrar em `server/catalog.js` (status `planned` até estar pronto), permissões, dependências, rota em `public/js/app.js` e página em `public/js/pages/`.
- Não apagar dados: arquivar (`archived_at`).
- Dinheiro em centavos (inteiro).
- Rodar `npm test` após cada etapa e acrescentar testes do que foi feito.
- Atualizar PROGRESS.md e CHANGELOG.md ao final.
- Uma etapa (módulo) por vez; só avançar com comando do proprietário.

## Resposta ao concluir uma tarefa
1. O que foi implementado. 2. Arquivos alterados. 3. Testes executados. 4. Erros ou dependências pendentes. 5. Próxima etapa recomendada.

## Comandos
`npm start` · `npm run dev` · `npm test` · `npm run backup`
