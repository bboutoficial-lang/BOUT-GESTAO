'use strict';
// Catálogo do BOUT Business: módulos, permissões, planos, funções padrão e modelos de segmento.
// É gravado no banco a cada inicialização (upsert). Preços de planos só são inseridos na primeira vez,
// para que ajustes feitos depois no painel administrativo não sejam sobrescritos.

// status: 'available' = pronto para uso; 'planned' = ainda em desenvolvimento (não pode ser ativado)
const MODULES = [
  { key: 'dashboard', name: 'Dashboard', icon: 'layout-dashboard', category: 'Essencial', status: 'available', core: 1, always: 1,
    description: 'Visão geral da empresa com indicadores calculados a partir dos seus dados.',
    features: ['Cards personalizáveis', 'Seleção e comparação de períodos', 'Recomendações automáticas'] },
  { key: 'my_day', name: 'Meu Dia', icon: 'sun', category: 'Essencial', status: 'available', core: 1, deps: ['tasks'],
    description: 'Sua agenda pessoal de prioridades: tarefas do dia, atrasadas, avisos e anotações rápidas.',
    features: ['Tarefas do dia e atrasadas', 'Concluir tarefas em um clique', 'Anotações rápidas', 'Notificações relevantes'] },
  { key: 'customers', name: 'Clientes', icon: 'users', category: 'Essencial', status: 'available', core: 1,
    description: 'Cadastro único de clientes, compartilhado por todos os módulos.',
    features: ['Pessoa física e jurídica', 'Responsável e unidade', 'Busca e filtros', 'Arquivamento sem perda de histórico'] },
  { key: 'tasks', name: 'Tarefas', icon: 'check-square', category: 'Essencial', status: 'available', core: 1,
    description: 'Tarefas com responsável, prazo e prioridade, ligadas a clientes.',
    features: ['Prioridades e prazos', 'Responsáveis', 'Vínculo com clientes', 'Destaque de atrasos'] },

  { key: 'crm', name: 'BOUT CRM', icon: 'kanban', category: 'Vendas', status: 'available', deps: ['customers'],
    description: 'Leads, funil Kanban, propostas, follow-ups e metas comerciais.',
    features: ['Funil Kanban com arrastar', 'Funis e etapas personalizados', 'Histórico de contatos e follow-ups', 'Propostas, orçamentos e contratos para imprimir', 'Motivos de perda e taxa de conversão', 'Metas e comissões', 'Venda ganha vira cliente e conta a receber'] },
  { key: 'finance', name: 'BOUT Finance', icon: 'wallet', category: 'Gestão', status: 'available',
    description: 'Receitas, despesas, contas a pagar e receber, fluxo de caixa e DRE gerencial.',
    features: ['Contas a pagar e a receber', 'Parcelamentos e recorrências', 'Contas, cartões e transferências', 'Fluxo de caixa realizado e projetado', 'DRE gerencial com margem de contribuição e ponto de equilíbrio', 'Metas mensais', 'Importar e exportar planilhas (CSV)'] },
  { key: 'schedule', name: 'BOUT Schedule', icon: 'calendar', category: 'Operação', status: 'available', deps: ['customers'],
    description: 'Agenda profissional com página pública de agendamento e bloqueio de conflitos.',
    features: ['Visão de dia, semana e mês', 'Agendas por profissional, sala e equipamento', 'Serviços com preço e duração', 'Horários, bloqueios, férias e feriados', 'Recorrência, confirmação, remarcação, falta e cancelamento', 'Lista de espera e histórico por cliente', 'Página pública de agendamento', 'Cobrança no BOUT Finance'] },
  { key: 'health', name: 'BOUT Health', icon: 'heart-pulse', category: 'Segmentos', status: 'available', deps: ['schedule', 'customers'],
    description: 'Clínicas, estética e área da saúde: pacientes, prontuário com anamnese e histórico de atendimento, pacotes, faltas, retornos, repasses e portal do paciente.',
    features: ['Cadastro administrativo de pacientes (convênio, contato de emergência)', 'Profissionais da agenda com especialidade, registro e percentual de repasse', 'Sessões realizadas e faltas registradas a partir dos agendamentos', 'Pacotes com sessões usadas e restantes', 'Pagamentos e repasses pelo BOUT Finance', 'Retornos com aviso de atraso', 'Taxa de ocupação, taxa de ausência e receita por profissional', 'Histórico administrativo e portal individual do paciente', 'Prontuário: anamnese por especialidade (estética, fisioterapia, odontologia, psicologia, nutrição e geral) e link para o paciente responder antes da consulta', 'Histórico de atendimento com evolução assinada, adendos e fotos antes/depois', 'Consentimento do paciente (LGPD), dados clínicos criptografados e cada acesso registrado'] },
  { key: 'barber', name: 'BOUT Barber', icon: 'scissors', category: 'Segmentos', status: 'available', deps: ['schedule', 'customers'],
    description: 'Barbearias: atendimentos do dia na visão de cada barbeiro, comanda com serviços e produtos, comissões, clube de assinatura e clientes que não voltam.',
    features: ['Cada barbeiro vê os próprios atendimentos do dia: inicia e finaliza', 'Quem chega sem horário e agendamentos que chegaram', 'Barbeiros da agenda com comissão em serviços e em produtos', 'Comanda com serviços, produtos do estoque, desconto e pagamento dividido', 'Recebimento no BOUT Finance e baixa no BOUT Stock', 'Clube de assinatura: planos mensais com cortes inclusos e cobrança do mês no Finance', 'Comissões pagas pelo Finance', 'Clientes que não voltam, com aviso pelo WhatsApp', 'Faturamento, ticket médio, espera média e ranking por barbeiro'] },
  { key: 'aesthetics', name: 'BOUT Estética', icon: 'heart-pulse', category: 'Segmentos', status: 'available', deps: ['schedule', 'customers'],
    description: 'Clínicas de estética: avaliação, proposta com sessões, pacotes com saldo de sessões separado do financeiro, salas e equipamentos na agenda e imagens com autorização.',
    features: ['Avaliação do profissional que vira proposta com número de sessões', 'Pacote com saldo de sessões e saldo financeiro separados', 'Cada sessão ocupa profissional, sala e equipamento na Agenda; conflito mostra alternativas', 'Reagendar não gasta sessão; só a sessão realizada baixa o saldo', 'Pagamentos do pacote com lançamento no BOUT Finance', 'Imagens só com autorização por finalidade (acompanhamento, divulgação, ensino)', 'Importação conferida: contagem por tipo, motivo da falha e reprocessar só o que falhou', 'Painel Hoje: salas ocupadas, sessões do dia e pacotes a vencer', 'Sessões realizadas ÷ vendidas por pacote e receita agregada'] },
  { key: 'fitness', name: 'BOUT Personal', icon: 'activity', category: 'Segmentos', status: 'available', deps: ['customers'],
    description: 'Personal trainers: alunos, fichas A/B com versão, treinos previstos e o aluno registrando a execução pelo celular, com carga prescrita e carga feita lado a lado.',
    features: ['Fichas A/B com exercícios, séries, repetições, carga e descanso', 'Cada publicação é uma versão: editar o próximo treino preserva o anterior', 'Treinos previstos por data', 'Link do aluno no celular: vê a última ficha publicada e registra cada série', 'Cada série mostra se foi salva no servidor; reenviar não duplica', 'Carga prescrita e carga feita lado a lado', 'Painel Hoje: alunos do dia, treinos concluídos e execuções pendentes', 'Treinos concluídos ÷ previstos por aluno e período'] },
  { key: 'pet', name: 'BOUT Pet', icon: 'paw-print', category: 'Segmentos', status: 'available', deps: ['customers'],
    description: 'Petshops: pets por tutor, banho e tosa do dia, carteira de vacinas, pacotes e cobrança.',
    features: ['Pets ligados ao tutor (espécie, raça, porte, alergias, temperamento)', 'Atendimentos do dia: agendado, chegou, em atendimento, pronto e entregue', 'Serviços com preço e duração (banho, tosa, consulta, creche, hotel)', 'Carteira de vacinas, vermífugos e antipulgas com próximas doses', 'Lembrete ao tutor pelo WhatsApp', 'Pacotes de banho com sessões usadas e restantes', 'Cobrança no BOUT Finance'] },
  { key: 'restaurant', name: 'BOUT Restaurant', icon: 'utensils', category: 'Segmentos', status: 'available', deps: ['customers'],
    description: 'Restaurantes, bares e lanchonetes: cardápio, mesas, comandas, cozinha, delivery próprio e fechamento de conta.',
    features: ['Cardápio com categorias, adicionais e itens em falta', 'Mapa de mesas com comandas abertas', 'Balcão e delivery próprio com taxa de entrega', 'Tela da cozinha: novo, preparando e pronto', 'Taxa de serviço, desconto e pagamento dividido com troco', 'Fechamento com recebimento no BOUT Finance', 'Comprovante não fiscal e relatório do dia'] },
  { key: 'commerce', name: 'BOUT Commerce', icon: 'shopping-bag', category: 'Vendas', status: 'available', deps: ['stock'],
    description: 'Vendas online e marketplaces: canais, anúncios, pedidos, expedição, custos da venda, lucro e margem reais, devoluções e ranking.',
    features: ['Canais: Mercado Livre, Shopee, Amazon, TikTok Shop e loja própria, com comissão, tarifa, impostos e prazo de repasse', 'Anúncios ligados aos produtos do BOUT Stock, com frete, embalagem e publicidade por venda', 'Pedidos com comissão, taxas, fretes, impostos, embalagem, publicidade e custo do produto', 'Lucro por venda e margem por produto e por canal', 'Expedição com transportadora e rastreio', 'Cancelamentos e devoluções com volta ao estoque', 'Baixa no estoque e repasse a receber no BOUT Finance', 'Calculadora de preço com margem desejada', 'Importação de pedidos por planilha', 'Mercado Livre: conexão oficial da conta e sincronização de pedidos (quando a BOUT ativar a integração)', 'Ranking de vendas e relatórios'] },
  { key: 'stock', name: 'BOUT Stock', icon: 'package', category: 'Gestão', status: 'available',
    description: 'Estoque com histórico auditável, compras, inventário e curva ABC.',
    features: ['Produtos com SKU e código de barras', 'Disponível, reservado, mínimo e a receber', 'Histórico de movimentações que não pode ser alterado', 'Fornecedores e pedidos de compra (custo médio e conta a pagar)', 'Inventários e transferências entre unidades', 'Curva ABC, giro e sugestões de reposição', 'commerce.view', 'commerce.manage'] },
  { key: 'pdv', name: 'BOUT PDV', icon: 'scan-barcode', category: 'Vendas', status: 'available', deps: ['stock', 'finance', 'customers'],
    description: 'Vendas presenciais rápidas com caixa, sangrias e comprovantes não fiscais.',
    features: ['Leitura de código de barras e carrinho', 'Abertura, sangria, suprimento e fechamento de caixa', 'Dinheiro com troco, Pix e cartões', 'Desconto acima do limite só com autorização', 'Trocas, devoluções e cancelamento', 'Comissões e comprovante não fiscal', 'Baixa no estoque e recebimentos no financeiro'] },
  { key: 'operations', name: 'BOUT Operations', icon: 'wrench', category: 'Operação', status: 'available', deps: ['customers'],
    description: 'Ordens de serviço com orçamento, aprovação do cliente, checklists, custos, fotos e anexos.',
    features: ['Ordens de serviço com número, responsável e prazo', 'Orçamento com serviços e produtos', 'Aprovação do cliente por link ou registro interno', 'Checklists, fotos e anexos', 'Custos internos e margem por OS', 'Histórico que não pode ser alterado', 'Baixa no estoque e conta a receber no financeiro'] },
  { key: 'marketing', name: 'BOUT Marketing', icon: 'megaphone', category: 'Crescimento', status: 'available', deps: ['customers'],
    description: 'Calendário editorial com roteiro e aprovação, campanhas, investimento e indicadores como CPL, CAC, LTV, ROI e ROAS.',
    features: ['Planejamento estratégico com metas', 'Calendário editorial com roteiros e legendas', 'Aprovação de publicações', 'Campanhas por canal e objetivo', 'Investimento em publicidade (com lançamento no Finance)', 'Leads e vendas do CRM ligados à campanha', 'CPL, CAC, LTV, ROI, ROAS, CTR e conversão só com dados reais', 'Relatórios por campanha e canal', 'commerce.view'] },
  { key: 'people', name: 'BOUT People', icon: 'id-card', category: 'Gestão', status: 'available',
    description: 'Colaboradores, cargos, organograma, metas, comissões, reuniões individuais, feedbacks e treinamentos.',
    features: ['Colaboradores com cargo, jornada e disponibilidade', 'Cargos com funções e responsabilidades', 'Organograma por gestor direto', 'Metas individuais e coletivas', 'Comissões e repasses pagos pelo financeiro', 'Reuniões individuais e feedbacks', 'Treinamentos com validade', 'Histórico de entregas e indicadores de desempenho'] },
  { key: 'projects', name: 'BOUT Projects', icon: 'folder-kanban', category: 'Gestão', status: 'available', deps: ['tasks'],
    description: 'Projetos com Kanban, subtarefas, dependências, checklists, comentários, arquivos e tarefas recorrentes.',
    features: ['Kanban por projeto (arrastar entre colunas)', 'Subtarefas e dependências', 'Checklists, comentários e arquivos', 'Tarefas recorrentes', 'Calendário de prazos', 'Progresso e atrasos por projeto', 'Histórico e integração com Tarefas e Meu Dia'] },
  { key: 'intelligence', name: 'BOUT IA', icon: 'sparkles', category: 'Inteligência', status: 'available', core: 1,
    description: 'Pergunte em português e a BOUT IA responde com os dados reais da sua empresa, com contas feitas pelo sistema.',
    features: ['Perguntas sobre clientes, tarefas e o seu dia', 'Cálculos exatos (margem, lucro, comparações)', 'Respeita as permissões de cada pessoa', 'Créditos mensais conforme o plano'] },
  // Automações são uma configuração do app (Configurações › Automações), não um módulo: sempre ativas em todos os planos
  { key: 'automations', name: 'BOUT Automations', icon: 'workflow', category: 'Inteligência', status: 'available', core: 1, always: 1,
    description: 'Regras "quando acontecer, faça": cria tarefas e avisos a partir dos dados dos módulos, com histórico e reprocessamento.',
    features: ['Novo lead cria tarefa comercial', 'Follow-up vencido gera aviso', 'Estoque baixo sugere compra', 'Agendamento próximo gera lembrete', 'Pacote de sessões acabando gera aviso', 'Contrato perto do vencimento cria tarefa', 'Recebimento atrasado e meta atingida geram aviso', 'Ativar, desativar e editar cada regra', 'Histórico de execução, sem duplicidade, com reprocessamento de erros'] },
  // Atendimento vem sempre ativo em todas as empresas e planos (decisão BOUT 04/12/2026)
  { key: 'inbox', name: 'BOUT Inbox', icon: 'inbox', category: 'Atendimento', status: 'available', core: 1, always: 1, deps: ['customers'],
    description: 'Central de atendimento: conversas do WhatsApp Business oficial, Direct do Instagram e atendimentos registrados, com responsáveis, etiquetas, respostas rápidas, anotações internas e indicadores.',
    features: ['WhatsApp Business oficial (Cloud API da Meta) com o número da própria empresa', 'Direct do Instagram (conta Profissional) na mesma central', 'Atendimentos por telefone, presencial ou e-mail registrados na mesma central', 'Responsáveis, transferência e distribuição automática em rodízio', 'Status: aberta, aguardando cliente e resolvida', 'Etiquetas e filtros', 'Respostas rápidas', 'Anotações internas (o cliente não vê)', 'Histórico do contato e vínculo com o cadastro de clientes', 'Indicadores: tempo de primeira resposta, resolução e volume por atendente', 'E-mail e outros canais: integração futura (ainda não conectada)'] },
  { key: 'documents', name: 'BOUT Documents', icon: 'file-text', category: 'Gestão', status: 'available',
    description: 'Contratos, propostas, orçamentos, comprovantes e arquivos da empresa, com modelos, controle de versões, prazos e PDF.',
    features: ['Contratos, propostas, orçamentos, comprovantes e documentos da empresa numerados', 'Modelos reutilizáveis com variáveis (cliente, empresa, valor, prazo)', 'Controle de versões: cada alteração vira uma versão nova, as antigas não mudam', 'Prazos de validade, vencimento e renovação com aviso', 'Rascunho, enviado, assinado (registro manual) e cancelado', 'Documentos restritos e permissões por função', 'Arquivos PDF, imagens, Word e Excel de até 3 MB', 'Exportação em PDF', 'Assinatura eletrônica: integração futura (ainda não conectada)'] },
  { key: 'legal', name: 'BOUT Legal', icon: 'scale', category: 'Serviços', status: 'available', deps: ['documents'],
    description: 'Central de solicitações jurídicas atendidas por advogados habilitados (OAB): proposta, contratação, prazos, reuniões, comunicação privada e histórico. O BOUT não substitui um advogado.',
    features: ['Solicitações jurídicas por área, com urgência e resumo', 'Encaminhamento pela equipe BOUT a um profissional habilitado (OAB)', 'Proposta com escopo e honorários; contratação só com aceite da empresa (pagamento combinado direto com o profissional)', 'Prazos e reuniões do caso com alerta', 'Comunicação privada e arquivos criptografados', 'Documentos do BOUT Documents vinculados ao caso', 'Histórico completo de cada solicitação', 'Ferramenta de organização: não presta serviço jurídico'] },
  { key: 'accounting', name: 'BOUT Accounting', icon: 'calculator', category: 'Serviços', status: 'available', deps: ['documents'],
    description: 'Relacionamento com o contador: envio de documentos, guias, calendário de obrigações, solicitações, relatórios e comunicação privada. Contrate um contador habilitado (CRC) da rede BOUT ou conecte o seu.',
    features: ['Conectar o seu contador ou contratar um da rede BOUT (proposta com honorário mensal e aceite)', 'Envio de documentos e documentos fiscais por competência', 'Guias do contador com vencimento e valor; marcar como paga ou lançar em contas a pagar', 'Calendário de obrigações com recorrência mensal', 'Solicitações ao contador com resposta', 'Relatórios contábeis', 'Comunicação privada e histórico, com arquivos criptografados', 'Encerrar o vínculo a qualquer momento'] },
  { key: 'website', name: 'BOUT Website', icon: 'globe', category: 'Crescimento', status: 'available',
    description: 'Página pública da empresa sem programação: serviços, produtos, horários, WhatsApp, contato, orçamento e agendamento, com prévia antes de publicar e contatos no CRM.',
    features: ['Logo, nome e cor da identidade da empresa', 'Descrição, serviços e catálogo de produtos com foto e preço', 'Horários, endereço, mapa e contatos', 'Botão de WhatsApp com mensagem pronta', 'Formulário de contato e pedido de orçamento (com verificação anti-robô)', 'Botão para a página de agendamento do BOUT Schedule', 'Rascunho, prévia e publicação; tirar do ar quando quiser', 'Contatos viram negociação no CRM quando o visitante autoriza', 'Domínio próprio: suporte futuro (pode ser anotado)'] },
  { key: 'reports', name: 'BOUT Reports', icon: 'bar-chart', category: 'Inteligência', status: 'available', core: 1, always: 1,
    description: 'Relatórios dentro de cada área (Financeiro, Agenda, PDV, OS, Tarefas, CRM e Marketing), com relatório do dia, comparação de períodos e exportação PDF e Excel.',
    features: ['Financeiro: categorias, contas, a pagar e a receber', 'Comercial: vendedores do CRM e do PDV, origens dos negócios', 'Operacional: ordens de serviço e tarefas por pessoa', 'Marketing: resultados por campanha', 'Por unidade e por profissional', 'Comparação com o período anterior', 'Relatórios personalizados salvos (período, colunas e comparação)', 'Exportação em PDF e Excel (.xlsx)', 'Só aparecem relatórios dos módulos ativos e com permissão'] },
  { key: 'academy', name: 'BOUT Academy', icon: 'graduation-cap', category: 'Educação', status: 'available',
    description: 'Cursos e trilhas da BOUT (marketing, vendas, gestão, finanças, e-commerce, liderança, IA e produtividade) e treinamentos internos da sua empresa, com videoaulas, materiais e progresso.',
    features: ['Cursos da BOUT liberados conforme o plano', 'Treinamentos internos criados pela empresa', 'Videoaulas enviadas direto na aula, do YouTube ou do Vimeo, e aulas em texto', 'Cursos de como usar o BOUT para cada profissão', 'Trilhas e categorias', 'Materiais complementares para baixar', 'Progresso, histórico e "continuar de onde parou"', 'Favoritos e avaliações', 'Acompanhamento da equipe para gestores'] },
  { key: 'live', name: 'BOUT Live', icon: 'radio', category: 'Educação', status: 'available',
    description: 'Lives da BOUT para assinantes: agenda, aviso quando entra ao vivo, transmissão dentro do app e gravações.',
    features: ['Lives agendadas com aviso no sino', 'Indicador vermelho só quando a transmissão começa de verdade', 'Transmissão do YouTube ou Vimeo dentro do app', 'Gravações para assistir depois', 'Histórico do que você assistiu', 'Acesso conforme o plano de assinatura'] },
  { key: 'consulting', name: 'BOUT Consulting', icon: 'handshake', category: 'Serviços', status: 'available', deps: ['tasks'],
    description: 'Consultoria BOUT: agenda própria com os consultores, diagnóstico, planejamento estratégico, metas, planos de ação, atas e entregas.',
    features: ['Pedido de reunião online ou presencial, dentro do que o plano inclui', 'Agenda de consultoria separada da agenda da empresa', 'Atas das reuniões registradas pelo consultor', 'Diagnóstico empresarial por área com forças, fraquezas, oportunidades e ameaças', 'Planejamento estratégico com missão, visão, valores e prioridades', 'Metas com indicador, valor atual e progresso', 'Planos de ação (o quê, por quê, como, quem, quando e quanto) que viram tarefas', 'Entregas dos consultores com confirmação de recebimento', 'Mensagens com a equipe BOUT', 'Relatório da consultoria e histórico'] },
  { key: 'white_label', name: 'White Label', icon: 'badge-check', category: 'Marca', status: 'available',
    description: 'Marca própria: sua logo, nome e cores nas páginas públicas, relatórios e documentos, sem a identificação "Powered by BOUT".',
    features: ['Logo, nome comercial e cores da Aparência em todas as páginas públicas', 'Agendamento online, portal do paciente, orçamento, cardápio, petshop e página da empresa com a sua marca', 'Remove "Powered by BOUT" das páginas públicas, do menu, dos relatórios e dos documentos', 'Rodapé próprio com e-mail e telefone de atendimento', 'Relatórios e documentos em PDF com a sua logo e o seu rodapé', 'Domínio próprio: pedido registrado para ativação pela BOUT'] },
];

