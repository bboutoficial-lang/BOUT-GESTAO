# BOUT Business · Banco de dados

SQLite nativo (`node:sqlite`) em `DATA_DIR/bout-one.db`, modo WAL, chaves estrangeiras ativas.
Migrations versionadas em `db/migrations/NNN_nome.sql`, aplicadas em ordem na inicialização e registradas em `schema_migrations`. **Nunca edite uma migration já publicada; crie a próxima.**

Convenções: IDs `TEXT` (UUID) · datas `TEXT` ISO-8601 UTC · dinheiro em **centavos** (`INTEGER`) · arquivamento (`archived_at`) em vez de exclusão · restrições `CHECK` para domínios.

## Entidades (001_core)
| Tabela | Escopo | Descrição |
|---|---|---|
| `users` | global | Pessoas. Senha scrypt + sal, MFA (segredo TOTP), `is_platform_admin` |
| `companies` | — | Empresas + respostas do onboarding; `archived_at` (003) arquiva sem apagar |
| `company_goals` | empresa | Objetivos escolhidos no onboarding |
| `units` | empresa | Unidades (uma principal) |
| `modules`, `module_features`, `module_dependencies` | catálogo | Central de módulos |
| `permissions` | catálogo | Permissões (vinculadas a módulo ou ao núcleo) |
| `plans`, `plan_benefits`, `plan_modules` | catálogo | Planos e módulos incluídos |
| `subscriptions` | empresa | Plano e situação (`manual` até haver gateway) |
| `roles`, `role_permissions` | empresa | Funções (padrão + personalizadas) |
| `memberships`, `membership_permissions` | empresa | Vínculo pessoa↔empresa, função, ajustes individuais (grant/deny) |
| `invites` | empresa | Convites (token só em hash, 7 dias, uso único) |
| `sessions`, `auth_tokens` | usuário | Sessões e tokens de uso único (hash SHA-256) |
| `company_modules` | empresa | Ativação de módulos (desativar não apaga dados) |
| `module_labels` | empresa | Nomenclatura própria dos módulos |
| `themes` | empresa/global | Temas (predefinidos com `company_id NULL`) |
| `company_branding` | empresa | Tema ativo, modo, nome comercial, logo, ícone |
| `user_preferences` | usuário+empresa | Menu (favoritos, ordem, recolhido) e dashboard (cards, período), JSON validado |
| `customers` | empresa | Cadastro único de clientes |
| `products`, `services`, `events` | empresa | Entidades centrais criadas para os próximos módulos (sem interface ainda) |
| `tasks` | empresa | Tarefas |
| `user_notes` | usuário+empresa | Anotações rápidas do Meu Dia |
| `notifications` | usuário+empresa | Notificações internas (`dedupe_key` evita duplicidade) |
| `audit_logs` | empresa | Registro de alterações |

## Pagamentos (002_billing)
| Tabela | Descrição |
|---|---|
| `subscriptions` (+ colunas) | `gateway_subscription_id`, `pending_plan_id` (aguardando 1º pagamento), `canceled_at`, `past_due_since` |
| `billing_profiles` | Nome/razão social, CPF/CNPJ validado, e-mail, telefone, id do cliente no Asaas |
| `charges` | Mensalidades e cobranças únicas: valor em centavos, situação, vencimento, link de pagamento |
| `billing_events` | Eventos do webhook (id único = idempotência), tentativas e erro |
| `job_runs` | Histórico das rotinas automáticas |

## Integrações herdadas
`DATA_DIR/db.json` (formato da v7) continua guardando contas conectadas, pedidos e log das integrações.

## Políticas RLS equivalentes (para a migração ao Postgres/Supabase)
```sql
-- função auxiliar: empresas do usuário autenticado
create function app.my_companies() returns setof uuid language sql stable as $$
  select company_id from memberships where user_id = auth.uid() and status = 'active' $$;

alter table customers enable row level security;
create policy customers_tenant on customers
  using (company_id in (select app.my_companies()))
  with check (company_id in (select app.my_companies()));
-- Repetir para: units, tasks, events, products, services, roles, invites, company_modules,
-- module_labels, company_branding, audit_logs (somente leitura), themes (company_id is null or ...).
-- user_notes, notifications, user_preferences: adicionar "and user_id = auth.uid()".
-- Permissões finas (ex.: tasks.view_all) continuam validadas nas funções do servidor.
```

## Backups e recuperação
`npm run backup` gera cópia consistente (`VACUUM INTO`) em `DATA_DIR/backups/`, verifica a integridade da cópia e mantém as 14 mais recentes. Para restaurar: pare o serviço, substitua `bout-one.db` pela cópia e inicie de novo. No Render, ative também os snapshots do disco.

## BOUT IA (migration 005)
| Tabela | Chave de empresa | Uso |
|---|---|---|
| `ai_conversations` | `company_id` | Conversas de cada pessoa com a BOUT IA (arquiváveis) |
| `ai_messages` | `company_id` | Perguntas e respostas; `counted=1` marca a pergunta que consumiu crédito |
| `companies.ai_monthly_limit` | — | Créditos sob medida (NULL = limite do plano em `plans.ai_monthly_limit`) |

## BOUT Finance (migration 007)
| Tabela | Chave de empresa | Uso |
|---|---|---|
| `fin_accounts` | `company_id` | Contas bancárias, caixa, cartões e carteiras, com saldo inicial (centavos, pode ser negativo) |
| `fin_categories` | `company_id` | Categorias de receita e despesa; despesas têm `nature` fixa ou variável (DRE e margem de contribuição) |
| `fin_cost_centers` | `company_id` | Centros de custo opcionais |
| `fin_entries` | `company_id` | Lançamentos a pagar e a receber: vencimento, competência, data de pagamento (NULL = em aberto), grupo de parcelas/recorrência, `import_key` contra importação duplicada, `canceled_at` (nada é apagado) |
| `fin_transfers` | `company_id` | Transferências entre contas (mudam saldos, não são receita nem despesa) |
| `fin_goals` | `company_id` | Meta de faturamento e limite de despesas por mês |

Saldo da conta = saldo inicial + recebimentos − pagamentos ± transferências (só itens não cancelados).

## BOUT Schedule (migration 008)
| Tabela | Chave de empresa | Uso |
|---|---|---|
| `sch_resources` | `company_id` | Profissionais (podem ser ligados a um colaborador), salas e equipamentos |
| `sch_services` / `sch_service_resources` | `company_id` | Serviços (duração, preço, página pública) e quem faz cada um (vazio = todos) |
| `sch_hours` | `company_id` | Horários por dia da semana; `resource_id` NULL = padrão da empresa |
| `sch_blocks` | `company_id` | Bloqueios, férias e feriados (empresa toda ou um recurso) |
| `sch_appointments` | `company_id` | Agendamentos no horário local (AAAA-MM-DDTHH:MM): status, recorrência, remarcação, cancelamento, `fin_entry_id` único (cobrança) e `cancel_token_hash` (link público) |
| `sch_waitlist` | `company_id` | Lista de espera |
| `sch_settings` | `company_id` | Página pública: endereço único, antecedência, prazo, intervalo, confirmação automática |

Gatilhos `sch_appt_conflict_ins/upd` impedem, no próprio banco, dois agendamentos ativos no mesmo horário para o mesmo profissional, sala ou equipamento.

## BOUT CRM (migration 009)
| Tabela | Chave de empresa | Uso |
|---|---|---|
| `crm_pipelines` / `crm_stages` | `company_id` | Funis e etapas (`kind` open/won/lost, chance de fechar em %) |
| `crm_deals` | `company_id` | Negociações: lead (nome, empresa, telefone, e-mail) ou cliente, valor, origem, responsável, follow-up, status, motivo da perda, comissão (centésimos de %), `fin_entry_id` único |
| `crm_activities` | `company_id` | Histórico de contatos, mudanças de etapa e follow-ups (`due_date`, `done_at`) |
| `crm_proposals` / `crm_proposal_items` | `company_id` | Propostas, orçamentos e contratos numerados por empresa, com itens, desconto, validade e condições |
| `crm_goals` | `company_id` | Meta mensal da equipe (`user_id` NULL) e por vendedor |

