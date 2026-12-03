# Mapa de itens · BOUT Business (v0.36.0, 03/12/2026)

Objetivo: parar de ligar módulos inteiros (que repetem telas e cadastros) e montar o app de cada cliente por **itens**,
escolhidos pela consultoria BOUT. Os módulos continuam existindo por trás, como base técnica.

## Decisões já tomadas
- **Quem monta o app de cada cliente: só a consultoria BOUT** (você). O cliente não liga nem desliga itens.
- **Consultoria só no painel BOUT.** O cliente não tem mais a tela "Consultoria". No **Início** dele aparecem só:
  - o **relatório da empresa** (indicadores calculados com os dados dele);
  - as **prioridades** que você define para ele (vêm dos planos de ação da consultoria). Ele só segue e marca como feito.
- Clientes atuais não perdem nada: os itens deles saem dos módulos que já estão ligados.

## 1. O que existe hoje (30 módulos, 38 telas)

| Módulo | Tela | Abas |
|---|---|---|
| Dashboard | Início | indicadores, recomendações, tarefas, fluxo, contas, estoque, CRM, agenda |
| Meu Dia | Meu Dia | para hoje, prioridades, concluídas, anotações, notificações, compromissos e contas |
| Clientes | Clientes | cadastro único (com CEP/endereço) |
| Tarefas | Tarefas | abertas, minhas, atrasadas, concluídas |
| CRM | CRM | funil, lista, follow-ups, relatórios, configurar (metas comerciais) |
| Finance | Financeiro | resumo, caixas e bancos, a pagar, a receber, fluxo, DRE, contas e categorias |
| Schedule | Agenda | agenda (dia/semana/mês/lista), lista de espera, configurar (profissionais, serviços, horários, página de agendamento) |
| Health | Clínica | a registrar, pacientes, retornos, repasses, indicadores, profissionais, anamnese (+ prontuário) |
| Barber | Barbearia | atendimentos, comandas, clube, clientes sumidos, comissões, indicadores, barbeiros |
| Pet | Pet | atendimentos, pets, vacinas e lembretes, serviços, agendamento online |
| Restaurant | Restaurante | salão, cozinha, cardápio e mesas, fechamentos (+ delivery) |
| Commerce | Vendas online | pedidos, anúncios, precificação, relatórios, canais (ML, Shopee, Amazon) |
| Stock | Estoque | produtos, movimentações, compras, inventário, relatórios, fornecedores e categorias |
| PDV | PDV | vender, vendas, caixas, relatórios, configurar |
| Operations | Ordens de serviço | ordens, relatório |
| Marketing | Marketing | calendário editorial, campanhas, planejamento, relatórios, integrações |
| People | Pessoas | colaboradores, organograma, metas, comissões e repasses, cargos |
| Projects | Projetos | projetos (Kanban), calendário |
| IA | BOUT IA | perguntas com os dados da empresa |
| Automations | Automações | regras e histórico |
| Inbox | Atendimento | conversas (WhatsApp/registro), etiquetas, respostas rápidas, indicadores |
| Documents | Documentos | documentos, modelos, arquivos |
| Legal | Jurídico | solicitações, prazos, reuniões, mensagens |
| Accounting | Contabilidade | visão geral, documentos, guias, obrigações, solicitações, mensagens |
| Website | Página da empresa | conteúdo, contatos recebidos, configurações |
| Reports | Relatórios | financeiro, comercial, operacional, marketing, por unidade/profissional |
| Academy | Cursos | cursos, trilhas, histórico, equipe, cursos da empresa |
| Live | Lives | ao vivo, próximas, gravações |
| Consulting | Consultoria | visão geral, reuniões, diagnóstico, planejamento e metas, planos de ação, entregas, mensagens, relatório, histórico |
| White Label | Marca própria | logo, cores, rodapés |

## 2. O que se repete

Legenda: **Dado** = a mesma informação guardada em mais de um lugar (precisa juntar no banco).
**Tela** = o dado já é um só, mas aparece em telas repetidas (só juntar na tela).