// module: null = permissão do núcleo (configurações), sempre disponível
const PERMISSIONS = [
  ['dashboard.view', 'dashboard', 'Ver dashboard'],
  ['my_day.view', 'my_day', 'Usar Meu Dia'],
  ['customers.view', 'customers', 'Ver clientes'],
  ['customers.manage', 'customers', 'Cadastrar, editar e arquivar clientes'],
  ['tasks.view', 'tasks', 'Ver as próprias tarefas'],
  ['tasks.view_all', 'tasks', 'Ver tarefas de toda a equipe'],
  ['tasks.manage', 'tasks', 'Criar e editar tarefas'],
  ['settings.company', null, 'Editar dados da empresa'],
  ['settings.appearance', null, 'Editar aparência e identidade'],
  ['units.manage', null, 'Gerenciar unidades'],
  ['team.manage', null, 'Convidar e gerenciar colaboradores'],
  ['roles.manage', null, 'Gerenciar funções e permissões'],
  ['modules.manage', null, 'Ativar e desativar módulos'],
  ['audit.view', null, 'Ver registro de alterações'],
  ['billing.manage', null, 'Gerenciar plano, dados de cobrança e pagamentos'],
  ['ai.use', 'intelligence', 'Usar a BOUT IA'],
  ['finance.view', 'finance', 'Ver financeiro e relatórios financeiros'],
  ['finance.manage', 'finance', 'Lançar, baixar e editar contas a pagar e a receber'],
  ['schedule.view', 'schedule', 'Ver a própria agenda'],
  ['schedule.view_all', 'schedule', 'Ver a agenda de todos os profissionais'],
  ['schedule.manage', 'schedule', 'Criar, confirmar, remarcar e cancelar agendamentos'],
  ['schedule.settings', 'schedule', 'Configurar serviços, profissionais, horários e página pública'],
  ['crm.view', 'crm', 'Ver as próprias negociações'],
  ['crm.view_all', 'crm', 'Ver negociações de toda a equipe'],
  ['crm.manage', 'crm', 'Criar e mover negociações, propostas e follow-ups'],
  ['crm.settings', 'crm', 'Configurar funis, etapas e metas comerciais'],
  ['stock.view', 'stock', 'Ver produtos, saldos e relatórios de estoque'],
  ['stock.manage', 'stock', 'Cadastrar produtos e movimentar estoque'],
  ['stock.purchase', 'stock', 'Fornecedores e pedidos de compra'],
  ['stock.counter', 'stock', 'Balcão: consultar aplicação, reservar e entregar peças'],
  ['stock.approve', 'stock', 'Aprovar ajuste de saldo identificado'],
  ['pdv.sell', 'pdv', 'Vender no PDV e operar o próprio caixa'],
  ['pdv.manage', 'pdv', 'Autorizar descontos, cancelar vendas, trocas, relatórios e configurações do PDV'],
  ['operations.view', 'operations', 'Ver ordens de serviço'],
  ['operations.manage', 'operations', 'Criar e executar ordens de serviço'],
  ['operations.close', 'operations', 'Cancelar, entregar e cobrar ordens de serviço'],
  ['projects.view', 'projects', 'Ver projetos'],
  ['projects.manage', 'projects', 'Criar projetos e organizar tarefas de projeto'],
  ['people.view', 'people', 'Ver colaboradores, organograma e metas'],
  ['people.manage', 'people', 'Gerir colaboradores, metas, feedbacks, reuniões e treinamentos'],
  ['people.pay', 'people', 'Lançar e pagar comissões e repasses'],
  ['pet.view', 'pet', 'Ver pets, atendimentos e carteira de vacinas'],
  ['pet.manage', 'pet', 'Cadastrar pets, agendar e executar atendimentos'],
  ['pet.settings', 'pet', 'Configurar serviços, vender pacotes e cobrar'],
  ['pet.clinical', 'pet', 'Prontuário animal: registrar, assinar, anexar e exportar'],
  ['restaurant.view', 'restaurant', 'Ver salão, comandas e cozinha'],
  ['restaurant.order', 'restaurant', 'Abrir comandas e lançar pedidos (garçom)'],
  ['restaurant.kitchen', 'restaurant', 'Atualizar pedidos na cozinha'],
  ['restaurant.close', 'restaurant', 'Fechar e cancelar comandas, descontos e relatório (caixa)'],
  ['restaurant.settings', 'restaurant', 'Configurar cardápio, mesas e taxas'],
  ['barber.view', 'barber', 'Ver a fila, as comandas e os clientes da barbearia'],
  ['barber.operate', 'barber', 'Colocar na fila, atender, fechar comandas e vender assinaturas do clube'],
  ['barber.settings', 'barber', 'Configurar comissões dos barbeiros e planos do clube'],
  ['barber.finance', 'barber', 'Pagar comissões, gerar cobranças do clube e ver indicadores da barbearia'],
  ['health.view', 'health', 'Ver pacientes, sessões e retornos (dados administrativos)'],
  ['health.manage', 'health', 'Cadastrar pacientes, registrar sessões e faltas, retornos e portal do paciente'],
  ['health.finance', 'health', 'Pacotes, cobranças, repasses e indicadores de receita da clínica'],
  ['health.clinical', 'health', 'Prontuário: anamnese, registros de atendimento e fotos dos pacientes que atendeu'],
  ['health.clinical_all', 'health', 'Prontuário de todos os pacientes (responsável técnico ou gestor)'],
  ['marketing.view', 'marketing', 'Ver calendário, campanhas e relatórios de marketing'],
  ['marketing.manage', 'marketing', 'Planejar, criar campanhas, roteiros e publicações'],
  ['marketing.approve', 'marketing', 'Aprovar ou pedir ajustes em publicações'],
  ['marketing.spend', 'marketing', 'Lançar investimento e resultados das campanhas'],
  ['live.view', 'live', 'Assistir às lives e gravações da BOUT'],
  ['white_label.manage', 'white_label', 'Configurar a marca própria (White Label)'],
  ['commerce.view', 'commerce', 'Ver pedidos, anúncios, precificação e relatórios de vendas online'],
  ['commerce.manage', 'commerce', 'Lançar e importar pedidos, expedir, cancelar, registrar devoluções e cuidar dos anúncios'],
  ['commerce.settings', 'commerce', 'Configurar canais de venda, taxas e conectar o Mercado Livre'],
  ['academy.view', 'academy', 'Fazer os cursos e trilhas (progresso, favoritos e avaliações)'],
  ['academy.manage', 'academy', 'Criar treinamentos internos e acompanhar o progresso da equipe'],
  ['website.view', 'website', 'Ver a página da empresa e os contatos recebidos'],
  ['website.manage', 'website', 'Editar, publicar e tirar do ar a página da empresa e tratar os contatos'],
  ['accounting.view', 'accounting', 'Ver documentos, guias, obrigações, solicitações e mensagens do contador'],
  ['accounting.manage', 'accounting', 'Conectar ou contratar contador, enviar documentos, abrir solicitações e conversar'],
  ['legal.view', 'legal', 'Ver as solicitações jurídicas, mensagens, arquivos e prazos'],
  ['legal.manage', 'legal', 'Abrir solicitações, conversar com o profissional, aceitar propostas e cancelar'],
  ['inbox.view', 'inbox', 'Ver as conversas, o histórico e os indicadores de atendimento'],
  ['inbox.reply', 'inbox', 'Responder clientes, registrar atendimentos, anotar, transferir e mudar o status'],
  ['inbox.manage', 'inbox', 'Conectar o WhatsApp, configurar etiquetas, respostas rápidas e distribuição'],
  ['automations.view', 'automations', 'Ver automações e o histórico de execução'],
  ['automations.manage', 'automations', 'Criar, editar, ativar e executar automações'],
  ['reports.view', 'reports', 'Ver relatórios (só dos módulos a que tem acesso)'],
  ['reports.manage', 'reports', 'Salvar relatórios personalizados'],
  ['documents.view', 'documents', 'Ver documentos, modelos e arquivos'],
  ['documents.manage', 'documents', 'Criar e editar documentos, modelos e arquivos'],
  ['documents.restricted', 'documents', 'Ver e editar documentos restritos de outras pessoas'],
  ['fitness.view', 'fitness', 'Ver alunos, fichas de treino e execuções'],
  ['fitness.manage', 'fitness', 'Cadastrar alunos, montar e publicar fichas, marcar treinos, gerar o link do aluno e ver indicadores'],
  ['aesthetics.view', 'aesthetics', 'Ver pacotes, saldos, sessões do dia e salas da estética'],
  ['aesthetics.manage', 'aesthetics', 'Agendar sessões em sala e equipamento, vender pacotes e registrar pagamentos'],
  ['aesthetics.clinical', 'aesthetics', 'Registrar avaliações, concluir sessões e ver as imagens autorizadas dos clientes'],
  ['aesthetics.finance', 'aesthetics', 'Ver a receita agregada e os indicadores da estética'],
  ['aesthetics.import', 'aesthetics', 'Importar pacotes, sessões e imagens e liberar a clínica para operar'],
  ['consulting.view', 'consulting', 'Ver reuniões, atas, diagnóstico, metas, planos de ação e entregas da consultoria'],
  ['consulting.manage', 'consulting', 'Pedir reuniões, falar com os consultores e atualizar metas e planos de ação'],
];