## BOUT Stock (migration 010)
| Tabela | Chave de empresa | Uso |
|---|---|---|
| `stk_products` | `company_id` | Produtos: SKU e código de barras únicos por empresa, unidade de medida, preço, custo médio, estoque mínimo |
| `stk_balances` | `company_id` | Saldo e reservado por produto e unidade (milésimos) |
| `stk_moves` | `company_id` | Histórico auditável (entrada, saída, compra, venda, perda, ajuste, transferência, inventário) com saldo resultante; gatilhos impedem UPDATE e DELETE |
| `stk_purchases` / `stk_purchase_items` | `company_id` | Pedidos de compra numerados, frete, recebimento e `fin_entry_id` único |
| `stk_inventories` / `stk_inventory_items` | `company_id` | Inventários por unidade com quantidade esperada e contada |
| `stk_categories`, `stk_suppliers` | `company_id` | Categorias e fornecedores |

## BOUT PDV (migration 011)
| Tabela | Chave de empresa | Uso |
|---|---|---|
| `pdv_settings` | `company_id` | Desconto máximo, comissão, estoque negativo, rodapé do comprovante, conta e prazo por forma de pagamento |
| `pdv_registers` | `company_id` | Caixas: abertura, fundo de troco, fechamento com valor esperado e contado (um aberto por operador e unidade) |
| `pdv_cash_moves` | `company_id` | Sangrias e suprimentos |
| `pdv_sales` / `pdv_sale_items` | `company_id` | Vendas numeradas, total = subtotal − desconto (CHECK), quem autorizou o desconto, comissão, cancelamento; itens com quantidade devolvida |
| `pdv_payments` | `company_id` | Pagamentos por forma, valor recebido, parcelas e `fin_entry_id` |
| `pdv_returns` | `company_id` | Trocas e devoluções com itens, valor e forma de reembolso |

## BOUT Operations (migration 012)
| Tabela | Escopo | Conteúdo |
|---|---|---|
| `ops_orders` | `company_id` | OS numerada: cliente, equipamento, relato, diagnóstico, status (quote→awaiting→approved/rejected→in_progress→done→delivered, ou canceled), responsável, prazo, desconto, aprovação (hash do link, nome, via, valor aprovado), datas de cada etapa, `stock_applied_at`, `fin_entry_id` único |
| `ops_items` | `company_id` | Serviços e produtos do orçamento (qtd. em milésimos, preço e custo em centavos); arquivados saem do orçamento |
| `ops_costs` | `company_id` | Custos internos da OS |
| `ops_checklist` | `company_id` | Itens do checklist com quem marcou e quando |
| `ops_attachments` | `company_id` | Fotos e anexos em base64 (até 3 MB), `is_public` para aparecer no link do cliente |
| `ops_events` | `company_id` | Histórico da OS (trigger impede alteração) |

## BOUT Projects (migration 013)
| Tabela | Escopo | Conteúdo |
|---|---|---|
| `prj_projects` | `company_id` | Projetos: cliente, responsável, situação, cor, início e prazo |
| `tasks` (novas colunas) | `company_id` | `project_id`, `parent_task_id` (subtarefa), `position` (Kanban), `start_date`, `recurrence`, `recurrence_until`, `recurred_from` (único: a próxima ocorrência é criada uma vez) |
| `prj_dependencies` | `company_id` | Tarefa depende de outra (sem ciclos; arquivada ao retirar) |
| `prj_checklist` / `prj_comments` / `prj_attachments` | `company_id` | Checklist, comentários e arquivos (base64, até 3 MB) da tarefa |
| `prj_events` | `company_id` | Histórico de projetos e tarefas (trigger impede alteração) |

## BOUT People (migration 014)
| Tabela | Escopo | Conteúdo |
|---|---|---|
| `ppl_positions` | `company_id` | Cargos com área, funções e responsabilidades |
| `ppl_employees` | `company_id` | Colaboradores: cargo, gestor direto (organograma), usuário ligado (único), situação, vínculo, jornada, disponibilidade, comissão padrão (centésimos de %) |
| `ppl_goals` | `company_id` | Metas individuais (`employee_id`) ou coletivas (nulo), alvo e realizado inteiros |
| `ppl_commissions` | `company_id` | Comissões, repasses e bônus; `fin_entry_id` único ao pagar |
| `ppl_meetings` / `ppl_feedbacks` / `ppl_trainings` | `company_id` | Reuniões individuais, feedbacks e treinamentos com validade |

## BOUT Pet (migration 015)
| Tabela | Escopo | Conteúdo |
|---|---|---|
| `pet_pets` | `company_id` | Pets ligados ao tutor (`customer_id`): espécie, raça, porte, sexo, nascimento, peso em gramas, castração, alergias, temperamento |
| `pet_services` | `company_id` | Serviços com tipo, preço (centavos) e duração (nome único) |
| `pet_visits` | `company_id` | Atendimentos numerados com data/hora local, profissional, situação, valor, pacote usado, leva e traz e `fin_entry_id` |
| `pet_packages` | `company_id` | Pacotes de sessões (total, usadas, validade, situação) e `fin_entry_id` da venda |
| `pet_health` | `company_id` | Carteira: vacinas, vermífugos, antipulgas, exames com próxima dose e data do aviso ao tutor |

## BOUT Restaurant (migration 016)
| Tabela | Escopo | Conteúdo |
|---|---|---|
| `rst_settings` | `company_id` (PK) | Taxa de serviço padrão (centésimos de %) e taxa de entrega |
| `rst_categories` / `rst_items` / `rst_addons` | `company_id` | Cardápio: categorias, itens (preço, cozinha, em falta) e adicionais |
| `rst_tables` | `company_id` | Mesas e lugares |
| `rst_orders` | `company_id` | Comandas numeradas (mesa, balcão, delivery), taxa de serviço, entrega, desconto, situação, total e troco gravados no fechamento, `fin_entry_id`; índice único de comanda aberta por mesa |
| `rst_order_items` | `company_id` | Itens com preço do momento, adicionais (JSON) e situação na cozinha |
| `rst_payments` | `company_id` | Pagamentos de cada comanda por forma |

## BOUT Health (migration 017) · dados administrativos
| Tabela | Escopo | Conteúdo |
|---|---|---|
| `hlt_patients` | `company_id` | Paciente = cliente (único por empresa): nascimento, convênio, carteirinha, contato de emergência, observações administrativas, hash do link do portal |
| `hlt_professionals` | `company_id` | Profissional da agenda (`resource_id` único): especialidade, registro no conselho, repasse (centésimos de %) |
| `hlt_packages` | `company_id` | Pacotes de sessões: total, usadas, valor, validade, situação, `fin_entry_id` |
| `hlt_sessions` | `company_id` | Sessão realizada ou falta, agendamento (único enquanto não estornada), pacote, valor, repasse, lote de repasse, `fin_entry_id`, estorno |
| `hlt_returns` | `company_id` | Retornos com data, motivo administrativo e situação |
| `hlt_payouts` | `company_id` | Lotes de repasse pagos por profissional, `fin_entry_id` da despesa |

## BOUT Restaurant · QR (migration 018)
- `rst_items.photo_data` (data URL da foto), `rst_settings.menu_token` (link geral) e `qr_orders` (pedidos pelo QR ligados), `rst_tables.qr_token` (QR da mesa) e `call_at` (chamada de garçom), `rst_order_items.source` (`staff` ou `qr`).