| # | Assunto | Onde aparece hoje | Tipo | Gravidade |
|---|---|---|---|---|
| 1 | **Metas** | metas da empresa (onboarding), financeiro, CRM, Pessoas, Consultoria — 5 tabelas | Dado | Alta |
| 2 | **Profissionais / equipe** | Pessoas (colaboradores), Agenda (profissionais), Barbearia (barbeiros), Clínica (profissionais) | Dado: colaborador e agenda não se ligam | Alta |
| 3 | **Catálogo de serviços** | Agenda (serviços), Pet (serviços), Restaurante (cardápio), Estoque (produtos), itens da OS; mais 2 tabelas antigas sem uso | Dado | Alta |
| 4 | **Comanda / venda / pagamento** | PDV (vendas), Barbearia (comandas), Restaurante (comandas), Pet e Clínica (cobrança no atendimento), OS — 3 tabelas de pagamento | Dado | Alta |
| 5 | **Comissões e repasses** | Pessoas, Barbearia, Clínica — 3 tabelas | Dado | Alta |
| 6 | **Pacotes e assinaturas** | Clube da barbearia, pacotes da clínica, pacotes do pet — 3 tabelas | Dado | Média |
| 7 | **Agenda do pet** | o Pet tem agenda própria, fora da Agenda (Barbearia e Clínica já usam a Agenda) | Dado | Média |
| 8 | **Retornos e lembretes** | follow-ups do CRM, clientes sumidos (barbearia), retornos (clínica), vacinas (pet) | Tela (cálculos separados) | Média |
| 9 | **Agendamento online** | página de agendamento da Agenda, agendamento online do Pet, Página da empresa | Tela + dado (pet) | Média |
| 10 | **Mensagens** | Atendimento, Consultoria, Jurídico, Contabilidade — 4 caixas | Dado (sigilo do jurídico/contábil deve continuar separado) | Baixa |
| 11 | **Arquivos e anexos** | Documentos, Financeiro, OS, Projetos, Jurídico, Contabilidade, fotos da Clínica e do Pet | Dado (cada anexo é do seu registro: está certo) | Baixa |
| 12 | **Relatórios e indicadores** | Início, Relatórios, IA + abas "Relatórios/Indicadores" em CRM, Estoque, PDV, Vendas online, Marketing, Barbearia, Clínica, OS, Consultoria | Tela | Média |
| 13 | **Tarefas e prioridades** | Tarefas, Meu Dia, Projetos, planos de ação da Consultoria, follow-ups do CRM | Tela | Média |
| 14 | **Treinamentos** | treinamentos em Pessoas e cursos da empresa no Academy | Dado | Baixa |
| 15 | **Calendários** | Agenda, calendário de Projetos, calendário editorial do Marketing, prazos do Jurídico | Tela | Baixa |
| 16 | **Caixa** | caixas do PDV, fechamentos do Restaurante, caixas e bancos do Financeiro | Dado | Média |

O que **não** é repetição e fica como está: cadastro de clientes (já é único; paciente e pet são extensões dele),
Barbearia e Clínica sobre a Agenda (já ligadas), estoque/anúncios/pedidos online.

## 3. Como fica: catálogo de itens

Cada item é uma tela do menu. Ao ligar um item, o BOUT liga sozinho a base técnica de que ele precisa (sem aparecer como módulo).
Para cada cliente você escolhe os itens, renomeia, ordena e salva como modelo.