// Todas as profissões vêm em todos os planos (com os módulos de cada uma); o que muda são os limites e os módulos extras.
// limits: null = sem limite. Ver server/limits.js.
const PROFESSION_MODULES = ['finance', 'schedule', 'documents', 'health', 'barber', 'aesthetics', 'fitness', 'pet', 'restaurant', 'commerce', 'stock', 'pdv', 'operations', 'people', 'marketing'];
const PLANS = [
  { id: 'start', name: 'BOUT START', price: 29812, ai: 30, sort: 1,
    limits: { team: 2, professionals: 1, units: 1, customers: 300 },
    benefits: ['Todas as profissões, com os módulos de cada uma', 'Até 2 pessoas na equipe e 1 profissional na agenda', '1 unidade e até 300 clientes', 'Atendimento no WhatsApp e no Instagram', 'IA no atendimento: 30 créditos por mês', 'Consultoria mensal online ou presencial', 'Duas videoaulas por mês', 'Relatórios em cada área, com relatório do dia'],
    modules: ['dashboard', 'my_day', 'customers', 'tasks', 'inbox', 'crm', 'projects', 'consulting', 'academy', 'reports', ...PROFESSION_MODULES] },
  { id: 'essential', name: 'BOUT ESSENTIAL', price: 59421, ai: 100, sort: 2,
    limits: { team: 5, professionals: 3, units: 1, customers: 2000 },
    benefits: ['Benefícios do Start', 'Até 5 pessoas na equipe e 3 profissionais na agenda', '1 unidade e até 2.000 clientes', 'IA no atendimento: 100 créditos por mês', 'Duas consultorias mensais', 'Seis videoaulas por mês'],
    modules: [] },
  { id: 'growth', name: 'BOUT GROWTH', price: 119894, ai: 300, sort: 3,
    limits: { team: 15, professionals: 10, units: 3, customers: null },
    benefits: ['Benefícios do Essential', 'Até 15 pessoas na equipe e 10 profissionais na agenda', 'Até 3 unidades e clientes sem limite', 'BOUT IA e Automações', 'Site e Lives exclusivas', 'IA: 300 créditos por mês', 'Consultoria estratégica semanal', 'Academy completa', 'Atendimento prioritário'],
    modules: ['intelligence', 'automations', 'website', 'live'] },
  { id: 'enterprise', name: 'BOUT ENTERPRISE', price: null, ai: null, sort: 4,
    limits: { team: null, professionals: null, units: null, customers: null },
    benefits: ['Valor e condições personalizados', 'Equipe, agenda, unidades e clientes sem limite', 'Todos os módulos, com Jurídico, Contábil e Marca própria (White Label)', 'BOUT IA com créditos sob medida'],
    modules: ['legal', 'accounting', 'white_label'] },
];
// Cada plano herda os módulos do anterior (exceto Enterprise, que inclui tudo).
function planModules(id) {
  if (id === 'enterprise') return MODULES.map(m => m.key);
  const out = [];
  for (const p of PLANS) { out.push(...p.modules); if (p.id === id) break; }
  return [...new Set(out)];
}