## BOUT Pet · online (migration 019)
- `pet_pets.photo_data`, `pet_visits.track_token` (link do tutor) e `source` (`staff` ou `online`).
- `pet_visit_photos` (`company_id`, atendimento, foto, `archived_at`).
- `pet_settings` (`company_id` PK): agendamento online ligado, endereço (`slug` único), intervalo, atendimentos simultâneos, antecedência mínima, horários por dia da semana (JSON) e aviso.

## BOUT Marketing (migration 020)
| Tabela | Escopo | Conteúdo |
|---|---|---|
| `mkt_plans` | `company_id` | Planejamento estratégico do período: objetivos, público, posicionamento, canais, orçamento e metas (leads, CPL, ROAS em centésimos de %) |
| `mkt_campaigns` | `company_id` | Campanhas (nome único), canal, objetivo, situação, período, orçamento, planejamento |
| `mkt_spend` | `company_id` | Investimento realizado por data, `fin_entry_id` quando lançado no Finance |
| `mkt_results` | `company_id` | Resultados informados por data com a fonte |
| `mkt_posts` | `company_id` | Calendário editorial: título, canal, formato, data, roteiro, legenda, situação, aprovação, link publicado |
- `crm_deals.campaign_id`: atribuição de negócios do CRM a campanhas.

## BOUT Health · Prontuário (migration 021) · conteúdo clínico criptografado
Todo texto clínico fica em colunas `*_enc` (AES-256-GCM, chave derivada de `APP_KEY` por HKDF; sem `APP_KEY`, chave aleatória em `DATA_DIR/clinical.key`). **Não troque a `APP_KEY` de produção**: o servidor recusa abrir o prontuário com outra chave (`hlt_clinical_key` guarda a impressão digital).
| Tabela | Escopo | Conteúdo |
|---|---|---|
| `hlt_clinical_key` | sistema | Impressão digital da chave de criptografia (linha única) |
| `hlt_anamnesis_templates` | `company_id` | Modelos de anamnese por especialidade, perguntas em JSON (texto, longa, sim/não com detalhe, escolha, número) |
| `hlt_consents` | `company_id` | Consentimento LGPD do paciente: presencial ou pelo link, nome de quem autorizou, versão do texto, revogação |
| `hlt_anamneses` | `company_id` | Anamnese preenchida (versão por modelo), origem (atendimento ou link), `content_enc` = perguntas + respostas + assinatura |
| `hlt_anamnesis_links` | `company_id` | Link público de anamnese: hash do código, validade de 7 dias, uso único, cancelamento |
| `hlt_records` | `company_id` | Registro de atendimento (evolução): rascunho ou assinado, sessão (uma por sessão), `content_enc`, `content_hash` da assinatura, assinante e conselho; assinado não muda |
| `hlt_record_addenda` | `company_id` | Adendos aos registros assinados (criptografados, com hash) |
| `hlt_clinical_photos` | `company_id` | Fotos antes/depois/outras, ligadas ou não a um registro, foto e legenda criptografadas |

## BOUT Barber (migration 022)
| Tabela | Escopo | Conteúdo |
|---|---|---|
| `brb_barbers` | `company_id` | Barbeiro = profissional da agenda (`resource_id` único), comissão em serviços e em produtos (centésimos de %) |
| `brb_tickets` | `company_id` | Comanda numerada: cliente, barbeiro, agendamento (único enquanto não cancelada), dia de Brasília, situação (fila → atendimento → fechada/cancelada), subtotal, desconto, gorjeta, total, assinatura usada, lote da gorjeta paga |
| `brb_ticket_items` | `company_id` | Serviços (da agenda) e produtos (do estoque) com preço do momento, coberto pelo clube, comissão gravada no fechamento, lote de pagamento |
| `brb_payments` | `company_id` | Pagamentos da comanda por forma, `fin_entry_id` |
| `brb_plans` | `company_id` | Planos do clube: mensalidade, usos por mês (nulo = ilimitado), serviços inclusos (JSON) |
| `brb_subscriptions` | `company_id` | Assinaturas (uma ativa por cliente), início, cancelamento com motivo |
| `brb_subscription_charges` | `company_id` | Cobrança mensal gerada no Finance (única por assinatura e mês) |
| `brb_payouts` | `company_id` | Comissões e gorjetas pagas por barbeiro, `fin_entry_id` da despesa |

## BOUT Consulting (migration 023)
| Tabela | Escopo | Conteúdo |
|---|---|---|
| `cns_meetings` | `company_id` | Reuniões de consultoria (agenda própria): online/presencial, solicitada → agendada → realizada/ausência/cancelada, data e hora de Brasília, duração, link (https) ou endereço, consultor (usuário da equipe BOUT), ata, cancelamento com motivo |
| `cns_diagnostics` | `company_id` | Diagnóstico: notas 0–10 por área (JSON), resumo, forças, fraquezas, oportunidades, ameaças, recomendações; rascunho ou publicado (não muda) |
| `cns_plans` | `company_id` | Planejamento estratégico: período, missão, visão, valores, prioridades |
| `cns_goals` | `company_id` | Metas: área, indicador, valores inicial/meta/atual, prazo, situação, responsável, planejamento |
| `cns_actions` | `company_id` | Planos de ação 5W2H: custo em centavos, meta e reunião de origem, `task_id` da tarefa criada |
| `cns_deliverables` | `company_id` | Entregas do consultor: tipo, link e/ou conteúdo, reunião, recebimento |
| `cns_messages` | `company_id` | Mensagens empresa ↔ equipe BOUT (`from_bout`), lida pelo outro lado |
| `cns_setups` | `company_id` | Configuração do app recomendada (migration 047): diagnóstico de referência, módulos recomendados e nomes do menu (JSON), observação, rascunho → recomendada → aplicada, quem aplicou, configuração anterior (`previous_json`) para desfazer |

## BOUT Documents (migration 024)
| Tabela | Escopo | Conteúdo |
|---|---|---|
| `doc_templates` | `company_id` | Modelos com tipo e texto com variáveis `{{...}}` |
| `doc_documents` | `company_id` | Documento numerado por empresa: tipo, situação, cliente, modelo, prazo, valor em centavos, restrito, versão atual, envio, assinatura registrada (data e quem/como), cancelamento |
| `doc_versions` | `company_id` | Texto de cada versão (nunca alterado), nota do que mudou, autor |
| `doc_files` | `company_id` | Arquivos em base64 (até 3 MB), categoria, vencimento, restrito, documento ligado |

## BOUT Finance · detalhes (migration 025)
| Tabela | Escopo | Conteúdo |
|---|---|---|
| `fin_entries` (colunas novas) | `company_id` | `issue_date` (emissão), `payment_method`, `interest_bp` e `fine_bp` (juros ao mês e multa, informativos), `seller_user_id`, `bank_ref` (nº no banco), `reconciled_at`/`reconciled_by` (conferido com o extrato) |
| `fin_attachments` | `company_id` | Anexos do lançamento em base64 (até 3 MB, até 20 por lançamento), arquivados em vez de apagados |

## BOUT Reports (migration 026)
| Tabela | Escopo | Conteúdo |
|---|---|---|
| `rpt_saved` | `company_id` | Relatórios personalizados: nome, relatório, parâmetros (período, comparação, colunas) em JSON, visível para a equipe ou só para quem criou |

## BOUT Automations (migration 027)
| Tabela | Escopo | Conteúdo |
|---|---|---|
| `aut_rules` | `company_id` | Regra: gatilho, nome, ativa, parâmetro (JSON), ação (tarefa/aviso) e destino (JSON), última verificação |
| `aut_runs` | `company_id` | Execução por item (único por regra e chave), assunto, link, resultado ou erro, tarefa criada, tentativas |