| Área | Item | Junta o que hoje está em | Base técnica |
|---|---|---|---|
| Início | **Início do cliente** | Dashboard + relatório da Consultoria + prioridades (planos de ação) | dashboard, consulting |
| Início | Meu Dia | Meu Dia | tasks |
| Clientes | **Clientes** (ficha muda pelo ramo: pets, prontuário, veículo…) | Clientes, pacientes, pets | customers (+health/pet) |
| Clientes | **Funil de vendas** | CRM (funil, lista, propostas) | crm |
| Clientes | **Retornos e lembretes** | follow-ups, clientes sumidos, retornos, vacinas | crm, barber, health, pet |
| Clientes | **Pacotes e assinaturas** | clube, pacotes da clínica e do pet | barber, health, pet |
| Clientes | Atendimento (WhatsApp) | Inbox | inbox |
| Agenda | **Agenda** (visão pelo ramo: fila do barbeiro, a registrar da clínica, banho e tosa) | Agenda, atendimentos da Barbearia, Clínica e Pet | schedule |
| Agenda | Lista de espera | Agenda | schedule |
| Agenda | Prontuário e anamnese | Clínica | health |
| Agenda | Ordens de serviço | OS | operations |
| Vendas | **Vender** (balcão, comanda, mesa) | PDV, comandas da Barbearia, salão do Restaurante | pdv, barber, restaurant |
| Vendas | Cozinha | Restaurante | restaurant |
| Vendas | Delivery | Restaurante | restaurant |
| Vendas | **Caixa** (abrir, sangria, fechar) | caixas do PDV, fechamentos do Restaurante | pdv, restaurant |
| Vendas | Vendas online | Vendas online | commerce |
| Vendas | Precificação | aba do Vendas online (serve para todo produto) | commerce |
| Produtos | **Catálogo** (produtos, serviços, cardápio, preços) | Estoque (produtos), serviços da Agenda e do Pet, cardápio | stock, schedule, pet, restaurant |
| Produtos | Estoque (movimentos, inventário) | Estoque | stock |
| Produtos | Compras e fornecedores | Estoque | stock |
| Financeiro | Contas a pagar e receber | Financeiro | finance |
| Financeiro | Caixas, bancos e fluxo | Financeiro | finance |
| Financeiro | DRE | Financeiro | finance |
| Equipe | **Equipe** (colaboradores, profissionais da agenda, barbeiros, cargos, organograma) | Pessoas, profissionais da Agenda/Clínica, barbeiros | people, schedule |
| Equipe | **Comissões e repasses** | Pessoas, Barbearia, Clínica | people |
| Equipe | **Metas** | metas do financeiro, CRM, Pessoas, Consultoria | (nova base única) |
| Gestão | Tarefas e projetos | Tarefas, Projetos | tasks, projects |
| Gestão | Documentos e modelos | Documentos | documents |
| Gestão | **Relatórios** (todos num lugar só) | Relatórios + abas de relatório de cada módulo | reports |
| Gestão | Automações | Automações | automations |
| Gestão | BOUT IA | IA | intelligence |
| Marketing | Calendário de conteúdo e campanhas | Marketing | marketing |
| Marketing | Página da empresa e agendamento online | Website, página de agendamento, agendamento online do Pet | website, schedule |
| Serviços BOUT | Jurídico | Jurídico | legal |
| Serviços BOUT | Contabilidade | Contabilidade | accounting |
| Serviços BOUT | Cursos e lives (inclui treinamentos da equipe) | Academy, Live, treinamentos de Pessoas | academy, live |
| Serviços BOUT | Marca própria | White Label | white_label |
| **Só painel BOUT** | Consultoria (reuniões, diagnóstico, planejamento, planos de ação, entregas, histórico) + montagem dos itens de cada cliente | Consultoria + Módulos | consulting |

Resultado: de 30 módulos e mais de 100 abas para **~37 itens**, sem telas repetidas; cada cliente vê só os que você escolher.

## 4. Ordem sugerida (do menor risco para o maior)

| Fase | O que muda | Mexe no banco? | Risco |
|---|---|---|---|
| **1** | Camada de itens + painel da consultoria: escolher itens por cliente, renomear, ordenar, modelos por ramo. Consultoria sai do menu do cliente; Início mostra relatório + prioridades. | Só tabelas novas (itens do cliente, modelos) | Baixo |
| 2 | Relatórios num lugar só; Retornos e lembretes juntos; Agenda com visão por ramo | Não | Baixo |
| 3 | Equipe única (colaborador = profissional da agenda) e Comissões únicas | Sim (liga tabelas, sem apagar) | Médio |
| 4 | Catálogo único de serviços e produtos; agenda do Pet passa para a Agenda | Sim (migra dados) | Médio |
| 5 | Venda/comanda/caixa únicos; Pacotes e assinaturas únicos | Sim | Alto |
| 6 | Metas únicas; treinamentos no Cursos | Sim | Médio |

A fase 1 já entrega o que você pediu (montar cada cliente por itens) sem mexer nos dados de ninguém.
As fases seguintes limpam a repetição por dentro, uma de cada vez, com testes e sem perder dado.

## Decisão em aberto
- Cobrança: continua por plano (Start, Essential, Growth, Enterprise) ou passa a ser por item / pacote montado?