const ALL = PERMISSIONS.map(p => p[0]);
const ROLE_TEMPLATES = [
  { key: 'owner', name: 'Proprietário', description: 'Acesso total à empresa.', perms: ALL },
  { key: 'admin', name: 'Administrador', description: 'Administra configurações, equipe e módulos.', perms: ALL },
  { key: 'manager', name: 'Gestor', description: 'Acompanha a operação e a equipe.',
    perms: ['dashboard.view', 'my_day.view', 'customers.view', 'customers.manage', 'tasks.view', 'tasks.view_all', 'tasks.manage', 'audit.view', 'ai.use', 'finance.view', 'schedule.view', 'schedule.view_all', 'schedule.manage', 'crm.view', 'crm.view_all', 'crm.manage', 'crm.settings', 'stock.view', 'stock.purchase', 'stock.counter', 'stock.approve', 'pdv.sell', 'pdv.manage', 'operations.view', 'operations.manage', 'operations.close', 'projects.view', 'projects.manage', 'people.view', 'people.manage', 'pet.view', 'pet.manage', 'pet.settings', 'pet.clinical', 'restaurant.view', 'restaurant.order', 'restaurant.kitchen', 'restaurant.close', 'restaurant.settings', 'health.view', 'health.manage', 'health.finance', 'health.clinical', 'health.clinical_all', 'barber.view', 'barber.operate', 'barber.settings', 'barber.finance', 'aesthetics.view', 'aesthetics.manage', 'aesthetics.clinical', 'aesthetics.finance', 'aesthetics.import', 'fitness.view', 'fitness.manage', 'marketing.view', 'marketing.manage', 'marketing.approve', 'marketing.spend', 'consulting.view', 'consulting.manage', 'documents.view', 'documents.manage', 'reports.view', 'reports.manage', 'automations.view', 'automations.manage', 'inbox.view', 'inbox.reply', 'inbox.manage', 'accounting.view', 'website.view', 'website.manage', 'academy.view', 'academy.manage', 'live.view', 'commerce.view', 'commerce.manage'] },
  { key: 'sales', name: 'Comercial', description: 'Atende clientes e acompanha negociações.',
    perms: ['dashboard.view', 'my_day.view', 'customers.view', 'customers.manage', 'tasks.view', 'tasks.manage', 'ai.use', 'schedule.view', 'schedule.view_all', 'crm.view', 'crm.manage', 'pdv.sell', 'stock.counter', 'projects.view', 'projects.manage', 'consulting.view', 'documents.view', 'documents.manage', 'reports.view', 'inbox.view', 'inbox.reply', 'website.view', 'academy.view', 'live.view', 'commerce.view'] },
  { key: 'finance', name: 'Financeiro', description: 'Cuida de contas e recebimentos.',
    perms: ['dashboard.view', 'my_day.view', 'customers.view', 'tasks.view', 'tasks.manage', 'ai.use', 'finance.view', 'finance.manage', 'people.view', 'people.pay', 'operations.view', 'operations.close', 'health.view', 'health.finance', 'barber.view', 'barber.finance', 'aesthetics.view', 'aesthetics.finance', 'consulting.view', 'documents.view', 'documents.manage', 'reports.view', 'accounting.view', 'accounting.manage', 'academy.view', 'live.view'] },
  { key: 'reception', name: 'Recepção', description: 'Recebe clientes e organiza atendimentos.',
    perms: ['my_day.view', 'customers.view', 'customers.manage', 'tasks.view', 'schedule.view', 'schedule.view_all', 'schedule.manage', 'pdv.sell', 'stock.counter', 'operations.view', 'operations.manage', 'pet.view', 'pet.manage', 'restaurant.view', 'restaurant.order', 'restaurant.close', 'health.view', 'health.manage', 'barber.view', 'barber.operate', 'aesthetics.view', 'aesthetics.manage', 'fitness.view', 'documents.view', 'inbox.view', 'inbox.reply', 'academy.view', 'live.view'] },
  { key: 'professional', name: 'Profissional', description: 'Realiza atendimentos e serviços.',
    perms: ['my_day.view', 'customers.view', 'tasks.view', 'tasks.manage', 'schedule.view', 'schedule.manage', 'operations.view', 'operations.manage', 'projects.view', 'projects.manage', 'pet.view', 'pet.manage', 'pet.clinical', 'restaurant.view', 'restaurant.order', 'restaurant.kitchen', 'health.view', 'health.manage', 'health.clinical', 'barber.view', 'barber.operate', 'aesthetics.view', 'aesthetics.clinical', 'fitness.view', 'fitness.manage', 'academy.view', 'live.view'] },
  { key: 'stock', name: 'Estoquista', description: 'Movimenta estoque e recebe compras.',
    perms: ['my_day.view', 'tasks.view', 'stock.view', 'stock.manage', 'stock.purchase', 'stock.counter', 'academy.view', 'live.view'] },
  { key: 'marketing', name: 'Marketing', description: 'Planeja conteúdos e campanhas.',
    perms: ['dashboard.view', 'my_day.view', 'customers.view', 'tasks.view', 'tasks.manage', 'ai.use', 'crm.view', 'crm.view_all', 'projects.view', 'projects.manage', 'marketing.view', 'marketing.manage', 'marketing.spend', 'consulting.view', 'documents.view', 'reports.view', 'inbox.view', 'website.view', 'website.manage', 'academy.view', 'live.view'] },
];