## BOUT Inbox (migration 028)
| Tabela | Escopo | Conteúdo |
|---|---|---|
| `ibx_channels` | `company_id` | Número do WhatsApp Business: nome, identificação do número (única entre empresas), conta, telefone exibido, token e chave secreta criptografados (AES-256-GCM, chave derivada de `APP_KEY`), status e último erro |
| `ibx_conversations` | `company_id` | Conversa: canal (NULL = registro manual), origem, contato, telefone/e-mail, cliente, assunto, responsável, status, não lidas, última mensagem, última mensagem do cliente (janela de 24 h), primeira resposta, resolvida em |
| `ibx_messages` | `company_id` | Mensagem recebida, resposta, anotação interna ou evento; id externo do WhatsApp (único por empresa), entrega (registrada, enviada, entregue, lida, falhou, recebida) e erro |
| `ibx_tags` / `ibx_conversation_tags` | `company_id` | Etiquetas (nome, cor) e etiquetas de cada conversa |
| `ibx_quick_replies` | `company_id` | Respostas rápidas: atalho e texto |
| `ibx_settings` | `company_id` | Distribuição (manual ou rodízio), atendentes do rodízio e último atendente |

## BOUT Legal (migration 029)
| Tabela | Escopo | Conteúdo |
|---|---|---|
| `lgl_professionals` | plataforma | Advogados da rede BOUT: conta (usuário), nome, OAB (número + UF, única), áreas, apresentação, ativo |
| `lgl_requests` | `company_id` | Solicitação: número, título, área, urgência, resumo (visível à equipe BOUT), detalhes criptografados, status, profissional, contratado em, encerrado em |
| `lgl_proposals` | `company_id` | Proposta do profissional: escopo, honorários (centavos), condições, validade, status e quem decidiu |
| `lgl_events` | `company_id` | Prazos (data) e reuniões (data e hora, link) do caso, com status |
| `lgl_messages` | `company_id` | Mensagens privadas e eventos do histórico (texto criptografado), de quem (empresa/profissional), leitura |
| `lgl_files` | `company_id` | Arquivos do caso (até 3 MB, conteúdo criptografado) |
| `lgl_request_docs` | `company_id` | Documentos do BOUT Documents vinculados ao caso |

## BOUT Accounting (migration 030)
| Tabela | Escopo | Conteúdo |
|---|---|---|
| `acc_professionals` | plataforma | Contadores da rede BOUT: conta, nome, CRC (número + UF, único), escritório, apresentação, ativo |
| `acc_links` | `company_id` | Vínculo empresa ↔ contador: origem (convite/rede), status (pendente, ativo, recusado, encerrado), honorário mensal informado, início e fim (um pendente/ativo por empresa) |
| `acc_hires` / `acc_proposals` | `company_id` | Pedido de contador pela rede (regime, funcionários) e propostas (escopo, honorário mensal, condições, decisão) |
| `acc_files` | `company_id` | Documentos da empresa, documentos fiscais, guias (vencimento, valor, paga, lançamento no Finance) e relatórios, conteúdo criptografado, por vínculo |
| `acc_obligations` | `company_id` | Calendário de obrigações: esfera, vencimento, mensal, status |
| `acc_tickets` | `company_id` | Solicitações numeradas com resposta do contador |
| `acc_messages` | `company_id` | Mensagens privadas e histórico (criptografados), por vínculo |

## BOUT Website (migration 031)
| Tabela | Escopo | Conteúdo |
|---|---|---|
| `web_sites` | `company_id` (uma por empresa) | Endereço (único), rascunho e versão publicada (JSON), publicada, publicada em/por, enviar ao CRM, domínio próprio anotado |
| `web_leads` | `company_id` | Contato ou pedido de orçamento: nome, e-mail, telefone, mensagem, item, autorização de contato comercial, negociação criada no CRM, status |

## BOUT Academy (migration 032)
| Tabela | Escopo | Conteúdo |
|---|---|---|
| `aca_courses` | `owner_company_id` (NULL = BOUT) | Curso: título, categoria, nível, descrição, instrutor, capa, plano mínimo (cursos BOUT), status |
| `aca_lessons` | via curso | Aulas: ordem, título, link do vídeo e endereço incorporado (YouTube/Vimeo), texto, duração |
| `aca_materials` | via curso | Materiais complementares (até 3 MB) |
| `aca_tracks` / `aca_track_courses` | `owner_company_id` | Trilhas e a ordem dos cursos |
| `aca_progress` / `aca_enrollments` | `company_id` + pessoa | Aulas concluídas; início, última aula, último acesso e conclusão do curso |
| `aca_favorites` / `aca_reviews` | `company_id` + pessoa | Favoritos; avaliação (1 a 5) e comentário, uma por pessoa e curso |

## BOUT Live (migration 033)
| Tabela | Escopo | Conteúdo |
|---|---|---|
| `lv_events` | plataforma (BOUT) | Live: título, descrição, apresentador, início (Brasília), duração, plano mínimo, status (agendada, ao vivo, encerrada, cancelada), link e endereço incorporado da transmissão e da gravação, início e fim reais |
| `lv_views` | `company_id` + pessoa | Histórico: assistiu ao vivo ou a gravação, primeira e última vez |

## BOUT Commerce (migration 034)
| Tabela | Escopo | Conteúdo |
|---|---|---|
| `cm_channels` | `company_id` | Canal: tipo, nome, comissão (bp), tarifa fixa por unidade, impostos (bp), prazo de repasse; Mercado Livre: conta, tokens criptografados (chave derivada de APP_KEY), status e última sincronização |
| `cm_listings` | `company_id` | Anúncio: canal, produto do estoque, título, código no canal, preço, frete, embalagem e publicidade por venda, situação |
| `cm_orders` | `company_id` | Pedido: número, canal, nº no canal, origem (manual, planilha, Mercado Livre), cliente, data, situação, valores da venda e custos (centavos), envio, motivo de cancelamento/devolução, baixa no estoque, conta a receber |
| `cm_order_items` | `company_id` | Itens: anúncio, produto, título, SKU, quantidade, preço e custo unitário (custo médio no momento) |
| `cm_oauth_states` | `company_id` | Estado temporário (15 min) da conexão com o Mercado Livre |

## White Label (migration 035)
| Tabela | Escopo | Conteúdo |
|---|---|---|
| `wl_settings` | `company_id` | Remover identificação BOUT, rodapé das páginas públicas (texto, e-mail, telefone), logo e rodapé dos PDFs, domínio próprio pedido e data do pedido |

## Endereço do cliente (migration 036)
Colunas novas em `customers`: `zip` (CEP, 8 números), `street`, `number`, `complement`, `district`, `state` (UF). `city` já existia. Preenchidas pela busca de CEP (`GET /api/v1/cep/:cep`, ViaCEP/BrasilAPI, sem tabela própria).

## BOUT Commerce · Mercado Livre (migration 037)
Colunas novas em `cm_listings`: `permalink` (link do anúncio no canal), `ext_status` (situação no canal), `sync_stock` (estoque automático, 0/1), `pushed_qty` (último estoque enviado), `last_push_at`, `last_push_error`. Índice `cm_listings_ext` (empresa, canal, código do anúncio).

## BOUT Commerce · Shopee (migration 038)
`cm_orders` recriada com `source` aceitando também `shopee` e `amazon` (mesmas colunas e índices; itens preservados). Coluna nova em `cm_listings`: `ext_variations` (0/1, anúncio com variações no canal: preço e estoque ajustados lá). A conexão usa `cm_channels` (`ext_user_id` = shop_id) e `cm_oauth_states`, como no Mercado Livre.

