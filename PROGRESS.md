# BOUT Business · Progresso

Atualizado em 02/12/2026 (etapa 2 + ajuste do primeiro acesso).

## Concluído
- [x] Documentação do projeto (este conjunto de arquivos + prompt master em `docs/`)
- [x] Banco principal com migrations, restrições e índices (SQLite nativo)
- [x] Catálogo de módulos, permissões, planos (valores do prompt) e funções padrão
- [x] Publicado em https://boutbusiness.com.br (Render, 02/12/2026)
- [x] Login preservado da v7 + criar conta da empresa, manter conectado, recuperar senha*, verificação de e-mail*, convites, MFA (TOTP), sair
- [x] Migração automática das contas da v7 (mesma senha). Observação: no servidor publicado a v7 não tinha contas no servidor (eram guardadas no navegador), então não houve contas a migrar
- [x] Primeiro acesso e cadastro com captcha próprio (sem APP_KEY)
- [x] Asaas sandbox homologado de ponta a ponta (assinatura → pagamento → webhook → plano ativo → cancelamento), 02/12/2026
- [x] Arquivar/restaurar empresa no Painel BOUT; troca de e-mail da conta
- [x] Assinatura só no cartão de crédito com cobrança automática; plano anual com 10% de desconto; aviso 10 dias antes; aviso de cartão recusado
- [x] Bloqueio por mensalidade em atraso: módulos pausados até o pagamento; pagou, libera na hora (plano e configurações continuam abertos)
- [x] Google Search Console validado (tag HTML) e sitemap enviado, 02/12/2026
- [x] BOUT IA com créditos por plano (30/100/300/sob medida), ferramentas com permissões e calculadora exata
- [x] Multiempresa: isolamento no servidor, unidades, convites, troca de empresa, funções, permissões individuais, suspensão, auditoria
- [x] Onboarding em 5 etapas com 17 modelos de segmento, recomendação de módulos e tema
- [x] Temas: 6 predefinidos + personalizado, HEX/RGB, prévia em tempo real, contraste WCAG, salvar/cancelar/restaurar/duplicar/excluir, logo, ícone, nome comercial, modo claro/escuro/automático
- [x] Navegação: menu recolhível, favoritos, organização do menu, busca universal (Ctrl/⌘+K), notificações, perfil, seletor de empresa, ações rápidas, central de ajuda, barra inferior no celular
- [x] Central de módulos com status, plano, dependências, ativar/desativar preservando dados, nomenclatura própria, comparação de planos
- [x] Dashboard com cards reais, períodos, comparação com período anterior, personalização por pessoa, cards bloqueados com explicação
- [x] Meu Dia, Clientes e Tarefas
- [x] Segurança: cookies HttpOnly, hash de tokens, rate limit, verificação de origem, CSP, validação de entrada, SVG sem script
- [x] Backup verificado (`npm run backup`)
- [x] Testes: 17 testes de integração (`npm test`, inclui pagamentos com Asaas simulado localmente) + roteiro visual com Playwright (desktop e celular)
- [x] Página pública para o Google (`/`), robots.txt, sitemap.xml, dados estruturados, verificação do Search Console por variável
- [x] Pagamentos Asaas: assinatura mensal, troca de plano, cancelamento, cobrança única, webhook com token + consulta ao gateway, idempotência, faturas
- [x] Painel BOUT: empresas, MRR/ARR, inadimplência, plano manual, cobrança única, rotinas
- [x] **BOUT Finance** (02/12/2026): contas a pagar e a receber, baixa e estorno, parcelamentos e recorrências, contas/caixa/cartão com saldo, transferências, categorias fixas/variáveis, centros de custo, metas mensais, fluxo de caixa realizado + projetado, DRE gerencial (competência e caixa) com margem de contribuição e ponto de equilíbrio, importar/exportar CSV, cards no dashboard e na BOUT IA
- [x] **BOUT Schedule** (02/12/2026): agenda dia/semana/mês/lista, profissionais, salas e equipamentos, serviços com preço e duração, horários por empresa e por profissional, bloqueios/férias/feriados, recorrência, confirmação, remarcação, falta, cancelamento, lista de espera, histórico do cliente, cobrança no Finance sem duplicar, conflitos barrados no banco (gatilhos), página pública /agendar/<endereço> com captcha e link de cancelamento
- [x] **BOUT CRM** (02/12/2026): funil Kanban com arrastar (e troca de etapa pelo detalhe no celular), funis e etapas personalizados, leads e clientes, origem, histórico de contatos, follow-ups com destaque dos vencidos, propostas/orçamentos/contratos com itens e impressão em PDF, ganho (vira cliente e conta a receber sem duplicar) e perda com motivo, comissões, metas da equipe e por vendedor, relatórios de conversão por origem e por vendedor, exportar CSV
- [x] **BOUT Stock** (02/12/2026): produtos com SKU e código de barras (leitor), saldo por unidade com disponível/reservado/mínimo/a receber, movimentações com histórico imutável no banco, custo médio, fornecedores, pedidos de compra com recebimento (frete rateado, conta a pagar sem duplicar), inventário com ajustes, transferências entre unidades, curva ABC, giro e sugestões de reposição que viram pedido de compra
- [x] **BOUT PDV** (02/12/2026): caixa com fundo de troco, sangria, suprimento e fechamento com conferência; venda por leitor de código de barras com desconto (limite + autorização de gestor), vários pagamentos e troco; baixa no estoque e entrada no financeiro; cancelamento, troca/devolução parcial; comprovante não fiscal; relatórios com comissão
- [x] **BOUT Operations** (02/12/2026): ordens de serviço com orçamento (serviços e produtos do estoque), aprovação do cliente por link público ou registro interno, responsável, prazo, checklist, custos internos e margem, fotos/anexos, histórico imutável, baixa no estoque ao concluir, conta a receber ao entregar, relatório, card no Início e BOUT IA. v0.9.0
- [x] **BOUT Projects** (02/12/2026): projetos com Kanban (arrastar e soltar), subtarefas, dependências que bloqueiam conclusão, checklist, comentários, arquivos, tarefas recorrentes, calendário de prazos, progresso, histórico, integração com Tarefas/Meu Dia, card no Início e BOUT IA. v0.10.0
- [x] **BOUT People** (02/12/2026): colaboradores, cargos, organograma, jornada e disponibilidade, metas individuais e coletivas, comissões/repasses pagos pelo Finance, reuniões individuais, feedbacks, treinamentos com validade, desempenho e histórico de entregas, card no Início e BOUT IA. v0.11.0
- [x] **BOUT Pet** (02/12/2026): pets por tutor, serviços, atendimentos do dia (agendado → entregue), pacotes com sessões restantes, carteira de vacinas com lembretes pelo WhatsApp, cobrança no Finance, card no Início e BOUT IA. v0.12.0
- [x] **BOUT Restaurant** (02/12/2026): cardápio com adicionais, mapa de mesas, comandas de mesa/balcão/delivery próprio, tela da cozinha, taxa de serviço, desconto, pagamento dividido com troco, recebimento no Finance, comprovante não fiscal, fechamentos do dia, card no Início e BOUT IA. v0.13.0 (sem NFC-e e sem iFood)
- [x] **BOUT Health** (02/12/2026): pacientes (administrativo), profissionais com repasse, sessões e faltas a partir da agenda, pacotes, pagamentos, retornos, repasses pelo Finance, ocupação, ausência, receita por profissional, histórico, portal do paciente, card no Início e BOUT IA só agregada. v0.14.0. Prontuário com anamnese e histórico de atendimento: v0.18.0
- [x] **BOUT Restaurant · QR** (02/12/2026): fotos dos pratos, cardápio digital por QR (geral e por mesa), chamar garçom, conta parcial, pedido pela mesa (opcional), impressão de QR Codes. v0.15.0
- [x] **BOUT Pet · online** (02/12/2026): foto do pet, fotos do atendimento, link de acompanhamento para o tutor e agendamento online com horários livres. v0.16.0
- [x] **BOUT Marketing** (02/12/2026): calendário editorial com roteiro e aprovação, campanhas, investimento (com Finance), resultados informados, atribuição do CRM, CPL/CAC/LTV/ROI/ROAS/CTR/conversão só com dados reais, planejamento estratégico, relatórios, integrações listadas como não conectadas. v0.17.0
- [x] **BOUT Health · Prontuário** (02/12/2026): modelos de anamnese por especialidade (estética, fisioterapia, odontologia, psicologia, nutrição, geral) editáveis, anamnese no atendimento ou por link do paciente (uso único), consentimento LGPD, histórico de atendimento no prontuário (evolução assinada e imutável, adendos, sessões sem registro), fotos antes/depois, impressão, conteúdo criptografado, acesso só de quem atendeu + gestor/dono, cada leitura auditada, IA sem acesso. v0.18.0
- [x] **BOUT Barber** (02/12/2026): atendimentos do dia na visão de cada barbeiro (avulso e agendamentos que chegaram), comanda com serviços, produtos do estoque, desconto e pagamento dividido (Finance), comissão por barbeiro em serviços e produtos, comissões pagas pelo Finance, clube de assinatura (usos por mês, cobrança do mês gerada no Finance, cancelamento simples), clientes sumidos com WhatsApp, indicadores, card no Início, BOUT IA e segmento Barbearia no onboarding. v0.19.0 + v0.19.1 (visão do barbeiro, sem gorjeta)
- [x] **BOUT Consulting** (02/12/2026): agenda de consultoria separada (pedido online/presencial dentro do plano, agendamento, link ou endereço, ata, ausência, cancelamento), central do consultor BOUT com agenda de todas as empresas, diagnóstico por área, planejamento estratégico e metas, planos de ação que viram tarefas, entregas com recebimento, mensagens, relatório e histórico. v0.20.0
- [x] **BOUT Documents** (03/12/2026): documentos numerados (contrato, proposta, orçamento, comprovante, documento da empresa) com versões imutáveis, modelos com variáveis, prazos com aviso, situação e assinatura registrada, restritos, arquivos até 3 MB e PDF. Assinatura eletrônica: integração futura. v0.21.0
- [x] **BOUT Finance · caixas e bancos, contas a pagar e a receber** (03/12/2026): saldos por conta, movimentações com saldo, conciliação manual, lançamento de caixa, abas separadas de contas a pagar e a receber com forma de pagamento, emissão, vendedor, nº no banco, juros e multa informativos, ocorrência e anexos. v0.22.0
- [x] **BOUT Reports** (03/12/2026): relatórios financeiros, comerciais, operacionais, marketing, por unidade e por profissional, comparação de períodos, personalizados salvos, PDF e Excel (.xlsx). v0.23.0
- [x] **BOUT Automations** (03/12/2026): 8 gatilhos sobre dados reais (CRM, estoque, agenda, saúde, documentos, financeiro) com ação tarefa ou aviso, ativar/desativar/editar, execução a cada hora e manual, sem duplicidade, histórico e reprocessamento. v0.24.0
- [x] **BOUT Inbox** (03/12/2026): central de atendimento com WhatsApp Business oficial (Cloud API, chaves da própria empresa criptografadas, webhook assinado, envio real, status de entrega, janela de 24 h), registro manual de atendimentos, responsáveis, rodízio, etiquetas, respostas rápidas, anotações internas, histórico e indicadores. v0.25.0
- [x] **BOUT Legal** (03/12/2026): solicitações jurídicas, rede de advogados habilitados (OAB) cadastrada pela equipe BOUT, encaminhamento, proposta e contratação com aceite (sem cobrança pelo BOUT), prazos, reuniões, comunicação privada e arquivos criptografados, documentos vinculados e histórico. v0.26.0
- [x] **BOUT Accounting** (03/12/2026): conectar o próprio contador ou contratar da rede BOUT (proposta mensal com aceite, sem cobrança), documentos e documentos fiscais, guias com lançamento em contas a pagar, calendário de obrigações recorrente, solicitações, relatórios, mensagens e arquivos criptografados, encerrar vínculo. v0.27.0
- [x] **BOUT Website** (03/12/2026): página pública sem programação (`/site/<endereço>`) com serviços, catálogo, horários, contatos, WhatsApp, contato, orçamento e agendamento; rascunho, prévia e publicação; leads no CRM com autorização do visitante; domínio próprio anotado (ativação futura). v0.28.0
- [x] **BOUT Academy** (03/12/2026): cursos BOUT por plano e treinamentos internos, videoaulas YouTube/Vimeo, trilhas, materiais, progresso, histórico, favoritos, avaliações e acompanhamento da equipe. v0.29.0
- [x] **BOUT Live** (03/12/2026): agenda de lives da BOUT por plano, ao vivo só com início manual e link real (expira sozinho), avisos aos assinantes, transmissão e gravações incorporadas, histórico. v0.30.0
- [x] **BOUT Commerce** (03/12/2026): canais com taxas, anúncios com margem, pedidos com custos e lucro real, expedição, cancelamentos e devoluções, baixa no estoque e repasse no Finance, precificação, importação por planilha, relatórios e ranking; Mercado Livre com conexão oficial e sincronização (aguarda as chaves do app da BOUT). v0.31.0
- [x] **White Label** (03/12/2026): marca própria nas páginas públicas, no menu e nos PDFs, sem "Powered by BOUT"; rodapé com contato; domínio próprio registrado para ativação manual. Painel BOUT troca o plano também de assinaturas recorrentes (sem aumentar a mensalidade). v0.32.0
- [x] **CEP com endereço automático** (03/12/2026): endereço completo no cadastro de clientes (Clientes, Pet, Health), CEP preenche rua, bairro, cidade e UF (ViaCEP + BrasilAPI); CEP no pedido de entrega do Restaurant; variáveis de endereço nos Documentos. v0.33.0
- [x] **Mercado Livre direto do BOUT** (03/12/2026): importar anúncios, publicar com fotos, atualizar preço/situação/estoque, estoque automático e perguntas. Aguarda `ML_CLIENT_ID`/`ML_CLIENT_SECRET` no Render. v0.34.0
- [x] **Shopee direto do BOUT** (03/12/2026): conectar a loja, pedidos com taxas reais do repasse, importar anúncios, publicar com fotos, preço/situação/estoque e estoque automático. Aguarda `SHOPEE_PARTNER_ID`/`SHOPEE_PARTNER_KEY` no Render (app em open.shopee.com, redirect `https://boutbusiness.com.br/api/public/commerce/shopee/callback`).
- [x] **Todos os módulos do catálogo prontos** (nenhum em desenvolvimento)
- [x] **Amazon direto do BOUT** (03/12/2026): conectar a conta de vendedor, pedidos com taxas reais, importar anúncios, vender em produto do catálogo, preço/estoque e estoque automático (FBA só preço). Aguarda `AMAZON_APP_ID`/`AMAZON_CLIENT_ID`/`AMAZON_CLIENT_SECRET` (e `AMAZON_BETA=1` enquanto o app estiver em rascunho) no Render; redirect `https://boutbusiness.com.br/api/public/commerce/amazon/callback`.
- [x] **BOUT TV e consultoria no Início** (03/12/2026): Consultoria só no painel BOUT; Início da empresa com as prioridades do consultor; Academy e Lives no botão de TV ao lado da pesquisa (`GET /tv`).
- [x] Rotinas automáticas: conciliação, mensalidades, fim de assinatura, lembretes, avisos de tarefas, backup diário, limpeza; deploy automático e `/healthz`