// Modelos de segmento usados no onboarding
const SEGMENTS = [
  { key: 'clinica', name: 'Clínica médica', theme: 'clinic-minimal', modules: ['schedule', 'health', 'finance', 'inbox'] },
  { key: 'fisioterapia', name: 'Fisioterapia', theme: 'clinic-minimal', modules: ['schedule', 'health', 'finance'] },
  { key: 'odontologia', name: 'Odontologia', theme: 'clinic-minimal', modules: ['schedule', 'health', 'finance'] },
  { key: 'psicologia', name: 'Psicologia', theme: 'clinic-minimal', modules: ['schedule', 'health', 'finance'] },
  { key: 'nutricao', name: 'Nutrição', theme: 'green-sage', modules: ['schedule', 'health', 'finance'] },
  { key: 'estetica', name: 'Estética', theme: 'pure-white', modules: ['schedule', 'finance', 'marketing', 'inbox'] },
  { key: 'barbearia', name: 'Barbearia', theme: 'carbon-black', modules: ['schedule', 'barber', 'finance', 'stock'] },
  { key: 'academia', name: 'Academia', theme: 'carbon-black', modules: ['schedule', 'finance', 'people'] },
  { key: 'personal', name: 'Personal trainer', theme: 'carbon-black', modules: ['fitness', 'schedule', 'finance'] },
  { key: 'comercio', name: 'Comércio físico', theme: 'bout-original', modules: ['pdv', 'stock', 'finance'] },
  { key: 'vestuario', name: 'Loja de roupas', theme: 'bout-original', modules: ['pdv', 'stock', 'finance'] },
  { key: 'autopecas', name: 'Autopeças', theme: 'carbon-black', modules: ['stock', 'pdv', 'commerce', 'finance'] },
  { key: 'oficina', name: 'Oficina', theme: 'carbon-black', modules: ['operations', 'stock', 'finance'] },
  { key: 'ecommerce', name: 'E-commerce', theme: 'bout-original', modules: ['commerce', 'stock', 'finance', 'marketing'] },
  { key: 'agencia', name: 'Agência de marketing', theme: 'bout-original', modules: ['crm', 'projects', 'marketing', 'finance'] },
  { key: 'consultoria', name: 'Consultoria', theme: 'corporate-blue', modules: ['crm', 'projects', 'documents', 'finance'] },
  { key: 'contabil', name: 'Escritório contábil', theme: 'corporate-blue', modules: ['crm', 'documents', 'finance', 'inbox'] },
  { key: 'juridico', name: 'Escritório jurídico', theme: 'corporate-blue', modules: ['crm', 'documents', 'projects', 'finance'] },
  { key: 'petshop', name: 'Petshop', theme: 'pure-white', modules: ['pet', 'pdv', 'stock', 'finance'] },
  { key: 'veterinaria', name: 'Veterinário', theme: 'clinic-minimal', modules: ['pet', 'schedule', 'finance'] },
  { key: 'restaurante', name: 'Restaurante, bar ou lanchonete', theme: 'carbon-black', modules: ['restaurant', 'stock', 'finance'] },
  { key: 'servicos', name: 'Prestador de serviços', theme: 'pure-white', modules: ['crm', 'operations', 'schedule', 'finance'] },
  { key: 'outro', name: 'Outro segmento', theme: 'bout-original', modules: ['crm', 'finance'] },
];