## BOUT Commerce · Amazon (v0.36.0, sem migration)
Usa as mesmas tabelas: `cm_channels` (`ext_user_id` = selling_partner_id), `cm_oauth_states`, `cm_orders` (`source` = `amazon`, já aceito pela 038) e `cm_listings` (`external_id` = SKU do vendedor, `permalink` = página do ASIN).

## Profissionais parceiros (v0.38.0, migration 039)
- `ptn_links`: empresa × serviço (`legal`/`accounting`) × profissional (id de `lgl_professionals` ou `acc_professionals`); um ativo por serviço (`ended_at` nulo).
- `ptn_meetings`: reuniões marcadas pelo profissional (`starts_at` local, `duration_min`, `meeting_url` https, `status` scheduled/done/canceled).
- `ptn_reports`: relatórios (título, período, resumo, link https; `archived_at`).

## Automações como configuração (v0.38.0, migration 040)
`automations` passa a `always_on` e entra em todos os planos (`plan_modules`).

## Anotações com dia e hora (v0.39.0, migration 041)
`user_notes` ganha `remind_at` (AAAA-MM-DDTHH:MM, horário local), `notified_at` (lembrete enviado no sino) e `block_id` (bloqueio criado em `sch_blocks`, arquivado ao remarcar/apagar).

## Sala de arquivo e uso da IA fora do chat (v0.39.0, migration 042)
- `doc_files` ganha `doc_date` (data do documento, usada nos filtros e relatórios), `title`, `party`, `ref_number`, `amount_cents`, `summary` e `scanned` (1 = dados lidos pela IA). Índice `(company_id, doc_date)`.
- `ai_usage`: cada uso da BOUT IA fora do chat (`doc_scan`, `mkt_ideas`) com tokens; conta 1 crédito do mês junto com as perguntas do chat.

## Agenda de cada profissional (v0.40.0, migration 043)
- `cns_consultants`: consultores BOUT que os clientes podem escolher (uma conta de usuário por consultor, nome, especialidade, apresentação, ativo).
- `pro_agendas`: agenda de um profissional em um serviço (`kind` consulting/legal/accounting + id do profissional em `cns_consultants`, `acc_professionals` ou `lgl_professionals`), com link fixo da sala, duração da reunião, antecedência mínima (horas) e prazo (dias).
- `pro_hours`: horários de atendimento por dia da semana (minutos desde 00:00, horário de Brasília).
- Índice `cns_meetings (consultant_user_id, status, starts_at)` para achar os horários ocupados.

## Funcionário IA (v0.41.0, migration 044)
- `agent_settings`: configuração por empresa (ligado, nome, tom, o que precisa saber, forma de pagamento, o que pode fazer, horas do lembrete, hora e telefone do resumo do dono).
- `ibx_conversations`: + `ai_paused`, `ai_note`, `ai_day` (dia do último crédito gasto), `followup_at`, `followup_topic`, `followups_sent`; índice `ibx_conv_followup`.
- `ibx_messages`: + `by_ai`.
- `wa_templates`: modelos Meta por canal e finalidade (reminder, followup, charge, owner_report) com situação da aprovação.
- `agent_actions`: registro do que o funcionário fez, com `dedupe_key` única por empresa (evita lembrete repetido).
- `ai_usage`: `user_id` pode ser nulo e `feature` aceita 'agent' (reconstruída).

## Base modular: perfis profissionais e repetição segura (v0.46.0, migration 048)
- `profiles`: registro dos perfis profissionais (chave, nome, versão atual, estado `planned`/`available`, definição em JSON: módulos, nomes do menu, categorias de receita, tema). Sincronizado do catálogo (`server/catalog.js`) a cada início.
- `profile_versions`: cada versão publicada de cada perfil (chave + versão), com a definição daquela versão.
- `company_profiles` (`company_id`): perfil da empresa, versão com que foi configurada, `team_mode` (solo/team) e os nomes do menu que o perfil colocou (para trocar só esses numa troca de perfil).
- `company_profile_history` (`company_id`): cada aplicação de perfil (migração, onboarding, troca), com o que mudou (módulos ligados, nomes, categorias criadas) e quem fez.
- `idempotency_keys` (`company_id`, `user_id`, `key`): requisições com o cabeçalho `Idempotency-Key` (o app manda em todo POST); a repetição devolve a resposta guardada. Apagadas depois de 7 dias pela rotina de limpeza.
- Migração validada sobre base com dados anteriores (teste `tests/profiles.test.js`): empresas com segmento recebem o perfil versão 1 (solo quando "Só eu"), sem mudar módulos, nomes do menu nem dados.
## Perfil Barbeiro (v0.47.0, migration 049)
- `brb_barbers`: + `chair` (cadeira).
- `brb_tickets`: + `started_by` (quem chamou), `queue_pos` (ordem da fila organizada pelo atendente; nulo = ordem de chegada); índice `brb_tickets_queue`.
- `brb_plans`: + `pending_json`, `pending_from` (mês em que as regras novas passam a valer), `pending_by`.

## BOUT Estética (v0.48.0, migration 050)
| Tabela | Escopo | Conteúdo |
|---|---|---|
| `est_evaluations` | `company_id` | Avaliação do profissional (queixa, avaliação, sugestão), rascunho → concluída (não muda depois), autor e horário |
| `est_packages` | `company_id` | Proposta/pacote: procedimento, sessões vendidas, valor, sala e equipamento padrão, validade, origem (manual/import) |
| `est_sessions` | `company_id` | Sessão do pacote ligada ao agendamento da Agenda (agendada, realizada, cancelada); só a realizada baixa o saldo |
| `est_payments` | `company_id` | Pagamentos do pacote (saldo financeiro), com lançamento no Financeiro quando ativo |
| `est_image_consents` | `company_id` | Autorização de imagem por finalidade (acompanhamento, divulgação, ensino), revogável |
| `est_images` | `company_id` | Imagens (base64, PNG/JPG/WEBP até 3 MB) com finalidade, pacote e origem |
| `est_imports` / `est_import_items` | `company_id` | Importação conferida: cada linha com situação, motivo do erro, tentativas e o que foi criado; liberação para operar |

## BOUT Personal (v0.49.0, migration 051)
| Tabela | Escopo | Conteúdo |
|---|---|---|
| `fit_students` | `company_id` | Aluno (cliente), objetivo, personal, hash do link do aluno |
| `fit_plans` | `company_id` | Ficha com versão: rascunho → publicada → versão anterior; `based_on` aponta a versão de origem |
| `fit_workouts` / `fit_exercises` | `company_id` | Treinos A/B e exercícios (séries, repetições, carga × 100 com unidade, descanso) |
| `fit_schedule` | `company_id` | Treinos previstos (aluno, data, treino); base do indicador concluídos ÷ previstos |
| `fit_executions` | `company_id` | Execução de um treino num dia (versão da ficha, origem aluno/personal, em andamento/concluída) |
| `fit_execution_sets` | `company_id` | Cada série: prescrito (congelado) e feito lado a lado, salvo em; única por execução, exercício e série |

## Funcionário IA 24 horas (v0.49.2, migration 052)
- `agent_settings`: + `resume_after_min` (5 a 1440; nulo = a IA só volta quando alguém devolver).
- `ibx_conversations`: + `ai_paused_by` (human = equipe respondeu; ai = IA passou para a equipe; limit = créditos/mensagens demais; manual = botão "Pausar IA") e `ai_paused_at`.

## Perfil Fisioterapeuta (v0.50.0, migration 053)
- `hlt_packages` (plano de sessões): + `goal_enc` (objetivo funcional criptografado, contexto `goal:<id>`), `reeval_due` (próxima reavaliação), `reeval_every_days` (7 a 365).
- `hlt_records`: + `kind` (evaluation, evolution, reevaluation), `origin` (manual, import), `external_ref` (referência do sistema de origem; única por paciente), `seq` (ordem por paciente), `package_id` (plano).
- Parcelas do pacote: um `fin_entries` por parcela ("Pacote X · Paciente · 1/3"); `hlt_packages.fin_entry_id` aponta para a 1ª.