\* Dependem de `RESEND_API_KEY` e `MAIL_FROM`. Sem isso, a tela informa que o envio não está configurado e os convites geram link para copiar.

## Pendente / limitações conhecidas
- [ ] BOUT IA: chave salva, falta saldo na Anthropic. Financeiro, agenda, CRM e estoque já entram na IA
- [ ] BOUT Finance: conciliação bancária automática (OFX/extrato) e ligação com vendas/PDV ficam para quando esses módulos existirem
- [ ] BOUT Inbox: para o WhatsApp funcionar, a empresa precisa criar o app na Meta e colar as chaves em Atendimento › Configurar (WA_VERIFY_TOKEN já existe no servidor). E-mail, Instagram/Messenger e mensagens de modelo (após 24 h): futuro
- [ ] BOUT Legal: depende de a BOUT cadastrar advogados parceiros (cada um com conta no BOUT). Avisos ao profissional só aparecem na área dele (sem e-mail até o Resend)
- [ ] BOUT Commerce: Mercado Livre só depois de a BOUT criar o app no Mercado Livre e colocar `ML_CLIENT_ID`/`ML_CLIENT_SECRET` no Render (URL de retorno: `/api/public/commerce/ml/callback`). Frete real do ML e importação de anúncios ainda são manuais. Shopee, Amazon e TikTok Shop: só manual/planilha
- [ ] White Label: domínio próprio é ativado manualmente pela equipe BOUT (DNS + Render)
- [ ] BOUT Website: domínio próprio (apontamento DNS + certificado) ainda não automático
- [ ] BOUT Academy: o catálogo da BOUT depende de a equipe BOUT gravar e cadastrar os cursos (nenhum conteúdo de exemplo foi criado)
- [ ] Provedor de e-mail não configurado (nada é enviado até configurar; a confirmação por e-mail da página de agendamento depende disso). Lembretes automáticos por WhatsApp dependem da API oficial do WhatsApp (hoje: botão que abre o WhatsApp com a mensagem pronta)
- [ ] Pagamentos homologados no sandbox; falta repetir na conta de produção (antes: **não testados contra o Asaas real**) (o ambiente de desenvolvimento não acessa a internet). Homologar no sandbox antes de produção; conferir especialmente `billingType: UNDEFINED` em assinaturas
- [ ] Domínio próprio, Search Console e envio do sitemap (dependem de ações do proprietário)
- [ ] Preços e benefícios dos planos editáveis pelo Painel BOUT (hoje no banco, sem tela)
- [ ] Exportação de dados da empresa (LGPD) e políticas de retenção
- [ ] Notificações push (PWA): só notificações internas por enquanto
- [ ] Formulário de tarefa lista só os 25 primeiros clientes (falta seletor com busca)
- [ ] Integrações da v7 sem interface no BOUT Business (dados preservados; voltam com o BOUT Commerce)
- [ ] Next.js/Supabase não usados (ver PROJECT_SPEC D2)
- [ ] Teste em iPhone/Android reais e Safari não executado (só Chromium com emulação)
- [ ] Revisão jurídica de LGPD e de segurança não realizada (nenhuma conformidade é declarada)