// Perfis profissionais (base modular): cada segmento é um perfil com versão e estado. O perfil configura o menu
// (módulos e nomes) e os dados iniciais (categorias de receita), mas nunca dá permissão: só a função (papel) autoriza ações.
// Perfil novo entra como 'planned' (aparece "Em desenvolvimento" no onboarding) e só vira 'available' depois dos testes.
// Mudou o que um perfil faz? Suba a versão: as empresas guardam com qual versão foram configuradas.
const PROFILE_SETUP = {
  // v2 (perfil Médico de consultório): recepção com check-in e fila, atendimento com rascunho protegido e retorno,
  // espera medida da chegada ao início; abre no painel Hoje do Health
  clinica: { version: 2, name: 'Médico de consultório', labels: { customers: 'Pacientes' }, home: 'saude?aba=hoje', home_module: 'health', income: ['Consultas', 'Procedimentos'] },
  // v2 (perfil Fisioterapeuta): plano de sessões com objetivo funcional e reavaliação; abre no painel Hoje do Health
  fisioterapia: { version: 2, name: 'Fisioterapeuta', labels: { customers: 'Pacientes' }, home: 'saude?aba=hoje', home_module: 'health', income: ['Sessões', 'Pacotes de sessões'] },
  // v2 (perfil Dentista): odontograma por dente e face, plano de tratamento com orçamento versionado e aceite por
  // item, execução ligada ao dente; abre no painel Hoje do Health (cadeira de hoje, aprovações, procedimentos)
  odontologia: { version: 2, name: 'Dentista', labels: { customers: 'Pacientes' }, home: 'saude?aba=hoje', home_module: 'health', income: ['Consultas', 'Tratamentos'] },
  // v2 (perfil Psicólogo): série semanal na agenda, presença, honorários com recibo ao responsável financeiro e
  // anotação restrita; abre no painel Hoje do Health com o indicador de faltas
  psicologia: { version: 2, name: 'Psicólogo', labels: { customers: 'Pacientes' }, home: 'saude?aba=hoje', home_module: 'health', income: ['Sessões', 'Honorários'] },
  // v2 (perfil Nutricionista): avaliações com medidas, plano alimentar versionado liberado ao paciente por link,
  // PDF conferido e entrega repetível; abre no painel Hoje do Health
  nutricao: { version: 2, name: 'Nutricionista', labels: { customers: 'Pacientes' }, home: 'saude?aba=hoje', home_module: 'health', income: ['Consultas', 'Acompanhamentos'] },
  // v2 (perfil Esteticista): avaliações, pacotes e agenda de salas no BOUT Estética; abre no painel Hoje
  estetica: { version: 2, name: 'Esteticista', modules: ['schedule', 'aesthetics', 'finance', 'inbox'], home: 'estetica?aba=hoje', home_module: 'aesthetics', income: ['Procedimentos', 'Pacotes de sessões'] },
  // v2 (perfil Barbeiro): abre na Fila de hoje (painel Hoje); fila + agenda + clube com benefício do ciclo
  barbearia: { version: 2, name: 'Barbeiro (barbearia)', home: 'barbearia?aba=fila', home_module: 'barber', income: ['Cortes e barba', 'Clube de assinatura'] },
  academia: { labels: { customers: 'Alunos' }, income: ['Mensalidades'] },
  // v1 (perfil Personal trainer): alunos, fichas e execuções no BOUT Personal; abre no painel Hoje
  personal: { labels: { customers: 'Alunos' }, home: 'personal?aba=hoje', home_module: 'fitness', income: ['Aulas e consultoria de treino'] },
  // v2 (perfil Mecânico automotivo): entrada de veículos, vistoria, autorização por item e execução; abre no painel Hoje das OS
  oficina: { version: 2, name: 'Mecânico automotivo', home: 'os?aba=hoje', home_module: 'operations', income: ['Mão de obra', 'Peças'] },
  // v2 (perfil Comerciante de autopeças): balcão com busca por código original/paralelo e aplicação confirmada,
  // reserva por linha com conferência da prateleira, conciliação do saldo informado pelos canais; abre no painel Hoje do Estoque
  autopecas: { version: 2, name: 'Comerciante de autopeças', home: 'estoque?aba=hoje', home_module: 'stock', income: ['Venda de peças'] },
  // v1 (perfil Lojista de vestuário): modelo com grade de cor e tamanho, recebimento em grade com divergência por variante,
  // troca pelo SKU correto com ajuste no caixa; abre no painel Hoje do PDV
  vestuario: { name: 'Lojista de vestuário', home: 'pdv?aba=hoje', home_module: 'pdv', income: ['Vendas de roupas'] },
  agencia: { income: ['Contratos mensais'] },
  consultoria: { income: ['Honorários'] },
  contabil: { income: ['Honorários'] },
  juridico: { labels: { customers: 'Clientes e partes' }, income: ['Honorários'] },
  petshop: { labels: { customers: 'Tutores' }, income: ['Banho e tosa'] },
  // v1 (perfil Veterinário): prontuário animal por pet (rascunho protegido e assinatura), peso, vacinas com lembrete,
  // retornos por animal e exportação por pet; abre no painel Hoje do BOUT Pet
  veterinaria: { labels: { customers: 'Tutores' }, home: 'pet?aba=hoje', home_module: 'pet', income: ['Consultas veterinárias', 'Vacinas e procedimentos'] },
  restaurante: { income: ['Vendas no salão', 'Delivery'] },
};
const PROFILES = SEGMENTS.map((s, i) => ({ key: s.key, name: s.name, version: 1, status: 'available', theme: s.theme, modules: s.modules,
  labels: {}, income: [], ...(PROFILE_SETUP[s.key] || {}), sort: i }));