## Perfil Psicólogo (v0.51.0, migration 054)
- `hlt_patients`: + `session_price_cents` (valor por sessão quando o agendamento não tem valor), `payer_name`, `payer_document` (só dígitos, CPF ou CNPJ), `payer_phone`, `payer_email` (responsável financeiro: recebe o recibo).
- `hlt_records`: + `private` (1 = anotação restrita: só `created_by` lê, inclusive fotos ligadas ao registro).
- Honorários são `fin_entries` (document 'Health' ou 'Pacote') ligados ao paciente pelo cliente; `hlt_sessions.fin_entry_id` marca a sessão já cobrada.

## Perfil Dentista (v0.52.0, migration 055)
- `dnt_findings`: achado por dente (FDI 11–48 e 51–85), `dentition` (permanent/deciduous), `face` (O, M, D, V, L ou nulo = dente inteiro), `condition`, `notes_enc` (criptografada, contexto `dnt_finding:<id>`), `status` (active/treated), `treated_item_id`.
- `dnt_plans`: plano de tratamento (status draft, sent, decided, closed, canceled; `current_version`; `unit_id` para o indicador por unidade).
- `dnt_plan_versions`: versão do orçamento (`total_cents`, `sent_at` = safra do indicador, `decided_at`, `signer_name`); versão apresentada não muda.
- `dnt_plan_items`: item por versão (dente, face, procedimento, valor, `finding_id`, status proposed/approved/declined/scheduled/done/canceled, `appointment_id`, `done_at`, `done_by`).

## Perfil Médico de consultório (v0.53.0, migration 056)
- `hlt_encounters`: atendimento (paciente, profissional, agendamento, unidade, modalidade in_person/telehealth/home, status waiting/in_progress/done/canceled, `arrived_at`/`started_at`/`ended_at` com autor, `record_id`, `session_id`, `return_id`). Um por agendamento.
- `hlt_records`: + `draft_rev` (revisão do rascunho; salvar com revisão antiga devolve 409) e `encounter_id`.
- `sch_import_batches` e `sch_import_rows`: importação de agenda (linha, referência de origem única quando importada, data, hora, status imported/skipped/error, erro, agendamento criado).

## Perfil Nutricionista (v0.54.0, migration 057)
- `nut_evaluations` (data, observações criptografadas) e `nut_measures` (tipo, nome quando "outra", valor, unidade, data, autor).
- `nut_plan_versions`: versão do plano (status draft/published/superseded; conteúdo criptografado com dias, refeições, porções e substituições; contagens; `published_at`/`published_by`). Índices únicos: uma versão liberada e um rascunho por paciente.
- `nut_links`: link do paciente (hash para abrir; código cifrado para reenviar). `nut_deliveries`: entrega da versão (whatsapp/manual, pending/sent/error, tentativas, último erro).

## Perfil Veterinário (v0.55.0, migration 058)
- `pet_pets`: + `identifier` (microchip ou registro).
- `vet_records`: registro do prontuário animal (pet, tutor no momento, atendimento, tipo consult/vaccine/exam/procedure/note, status draft/signed, conteúdo criptografado `vet:<id>`, `draft_rev`, assinatura, `released_at` = liberado ao tutor). Um por atendimento.
- `vet_weights` (peso em gramas com data), `vet_attachments` (imagem/PDF criptografado, sha256), `vet_returns` (retorno por animal: pending/done/canceled), `vet_tutor_links` (link do tutor, hash).
- Vacina informada na assinatura vai para `pet_health` (kind vaccine, próxima dose) e entra nos lembretes do próprio animal.

## BOUT Academy: vídeos e guias (v0.56.0, migration 059)
- `aca_videos`: vídeo enviado (dono: empresa ou BOUT), nome, tipo (mp4/webm/mov), tamanho, bytes recebidos, status uploading/ready. Arquivo em `DATA_DIR/academy-videos/<id>.bin`.
- `aca_lessons.video_id`: aula com vídeo enviado (alternativa ao link do YouTube/Vimeo).
- `aca_courses`: + `guide_key` (único), `guide_version`, `profile_key` (cursos-guia da BOUT por profissão).

## Aula em vídeo por área (v0.57.0, migration 060)
- `aca_area_videos`: `area` (rota do app, ex.: saude, financeiro) → `video_id` (vídeo da BOUT em `aca_videos`), título, duração, quem atualizou.

## Perfil Mecânico automotivo (v0.58.0, migration 061)
- `ops_vehicles`: veículo do cliente; placa única por empresa, modelo, ano, cor, última quilometragem.
- `ops_orders` + `vehicle_id`, `km` (quilometragem na entrada).
- `ops_items` + `approval` (pending/approved/declined), `decided_at`, `executed_at`, `executed_by`, `technician_id`, `hours_m` (horas × 1000).
- `ops_inspection_lines`: item da vistoria (área, constatação, gravidade ok/attention/urgent); `client_ref` único por OS torna a confirmação idempotente.
- `ops_inspection_photos`: foto registrada com a linha; `status` pending → uploaded quando o arquivo chega (`attachment_id` em `ops_attachments`).

## Perfil Comerciante de autopeças (v0.59.0, migration 062)
- `stk_products` + `manufacturer` (fabricante), `location` (prateleira / posição física).
- `ap_cross_refs`: código equivalente da peça (`kind` original/parallel/manufacturer), `code_norm` só letras e números para a busca.
- `ap_applications`: aplicação por veículo (marca, modelo, `year_from`–`year_to`, motor, posição, `qty_m` por veículo, `source`, `status` unconfirmed/confirmed, quem confirmou). `ap_files`: comprovante da aplicação.
- `ap_requests`: pedido de balcão (draft/pending/done/canceled). `ap_request_lines`: linha reservada/em falta/entregue/liberada; `immediate` = atendida na hora (base do indicador); `client_ref` único por pedido.
- `ap_channel_stock`: saldo anunciado por canal (`source` manual enquanto não houver integração). `ap_adjustments`: contagem do estoquista (pending) → aprovada/recusada pelo gestor.

## Perfil Lojista de vestuário (v0.60.0, migration 063)
- `vt_models`: modelo (nome, referência única por empresa, categoria, preço, custo, foto opcional).
- `stk_products` + `model_id`, `color`, `size`: cada variante é um produto do estoque (único por modelo + cor + tamanho).
- `vt_receipts` / `vt_receipt_lines`: recebimento em grade; linha ok (entra), divergent (pendente) ou corrected (autorizada pelo gestor, `applied_m` = o que entrou). `client_ref` torna o envio repetível.
- `vt_exchanges`: troca (variante que volta, variante que sai, preços, `diff_cents`, forma de acerto, motivo, venda ligada, movimento de caixa ou lançamento no financeiro).

## Onboarding guiado (v0.62.0, migration 064)
- `onboarding_answers`: uma linha por empresa (`company_id` é a chave) com `answers_json`:
  - segmento, modo de equipe, colaboradores e unidades;
  - objetivos;
  - o que a empresa faz (`flags`);
  - perfil: canais, cobrança, onde atende, o que atrapalha, especialidade e o texto buscado.
  - Atualizada quando o onboarding é refeito.

## Funcionário IA: nome no Instagram (v0.68.0, migration 066)
- `agent_settings.instagram_name`: nome da IA no Direct (2 a 40 letras). Vazio usa `name`.

