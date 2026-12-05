# Autopeças e Oficina: mapa do que já existe (etapa 1)

Inventário feito em 05/12/2026, antes da atualização "Autopeças e Oficina Mecânica", lendo o código, as tabelas e os testes. **Ação** diz o que fazer com cada requisito:
- **reutilizar**: já atende;
- **estender**: existe e precisa crescer;
- **acrescentar**: não existe.

## Base atual
- **Oficina** (perfil `oficina`, módulo `operations`):
  - Telas em `public/js/pages/os.js`: Hoje, Entrada de veículo, Ordens de serviço, Serviços e preços, Vendas por mecânico, Caixa e Relatório.
  - Servidor em `server/operations.js` e `server/workshop.js`.
  - Tabelas `ops_orders`, `ops_items` (aprovação por item), `ops_vehicles` (placa única por empresa, `last_km`), `ops_inspection_lines` e `ops_inspection_photos` (foto registrada antes do envio, reenvio só da que falhou), `ops_attachments` (estágio entry/service/delivery), `ops_payments`, `ops_events` e `ops_services`.
  - Link público de aceite em `/os/:token` (`os.html` e `os-public.js`), com aprovação parcial por item.
- **Autopeças** (perfil `autopecas`, módulo `stock`):
  - Abas Hoje, Balcão e Aplicações em `public/js/pages/autopecas.js` e `server/autoparts.js`.
  - Tabelas `ap_cross_refs` (código equivalente), `ap_applications` (aplicação confirmada), `ap_requests` e `ap_request_lines` (pedido de balcão com reserva e entrega), `ap_channel_stock` (conciliação com canais) e `ap_adjustments`.
  - A entrega do balcão lança o dinheiro no Financeiro desde a v0.85.0.
- **Comum**:
  - Estoque com reserva (`stk_balances.reserved_m`) e histórico imutável (`stk_moves`).
  - Fiscal pela Focus NFe (v0.84.0), Financeiro, comissões (`server/earnings.js`), Atendimento (respostas rápidas) e auditoria.

## Atualização prioritária: do orçamento à OS
| Requisito | Onde está hoje | Ação |
|---|---|---|
| Novo orçamento na tela de atendimento da oficina | O orçamento é a própria OS em "Orçamento" e já consome número de OS | **acrescentar** um orçamento com número próprio (`ops_budgets`); a OS só nasce depois do aceite |
| Entrada com nome, placa, km e carro; fotos da chegada por último | A entrada de veículo pede mais campos e abre a OS na hora | **acrescentar** a tela de 4 campos e **reutilizar** a placa (`ops_vehicles`), o aviso de km menor e a câmera com envio em duas etapas |
| Fotos da chegada com reenvio da que falhou | `ops_inspection_photos` (pendente → enviada) | **reutilizar** o padrão em `ops_budget_photos` (estágio "chegada") |
| Itens, preço, prazo, total e rascunho | O editor de itens da OS (`readItem`) | **reutilizar** `readItem`, com itens em `ops_budget_items` |
| Envio para autorização e aceite (link ou presencial) | Link público `/os/:token` e "Registrar aprovação" | **estender**: link `/orc/:token` na mesma página, presa à versão |
| Versão, itens, valor, autorizador, canal e data | `ops_events` e campos `approved_*` | **acrescentar** `ops_budget_events` com o retrato de cada decisão |
| Gerar OS uma vez só, só com o autorizado, levando placa, km e fotos | Não existe | **acrescentar** a conversão em transação, com vínculo único orçamento → OS (`ops_orders.budget_id`) |
| Item aprovado depois vira complemento da mesma OS | Não existe | **acrescentar** |
| Manter a entrada direta da OS e o orçamento dentro da OS | Já existe | **reutilizar**, sem mudança |

## Etapas seguintes (ainda não feitas)
| Bloco | Onde está hoje | Ação |
|---|---|---|
| Balcão: cotação com validade, venda perdida, retirada identificada, kit virtual, tabela de preço, troca de casco | Pedido de balcão com reserva e entrega | **estender** |
| Estoque bloqueado e em trânsito, contagem com segunda conferência, compra sugerida com memória do cálculo | Estoque e compras básicos, reposição sugerida | **estender** |
| Canais: separação, etiqueta por volume, falhas com responsável | Commerce com Mercado Livre, Shopee e Amazon; pedidos com custo da venda | **estender** |
| Oficina: fila por prazo, pátio por box, modelos de OS, pausa por motivo, retorno e garantia | Hoje, vistoria e execução por item com horas | **estender** |
| Requisição OS → balcão com atendimento parcial e devolução | O mecânico pede peças pela anotação e o estoque monta o pedido | **estender** |
| Comissão com regra salva, rateio por linha e estorno | `server/earnings.js` (regras e fechamentos) | **estender** |
| Impressos: orçamento, espelho da OS, separação, etiquetas, térmica | Impressão da OS em A4 | **estender** |