const GOALS = [
  ['vender_mais', 'Vender mais'], ['organizar_financeiro', 'Organizar o financeiro'], ['reduzir_custos', 'Reduzir custos'],
  ['organizar_agenda', 'Organizar a agenda'], ['controlar_estoque', 'Controlar estoque'], ['gerir_equipe', 'Gerir a equipe'],
  ['marketing', 'Melhorar o marketing'], ['automatizar', 'Automatizar tarefas'],
];

/* ---------- onboarding guiado: áreas, palavras que a pessoa digita e o que cada profissão costuma fazer ---------- */
const AREAS = [['saude', 'Saúde'], ['beleza', 'Beleza e bem-estar'], ['esporte', 'Esporte e treino'], ['comercio', 'Loja e comércio'],
  ['online', 'Vendas pela internet'], ['alimentacao', 'Alimentação'], ['automotivo', 'Automotivo'], ['pets', 'Pets'],
  ['escritorio', 'Escritório e consultoria'], ['marketing', 'Marketing e criação'], ['servicos', 'Serviços técnicos e em domicílio'], ['outros', 'Outros']];
// flags: s = vende produtos, v = presta serviços, a = agenda, e = estoque, o = vende on-line, t = equipe comercial
const SEGMENT_HINTS = {
  clinica: ['saude', 'medico medica consultorio clinica consulta medicina clinico geral pediatra ginecologista dermatologista cardiologista', 'va'],
  fisioterapia: ['saude', 'fisio fisioterapeuta reabilitacao rpg pilates clinico ortopedia', 'va'],
  odontologia: ['saude', 'dentista dente odonto ortodontia implante aparelho clareamento', 'va'],
  psicologia: ['saude', 'psicologo psicologa terapia terapeuta psicoterapia psicanalista saude mental', 'va'],
  nutricao: ['saude', 'nutricionista dieta plano alimentar emagrecimento nutri', 'va'],
  estetica: ['beleza', 'esteticista estetica depilacao limpeza de pele sobrancelha cilios unha manicure salao spa massagem harmonizacao', 'va'],
  barbearia: ['beleza', 'barbeiro barba corte masculino barbershop cabeleireiro', 'vase'],
  academia: ['esporte', 'academia ginastica musculacao crossfit studio pilates funcional box luta', 'va'],
  personal: ['esporte', 'personal trainer treinador treino educador fisico consultoria de treino', 'va'],
  comercio: ['comercio', 'loja comercio mercado mercearia varejo papelaria conveniencia material de construcao armarinho presentes', 'se'],
  vestuario: ['comercio', 'loja de roupas roupa roupas moda boutique confeccao calcados lingerie infantil multimarcas brecho', 'se'],
  autopecas: ['automotivo', 'loja de autopecas autopecas auto pecas pecas de carro distribuidora de pecas balcao de pecas moto pecas', 'se'],
  oficina: ['automotivo', 'mecanico mecanica oficina funilaria pintura auto center carro moto revisao freio suspensao', 'vea'],
  ecommerce: ['online', 'loja virtual ecommerce e-commerce marketplace mercado livre shopee amazon vendedor online dropshipping', 'seo'],
  agencia: ['marketing', 'agencia social media trafego pago gestor de marketing designer conteudo midias sociais', 'vt'],
  consultoria: ['escritorio', 'consultor consultoria mentoria mentor coach treinamento empresarial', 'vt'],
  contabil: ['escritorio', 'contador contadora contabilidade contabil escritorio contabil fiscal imposto', 'v'],
  juridico: ['escritorio', 'advogado advogada advocacia juridico processos escritorio de advocacia', 'v'],
  petshop: ['pets', 'pet shop petshop loja de racao banho e tosa racao acessorios pet', 'svea'],
  veterinaria: ['pets', 'veterinario veterinaria clinica veterinaria vet vacina animal', 'va'],
  restaurante: ['alimentacao', 'restaurante bar lanchonete hamburgueria pizzaria delivery cafeteria marmita padaria comida', 'se'],
  servicos: ['servicos', 'prestador eletricista encanador tecnico manutencao instalacao reforma limpeza diarista ar condicionado assistencia tecnica', 'va'],
  outro: ['outros', 'outro outros nao encontrei', ''],
};
// Perguntas do perfil: o que a resposta muda na recomendação fica no servidor (recommend) e nos objetivos.
const PROFILE_Q = {
  channels: [['indicacao', 'Indicação de clientes'], ['redes', 'Instagram, TikTok ou Facebook'], ['whatsapp', 'WhatsApp'], ['google', 'Google ou site próprio'], ['ponto', 'Loja ou ponto físico'], ['marketplace', 'Marketplaces (Mercado Livre, Shopee, Amazon…)']],
  billing: [['atendimento', 'Por atendimento ou consulta'], ['pacote', 'Pacotes ou planos mensais'], ['orcamento', 'Orçamento aprovado pelo cliente'], ['balcao', 'Venda no balcão ou caixa'], ['contrato', 'Contrato mensal ou honorários'], ['online', 'Pagamento on-line (Pix, link, cartão)']],
  where: [['local', 'No meu espaço'], ['cliente', 'Na casa ou empresa do cliente'], ['online', 'On-line'], ['misto', 'Um pouco de cada']],
  pains: [['agenda', 'Faltas e agenda bagunçada', ['organizar_agenda']], ['lucro', 'Não sei quanto sobra no fim do mês', ['organizar_financeiro']], ['custos', 'Gasto mais do que deveria', ['reduzir_custos']],
    ['estoque', 'Produto que some ou acaba sem aviso', ['controlar_estoque']], ['clientes', 'Poucos clientes novos', ['vender_mais', 'marketing']], ['cobranca', 'Clientes que atrasam pagamento', ['organizar_financeiro']],
    ['equipe', 'Equipe desorganizada', ['gerir_equipe']], ['manual', 'Muito trabalho manual e repetido', ['automatizar']]],
};