## Apresentação da BOUT (v0.69.0, migration 067)
- `presentation_layout`: uma linha (`id = 'official'`) com o agrupamento oficial dos perfis em segmentos (`layout_json`: groups e order). Só a equipe BOUT muda.
- `presentation_user_layouts`: "minha seleção" de cada pessoa por empresa (`layout_json`: groups, order e hidden).
- O número de perfis vem do catálogo (`profiles` disponíveis, sem "Outro segmento"), nunca destas tabelas.

## Planos e limites (v0.72.0, migration 068)
- `plan_modules` e `plan_benefits` atualizados: profissões em todos os planos; Relatórios a partir do Essential; BOUT IA, Automações, Site e Lives a partir do Growth; Jurídico, Contábil e Marca própria no Enterprise.
- `company_modules` não muda: o que a empresa ligou fica guardado e volta ao subir de plano.
- Os limites (equipe, profissionais na agenda, unidades, clientes) ficam no catálogo (`PLANS[].limits`) e são conferidos em `server/limits.js`; não há tabela nova.

## Ganhos da equipe e comissões (v0.73.0, migration 069)
- `com_settings`: política da agenda por empresa (`staff_book`, `staff_block`).
- `com_rules`: regra por profissional (`resource_id` nulo = todos) e serviço (`service_id` nulo = qualquer); `kind` percent|fixed, `rate_bp` ou `fixed_cents`, `base` gross|net, `trigger_on` done|received, vigência `valid_from`/`valid_to`, `version` e `previous_id`, `reason` para retroativa.
- `com_tickets` (atendimento; `ref` único por empresa, `appt:<id>` quando vem da agenda), `com_items` (serviços, valor e desconto) e `com_parts` (quem fez e fração em centésimos de %; soma 10000).
- `com_receipts`: recebimentos com `ref` única por empresa; estorno por `reversed_at`.
- `com_entries`: lançamentos (commission|adjustment) com a regra aplicada congelada em `rule_json`; `event_key` único por empresa garante que repetir o evento não duplica; status accrued|approved|paid|void.
- `com_closings`: fechamento por profissional; `fin_entry_id` quando o Financeiro está ativo; `paid_on`/`paid_ref`.
- `com_disputes`: contestações do profissional, visíveis só à proprietária.

## Universo BOUT (v0.74.0, migration 070)
- `lv_registrations` (company_id, user_id, event_id): inscrição de cada pessoa numa live. A live inscrita aparece na Agenda dessa pessoa; cancelar a inscrição apaga só esta linha.
- O Universo BOUT não tem outras tabelas: "Meus serviços", "Benefícios" e os compromissos BOUT da Agenda são lidos de `cns_*`, `lgl_*`, `acc_*`, `ptn_*`, `lv_*`, `aca_*` e `plan_benefits` (`server/universe.js`).

## Relatórios dentro de cada área (v0.75.0, migration 071)
- Sem tabelas novas. O módulo `reports` passa a ser do núcleo (`is_core=1`, `always_on=1`) e entra em `plan_modules` de todos os planos.
- Acesso a cada relatório = módulo da área ativo + permissão da área (ex.: `finance.view`, `schedule.view_all`); `reports.manage` continua só para salvar relatórios personalizados.

## Monte seu app: partes de um módulo (v0.78.0, migration 072)
- `company_module_sections` (empresa): `company_id`, `module_key`, `section_key`, `enabled`, `changed_at`, `changed_by`; chave (empresa, módulo, parte). Sem linha = parte ligada.
- As partes possíveis ficam em `MODULE_SECTIONS` (`server/catalog.js`): todas as áreas com abas do menu (v0.80.0). Parte com 4º campo (perfil) só existe para empresas daquela profissão; "!perfil" = todas menos aquela. Esconder uma parte não apaga nem bloqueia dados: só tira a aba da tela e do modo foco.
- Rota: `PUT /modules/:key/sections/:section` (`modules.manage`, auditada). O `/bootstrap` devolve `hiddenSections` e `sections`.

## Ordem de serviço completa (migration 073)
- `ops_services` (`company_id`): catálogo de serviços com `price_cents`, `cost_cents` e `minutes`. Nome único por empresa, sem diferenciar caixa e acento (verificado no servidor). Arquivar tira o serviço da busca.
- `ops_items.service_id`: serviço do catálogo que originou o item. O preço fica gravado no item, então mudar o catálogo não altera OS antigas.
- `ops_payments` (`company_id`, índices por data e por OS): recebimentos da OS (`method` igual a `fin_entries.payment_method`, `paid_date`, `account_id`, `fin_entry_id`). O estorno preenche `archived_at`, `archive_reason` e `archived_by` e nunca apaga. No Financeiro, o lançamento é cancelado, ou volta a ficar em aberto se era a conta a receber da entrega.
- Recebido da OS = pagamentos ativos + a conta a receber da entrega, quando ela foi baixada direto no Financeiro.
- `ops_attachments.stage`: `entry` para as fotos de entrada (`service` e `delivery` ficam reservados).
- `ai_usage.feature` aceita `os_voice` (pedido falado montado pela BOUT IA).
- Função SQL `bout_fold(texto)`, registrada em `server/db.js`: minúsculas e sem acento, para as buscas.

## OS: entrada direta e anotação do mecânico (migration 074)
- `ops_orders.no_approval` (0/1): OS aberta direto em execução, sem aprovação do cliente; itens incluídos depois já entram autorizados e a OS não volta para orçamento.
- `ops_orders.note_pending_at`: anotação do mecânico (pedido falado) esperando alguém montar o pedido; limpa em "Pedido montado". Índice `idx_ops_orders_note (company_id, note_pending_at)`.

## OS: montar o pedido (migration 075)
- Permissão `operations.parts` (módulo operations): incluir, alterar e retirar itens da OS e marcar "Pedido montado". Dada ao papel de sistema Estoquista (com `operations.view`) e a Proprietário, Administrador, Gestor e Financeiro.

## Marketing: mídia e publicação automática (migration 076)
- `mkt_posts`: `auto_publish` (0/1), `publish_state` (NULL, processing, error), `publish_error`, `publish_attempts`, `ig_container_id` (preparação na Meta), `publishing_at` (trava do agendador). Índices `mkt_posts_due` e `mkt_posts_assignee` (agenda individual).
- `mkt_post_media`: foto (JPG) ou vídeo (MP4/MOV) da publicação, com `company_id`, `post_id`, `kind`, `size`, `received` e `status` (uploading/ready) do envio em partes e `token` (link público aleatório para a Meta baixar). O arquivo fica em `DATA_DIR/marketing-media/<id>.bin`. Retirar arquiva (`archived_at`).

## BOUT Fiscal (v0.84.0, migration 077)
- `fiscal_settings`: uma linha por empresa. Guarda o ambiente (`homologacao` ou `producao`) e os tokens da Focus NFe criptografados por ambiente (`token_*_enc`, AES-256-GCM com chave derivada de APP_KEY), com os 4 últimos caracteres (`token_*_hint`) e a data da conferência (`verified_*_at`). Também guarda `emitter_json` (CNPJ, IE, IM, regime, endereço, código IBGE) e `defaults_json` (CFOP, CSOSN/CST, PIS/COFINS, LC 116, ISS).
- `fiscal_notes`: cada nota (`nfe`, `nfce` ou `nfse`) com `company_id`, `environment` e `ref` (referência única enviada à Focus). Guarda a origem (`manual`, `pdv` ou `os`, mais `origin_id` e `origin_label`), o destinatário e `total_cents`, e a situação: `processing`, `authorized`, `error` ou `canceled`. Também guarda número, série, chave, código de verificação, `status_sefaz`, a mensagem, os caminhos dos arquivos na Focus, `payload_json` (o que foi enviado), o cancelamento e o controle da consulta (`last_checked_at`, `check_attempts`). O índice único `fiscal_notes_origin_live` impede duas notas válidas do mesmo tipo para a mesma venda ou OS. Notas nunca são apagadas.
- `fiscal_events`: o histórico da nota (`emit`, `status`, `cancel`, `cce`, `error`), com texto, número da carta de correção e caminhos do XML e do PDF.
- `stk_products`: `ncm` (8 números), `cest` (7), `fiscal_origin` (0 a 8) e `cfop` (CFOP próprio de saída; vazio usa o padrão).

## Autopeças: pagamento na entrega do balcão (v0.85.0, migration 078)
- `ap_requests`: `total_cents` (valor entregue), `payment` (`now` recebido na entrega, `later` a prazo, `none` sem cobrança), `payment_method` (mesmos valores do financeiro) e `fin_entry_id` (lançamento de receita gerado na entrega).
- Exclusão de itens arquivados (v0.85.0, sem migration): `DELETE` só quando o item está arquivado e nenhuma outra tabela aponta para ele, exceto os filhos de configuração listados em `server/trash.js`. A auditoria guarda os dados do item excluído.

## Oficina: orçamento antes da OS (v0.86.0, migration 079)
- `ops_budgets`: orçamento com número próprio por empresa (não consome número de OS). Guarda `client_ref` (o mesmo aparelho não cria dois), cliente, veículo, `plate`, `car`, `km` e `km_previous` (leitura anterior, para conferir), queixa, prazo, validade e desconto. A situação vai de `draft` para `awaiting`, `approved`, `rejected` ou `canceled`. Também guarda `version`, o link preso à versão (`approval_token_hash`, `token_version`), a decisão (`decided_*`, `approved_total_cents`) e `order_id`. O índice único `ops_budgets_order` faz cada orçamento gerar uma única OS.
- `ops_budget_items`: peças e serviços com aprovação por item (`pending`, `approved`, `declined`) e `order_item_id` (a linha copiada para a OS).
- `ops_budget_photos`: fotos da chegada, registradas antes do envio (`pending` → `uploaded`). Têm `client_ref` único por orçamento (reenviar não duplica) e `attachment_id` (a cópia na OS, com estágio `entry`).
- `ops_budget_events`: histórico imutável (criação, versões, envio, decisões com o retrato dos itens, conversão e complemento).
- `ops_orders.budget_id`: de qual orçamento a OS veio.

## Oficina: fila e pátio (v0.87.0, migration 080)
- `ops_boxes`: boxes, elevadores e vagas da oficina (`kind`), com posição e arquivamento.
- `ops_orders`: `box_id`, `promised_at` (data e hora local combinada; também atualiza `due_date`), `block_reason` (parts, approval, customer, third_party, tool, other), `block_note` e `blocked_at`.
- `ops_promises`: histórico da promessa de entrega (`old_value`, `new_value`, `reason`, quem e quando).
- `ops_items`: `work_state` (todo, doing, paused, done), `work_started_at`, `run_since` (desde quando está ativa), `active_ms` (tempo produtivo acumulado) e `pause_reason`.
- `ops_item_logs`: cada início, pausa (com motivo), retomada, conclusão e desfazer de uma tarefa, com o horário (`at`, que pode vir do aparelho dentro de 24 h) e o tempo acumulado. Nunca é alterado.

## Estoque: NF de entrada (v0.90.0, migration 081)
- `stk_nfe_entries`: NF-e de compra importada pelo XML. Guarda `chave` (única por empresa: a mesma NF não entra duas vezes), número, série, emissão, fornecedor (`supplier_id`, nome, CNPJ/CPF), total, unidade de entrada e o XML. A situação vai de `pending` para `received` (com `received_at`/`received_by`) ou `canceled` (com `cancel_reason`). `payables_created` conta as duplicatas lançadas em contas a pagar.
- `stk_nfe_items`: itens da NF com código do fornecedor, EAN, NCM, CFOP, unidade, quantidade (`qty_m`), custo unitário e total já com desconto. `action` diz o que fazer (`link` a um produto, `create` cadastra na entrada, `ignore` não entra) e `match_by` como o produto foi achado (supplier_code, barcode, sku ou manual).
- `stk_supplier_codes`: código do produto em cada fornecedor (CNPJ) → produto da loja, aprendido a cada entrada; a próxima NF já vem ligada.
- A entrada gera movimentos `purchase` com `ref_type = 'nfe_entry'` (atualiza o custo médio).

## Cadastros: vendedores (v0.91.0, migration 082)
- `pdv_sellers`: por pessoa da equipe, `commission_bp` (comissão própria; NULL usa a padrão do PDV), `goal_cents` (meta de vendas do mês) e `active` (0 = não aparece como vendedor no caixa). A comissão de cada venda continua gravada em `pdv_sales.commission_bp` no momento da venda.

## PDV: pedidos de venda e propostas (v0.92.0, migrations 083 e 084)
- `sal_orders`: pedido (`kind = order`) ou proposta (`quote`), com numeração própria por tipo. Cliente, vendedor, unidade do estoque, datas (venda, prevista, validade), situação (open, attended, approved, rejected, canceled), itens/desconto/frete/total em centavos, `commission_bp`, forma e condição de pagamento, `installments_json` (parcelas que somam o total), categoria, transportador e `freight_mode`, observações, `stock_applied_at` e `fin_applied_at` (o que está lançado), `source_id` (proposta de origem ou pedido clonado) e `converted_order_id`.
- `sal_order_items`: itens (sempre produtos do estoque) com quantidade, preço, desconto e total.
- `sal_order_entries`: contas a receber geradas pelo pedido (estornar cancela as que não foram recebidas).
- `fiscal_notes.origin` aceita `order` (migration 084 refaz a tabela só para o CHECK novo; notas e eventos preservados). Estoque do pedido: movimentos `sale`/`return` com `ref_type = sal_order`.

## PDV: logística reversa (v0.93.0, migration 085)
- `sal_returns`: devolução numerada por empresa, ligada ao pedido (`order_id`) e ao cliente, com motivo, situação (requested, in_transit, received, finished, canceled), transportadora e código de rastreio, valor, `restocked` (voltou ao estoque), reembolso (`refund_method`, `refund_cents`, `fin_entry_id` da conta a pagar) e as datas de cada etapa.
- `sal_return_items`: itens devolvidos (`order_item_id`, produto, quantidade e valor líquido). A soma das devoluções não canceladas nunca passa da quantidade vendida. A volta ao estoque gera movimento `return` com `ref_type = sal_return`.

## OS: lançamentos pelo ⋮ (v0.95.0, sem migration)
- `ops_orders.stock_applied_at` pode ser preenchido antes da conclusão ("Lançar estoque") e zerado no estorno. O estoque da OS é a soma dos movimentos `stk_moves` com `ref_type = ops_order`: conclusão e cancelamento acertam a diferença para as peças autorizadas (ou para zero).
- `ops_orders.fin_entry_id` pode ser criado pelo "Lançar contas" (conta a receber em aberto com o saldo da OS) e desligado no estorno (a conta fica cancelada em `fin_entries.canceled_at`, nunca apagada).

## Busca padrão (v0.97.0, sem migration)
- Função SQL `bout_match(texto, busca)` registrada na abertura do banco (`server/textmatch.js`; a mesma regra roda na tela em `public/js/textmatch.js`): cada palavra da busca precisa ser o começo de uma palavra do texto, ou estar no meio quando é número/código, ou ser parecida (distância de edição 1, ou 2 para 8+ letras). As rotas montam o texto com `D.matchSql(col1, col2, ...)`.
- Peças: `stock.productSearch` combina o cadastro do produto com `ap_applications` (ano dentro de `year_from`–`year_to`) e `ap_cross_refs`; `stock.similarProducts` acha outras peças com o mesmo `code_norm`.