// Monte seu app: partes de cada módulo que a empresa pode ligar e desligar (as abas da página do módulo).
// [chave, nome, ícone, perfil?]. Com perfil, a parte só existe para empresas daquela profissão (ex.: Balcão de autopeças).
// Pelo menos uma parte fica ligada. Esconder uma parte não apaga dados. "Configurar" não é parte: fica sempre.
const MODULE_SECTIONS = {
  finance: [['resumo', 'Resumo', 'pie-chart'], ['caixas', 'Caixas e bancos', 'wallet'], ['pagar', 'Contas a pagar', 'arrow-up-right'], ['receber', 'Contas a receber', 'arrow-down-right'],
    ['fluxo', 'Fluxo de caixa', 'activity'], ['dre', 'DRE', 'bar-chart'], ['contas', 'Contas e categorias', 'wallet']],
  schedule: [['agenda', 'Agenda', 'calendar'], ['espera', 'Lista de espera', 'clock']],
  stock: [['hoje', 'Hoje', 'calendar', 'autopecas'], ['balcao', 'Balcão', 'handshake', 'autopecas'], ['aplicacoes', 'Aplicações', 'search', 'autopecas'], ['grade', 'Grade de produtos', 'layers', 'vestuario'],
    ['produtos', 'Produtos', 'package'], ['movimentos', 'Movimentações', 'history'], ['compras', 'Compras', 'shopping-bag'], ['inventario', 'Inventário', 'check-square'], ['relatorios', 'Relatórios', 'bar-chart'], ['cadastros', 'Fornecedores e categorias', 'layers']],
  crm: [['funil', 'Funil', 'kanban'], ['lista', 'Lista', 'file-text'], ['followups', 'Follow-ups', 'clock'], ['relatorios', 'Relatórios', 'bar-chart']],
};

module.exports = { MODULES, PERMISSIONS, PLANS, planModules, ROLE_TEMPLATES, SEGMENTS, PROFILES, GOALS, AREAS, SEGMENT_HINTS, PROFILE_Q, MODULE_SECTIONS };
