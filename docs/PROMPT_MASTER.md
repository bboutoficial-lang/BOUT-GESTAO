# BOUT ONE — BUSINESS OPERATING SYSTEM

## 1. Objetivo do projeto

Desenvolva uma plataforma empresarial completa chamada BOUT ONE, pertencente à BOUT Marketing & Consulting.

O modelo de negócio será SWaS — Software with a Service — combinando software empresarial, inteligência artificial, automações, consultoria, marketing, educação e serviços especializados.

O sistema deverá atender empresas de diferentes segmentos, permitindo que cada empresa personalize suas funcionalidades e identidade visual.

Não desenvolva apenas uma landing page, protótipo ou interface demonstrativa. Desenvolva uma aplicação funcional, segura, escalável e com armazenamento persistente.

## 2. Regras de desenvolvimento e economia de recursos

Antes de começar, analise os arquivos existentes do projeto.

Crie e mantenha atualizados:

- PROJECT_SPEC.md: requisitos gerais.
- ARCHITECTURE.md: arquitetura do sistema.
- DESIGN_SYSTEM.md: identidade visual e componentes.
- DATABASE.md: estrutura do banco de dados.
- ROADMAP.md: etapas de desenvolvimento.
- PROGRESS.md: funcionalidades concluídas e pendentes.
- CHANGELOG.md: histórico de alterações.
- CLAUDE.md: instruções permanentes de desenvolvimento.
- README.md: instalação e configuração.
- .env.example: variáveis de ambiente necessárias.

Não reproduza estes documentos integralmente nas respostas.

Nas próximas etapas, consulte somente os arquivos e trechos necessários à tarefa.

Regras obrigatórias:

- Não reconstrua funcionalidades que já estão funcionando.
- Não reescreva arquivos completos sem necessidade.
- Não altere a identidade visual sem solicitação.
- Reutilize componentes existentes.
- Evite dependências desnecessárias.
- Não instale bibliotecas redundantes.
- Não utilize dados fictícios em produção.
- Não simule integrações externas como se estivessem funcionando.
- Não crie botões que não realizam nenhuma ação.
- Não habilite recursos incompletos para clientes.
- Não exclua arquivos ou dados sem necessidade.
- Preserve as funcionalidades anteriores.
- Execute testes direcionados após cada etapa.
- Atualize o PROGRESS.md e o CHANGELOG.md.

Ao concluir uma tarefa, responda resumidamente:

1. O que foi implementado.
2. Quais arquivos foram alterados.
3. Quais testes foram executados.
4. Quais erros ou dependências permanecem.
5. Qual é a próxima etapa recomendada.

Não desenvolva todos os módulos simultaneamente.

## 3. Arquitetura tecnológica

Utilize preferencialmente:

- Next.js.
- TypeScript.
- Tailwind CSS.
- shadcn/ui e Radix UI.
- Lucide Icons.
- Supabase.
- PostgreSQL.
- Supabase Auth.
- Supabase Storage.
- Biblioteca de gráficos compatível.
- Arquitetura modular.
- PWA.
- Git para versionamento.

Utilize versões estáveis e compatíveis entre si.

Mantenha inicialmente uma aplicação única, organizada em módulos independentes. Não crie múltiplos servidores ou microsserviços sem necessidade.

Separe componentes visuais, lógica de negócio, serviços, banco de dados e permissões.

Prepare a aplicação para:

- Windows.
- Mac.
- iPhone.
- Android.
- Tablets.
- Navegadores.
- Aplicativos nativos no futuro.

Não exponha chaves privadas no frontend.

## 4. Estrutura multiempresa

Cada empresa deverá possuir um ambiente independente.

Utilize identificadores de empresa em todos os registros empresariais aplicáveis.

Implemente:

- Isolamento multiempresa.
- Múltiplas unidades por empresa.
- Múltiplos usuários.
- Convites para colaboradores.
- Alternância entre empresas autorizadas.
- Controle de funções.
- Permissões individuais.
- Registro de alterações.
- Políticas Row Level Security.
- Validação de autorização no servidor.

Uma empresa jamais poderá acessar informações de outra empresa sem autorização específica.

## 5. Identidade visual padrão BOUT

A identidade padrão deverá ser moderna, sofisticada, extremamente minimalista e visualmente atrativa.

Utilize como referências de qualidade visual Apple, Linear, Notion, Stripe, Raycast e Vercel.

Não copie suas marcas ou interfaces.

Paleta padrão:

- Amarelo BOUT: #FFD500.
- Preto Carbon: #101010.
- Graphite: #242424.
- Branco Ice: #F7F8FA.
- Branco puro: #FFFFFF.
- Cinza neutro: #737373.

Utilize Inter ou Geist como fonte principal.

Diretrizes:

- Bordas finas.
- Sombras discretas.
- Espaçamento consistente.
- Ícones minimalistas.
- Hierarquia tipográfica clara.
- Gráficos modernos.
- Cards compactos.
- Animações suaves.
- Excelente contraste.
- Aparência premium.

Utilize o amarelo estrategicamente em ações principais, elementos selecionados e detalhes.

Evite excesso de amarelo, gradientes exagerados, emojis, sombras pesadas e aparência de ERP tradicional.

## 6. BOUT Studio — Personalização visual

Crie uma área em Configurações chamada Aparência e Identidade.

O proprietário da empresa poderá personalizar:

- Nome comercial.
- Logo.
- Ícone da empresa.
- Cor principal.
- Cor secundária.
- Cor de destaque.
- Cor de fundo.
- Cor dos cards.
- Cor do menu lateral.
- Cor dos textos.
- Tema claro ou escuro.
- Tema automático conforme o dispositivo.
- Nomenclatura dos módulos.
- Identidade dos relatórios.
- Identidade do portal do cliente.
- Identidade da página pública de agendamento.

Crie um seletor visual de cores com suporte a HEX e RGB.

Apresente uma prévia em tempo real antes de salvar.

Disponibilize os temas predefinidos:

### BOUT Original

- Amarelo: #FFD500.
- Preto: #101010.
- Graphite: #242424.
- Branco: #FFFFFF.

### Clinic Minimal

- Branco: #FFFFFF.
- Fundo cinza claro: #F4F5F6.
- Preto: #181818.
- Cinza principal: #454545.
- Bordas: #E1E1E1.

Ideal para clínicas, fisioterapia, odontologia e profissionais de saúde.

### Pure White

- Branco: #FFFFFF.
- Cinza suave: #F8F8F8.
- Preto: #171717.

### Carbon Black

- Preto: #101010.
- Graphite: #1B1B1B.
- Cinza claro: #DDDDDD.

### Corporate Blue

- Azul: #3167C6.
- Fundo claro: #F1F5FA.
- Branco: #FFFFFF.
- Azul escuro: #15243A.

### Green Sage

- Verde: #557B6B.
- Fundo claro: #F2F5F2.
- Branco: #FFFFFF.
- Verde escuro: #243A2F.

### Tema personalizado

Permita criar um tema próprio utilizando um seletor de cores.

Implemente os temas por meio de design tokens e variáveis CSS centralizadas.

Utilize tokens semânticos para:

- Background.
- Foreground.
- Primary.
- Primary foreground.
- Secondary.
- Card.
- Sidebar.
- Border.
- Muted.
- Accent.
- Success.
- Warning.
- Destructive.
- Focus ring.

Não utilize cores fixas espalhadas pelos componentes.

Valide contraste e legibilidade automaticamente.

Preserve cores semânticas de alertas, erros e confirmações.

Permita salvar, cancelar, restaurar o padrão BOUT e duplicar temas.

Armazene as preferências no banco de dados por empresa.

As configurações visuais de uma empresa não poderão alterar a identidade de outras empresas ou do painel administrativo BOUT.

## 7. White Label

Permita que empresas autorizadas personalizem a experiência do seu portal público.

Inclua:

- Logo próprio.
- Nome comercial.
- Cores próprias.
- Página de agendamento personalizada.
- Portal dos clientes.
- Página institucional.
- Relatórios personalizados.
- Identificação discreta Powered by BOUT.

Prepare suporte futuro para domínio personalizado.

A remoção da identificação BOUT poderá depender da contratação do recurso White Label.

## 8. Login e cadastro

Crie uma tela de login premium.

No desktop:

- Área institucional da marca.
- Formulário de autenticação minimalista.
- Elementos gráficos abstratos discretos.

No celular:

- Interface simples.
- Login em tela única.
- Excelente usabilidade.

Inclua:

- E-mail.
- Senha.
- Manter conectado.
- Recuperar senha.
- Verificação de e-mail.
- Cadastro de empresa.
- Aceitação de convites.
- Encerramento de sessão.
- Autenticação multifator para perfis privilegiados.

## 9. Onboarding inteligente

No primeiro acesso, apresente pequenas etapas para configurar o ambiente empresarial.

Pergunte:

- Nome da empresa.
- Segmento.
- Número de colaboradores.
- Número de unidades.
- Se vende produtos.
- Se presta serviços.
- Se realiza agendamentos.
- Se possui estoque.
- Se vende pela internet.
- Se possui equipe comercial.
- Quais são seus principais objetivos.

Com base nas respostas, recomende módulos e um tema visual.

Permita personalizar todas as recomendações.

Crie modelos para:

- Clínicas médicas.
- Fisioterapia.
- Odontologia.
- Psicologia.
- Nutrição.
- Estética.
- Academias.
- Comércio físico.
- Autopeças.
- Oficinas.
- E-commerce.
- Agências de marketing.
- Consultorias.
- Escritórios contábeis.
- Escritórios jurídicos.
- Prestadores de serviços.
- Outros segmentos.

Nenhum segmento deverá limitar permanentemente os módulos disponíveis.

## 10. BOUT Modules — Central de funcionalidades

Crie uma central de módulos semelhante a uma loja interna de aplicativos.

Cada módulo deverá apresentar:

- Nome.
- Ícone.
- Descrição.
- Funcionalidades.
- Status.
- Disponibilidade conforme assinatura.
- Dependências.
- Opção de ativar ou desativar.

Quando um módulo for desativado:

- Remova sua aba do menu.
- Remova seus atalhos.
- Remova indicadores específicos.
- Suspenda notificações não essenciais.
- Preserve os dados.
- Preserve registros financeiros e históricos.
- Preserve compromissos existentes.
- Permita reativação posterior.

Valide dependências antes de desativar recursos.

O acesso dependerá simultaneamente do plano contratado, da ativação pela empresa e das permissões individuais.

## 11. Navegação e praticidade

Organize o aplicativo com:

- Menu lateral recolhível.
- Módulos favoritos.
- Menus reorganizáveis.
- Busca universal.
- Atalho Ctrl + K ou Command + K.
- Notificações.
- Perfil.
- Seletor de empresa.
- Ações rápidas.
- Central de ajuda.

No celular, utilize uma barra inferior com:

1. Início.
2. Meu Dia.
3. Ações rápidas.
4. Intelligence.
5. Menu.

Adapte os atalhos aos módulos ativos.

Crie ações rápidas para cadastrar clientes, registrar despesas, registrar vendas, criar tarefas, agendar atendimentos, criar propostas, cadastrar produtos e consultar indicadores.

Permita executar ações importantes em poucos cliques.

## 12. Dashboard personalizável

Crie um dashboard dinâmico com:

- Faturamento.
- Lucro líquido.
- Margem de lucro.
- Fluxo de caixa.
- Clientes.
- Vendas.
- Metas.
- Conversão.
- Contas a pagar.
- Contas a receber.
- Compromissos.
- Follow-ups.
- Tarefas.
- Indicadores de desempenho.
- Recomendações.

Permita adicionar, remover e reorganizar cards.

Permita selecionar períodos e comparar resultados.

Os indicadores devem ser calculados a partir de dados reais cadastrados.

Quando não existirem informações suficientes, apresente estados vazios explicativos.

Não apresente dados fictícios como resultados reais.

## 13. Meu Dia

Crie uma tela de produtividade individual.

Apresente:

- Compromissos de hoje.
- Reuniões.
- Atendimentos.
- Follow-ups com vencimento no dia.
- Tarefas prioritárias.
- Contas próximas do vencimento.
- Notificações relevantes.
- Anotações rápidas.
- Metas.
- Ações recomendadas.

Permita concluir tarefas diretamente nesta tela.

Exiba somente informações autorizadas e relacionadas aos módulos ativos.

## 14. BOUT CRM

Desenvolva um CRM completo com:

- Leads.
- Clientes.
- Funil Kanban.
- Funis personalizados.
- Histórico de contatos.
- Anotações.
- Origem dos leads.
- Propostas.
- Orçamentos.
- Contratos.
- Negociações.
- Responsáveis.
- Follow-ups.
- Vencimentos.
- Comissões.
- Metas comerciais.
- Motivos de perda.
- Taxa de conversão.
- Relatórios.

Etapas iniciais:

Novo lead, contato, qualificação, reunião, proposta, negociação, venda realizada e venda perdida.

Permita arrastar negociações entre etapas.

Destaque follow-ups vencidos.

## 15. BOUT Finance

Inclua:

- Receitas.
- Despesas.
- Contas bancárias.
- Cartões.
- Contas a pagar.
- Contas a receber.
- Parcelamentos.
- Recorrências.
- Centros de custo.
- Categorias.
- Fluxo de caixa.
- DRE gerencial.
- Regime de caixa e competência.
- Margem de contribuição.
- Ponto de equilíbrio.
- Projeções.
- Conciliação.
- Metas financeiras.
- Importação de planilhas.
- Exportação de relatórios.

Diferencie valores previstos, realizados, recebidos e pendentes.

Utilize valores monetários com precisão decimal adequada.

Evite lançamentos duplicados entre módulos.

## 16. BOUT Schedule

Desenvolva uma agenda profissional multissegmentos.

Inclua:

- Visualização diária, semanal e mensal.
- Agendas por profissional.
- Agendas por unidade.
- Serviços.
- Preços.
- Duração dos atendimentos.
- Horários de funcionamento.
- Bloqueios.
- Férias.
- Feriados.
- Salas.
- Equipamentos.
- Lista de espera.
- Reservas.
- Agendamentos recorrentes.
- Confirmações.
- Reagendamentos.
- Cancelamentos.
- Registro de faltas.
- Histórico de atendimentos.

Impeça conflitos de horários no banco de dados e no servidor, inclusive agendamentos simultâneos.

Crie uma página pública de agendamento personalizada por empresa.

## 17. BOUT Health

Crie um módulo administrativo para clínicas e profissionais de saúde.

Inclua:

- Cadastro administrativo de pacientes.
- Gestão de profissionais.
- Agendamentos.
- Pacotes de sessões.
- Sessões utilizadas.
- Sessões restantes.
- Pagamentos.
- Retornos.
- Repasses.
- Taxa de ocupação.
- Taxa de ausência.
- Receita por profissional.
- Histórico administrativo.
- Portal individual do paciente.

Permita utilizar o tema Clinic Minimal.

Separe rigorosamente informações administrativas e clínicas.

Prepare prontuários, evolução clínica, exames e documentos clínicos para uma fase futura, condicionada à validação jurídica, profissional, técnica e de segurança.

Não permita que a equipe BOUT acesse automaticamente informações clínicas.

Não envie dados clínicos identificáveis para a inteligência artificial empresarial.

## 18. BOUT Commerce

Desenvolva gestão de e-commerce com:

- Produtos.
- SKUs.
- Anúncios.
- Pedidos.
- Expedição.
- Comissões.
- Fretes.
- Taxas.
- Impostos.
- Embalagens.
- Publicidade.
- Precificação.
- Lucro por venda.
- Margem por produto.
- Devoluções.
- Cancelamentos.
- Ranking de vendas.
- Relatórios.

Priorize Mercado Livre.

Prepare integrações futuras com Shopee, Amazon, TikTok Shop e lojas próprias.

Comece com cadastro manual e importação de dados.

Somente habilite sincronizações reais após configuração e autorização das APIs.

## 19. BOUT Stock

Inclua:

- Produtos.
- Categorias.
- Código de barras.
- SKUs.
- Estoque disponível.
- Estoque reservado.
- Estoque mínimo.
- Estoque a receber.
- Inventários.
- Fornecedores.
- Pedidos de compra.
- Entradas.
- Saídas.
- Transferências entre unidades.
- Histórico de custos.
- Curva ABC.
- Giro de estoque.
- Sugestões de reposição.

Utilize histórico auditável de movimentações.

## 20. BOUT PDV

Crie uma interface rápida para vendas presenciais.

Inclua:

- Leitura de código de barras.
- Carrinho.
- Cadastro de cliente.
- Descontos autorizados.
- Formas de pagamento.
- Abertura de caixa.
- Fechamento de caixa.
- Sangrias.
- Suprimentos.
- Trocas.
- Devoluções.
- Comissões.
- Comprovantes não fiscais.

Integre estoque e financeiro.

Prepare emissão fiscal somente por integração autorizada e devidamente validada.

## 21. BOUT Operations

Inclua:

- Ordens de serviço.
- Orçamentos.
- Aprovação de clientes.
- Responsáveis.
- Prazos.
- Produtos utilizados.
- Serviços realizados.
- Custos.
- Fotos.
- Anexos.
- Checklists.
- Status.
- Histórico.

Permita utilização por oficinas, assistências técnicas e prestadores de serviços.

## 22. BOUT Marketing

Inclua:

- Calendário editorial.
- Planejamento de conteúdos.
- Roteiros.
- Aprovação de publicações.
- Campanhas.
- Investimento em publicidade.
- Leads gerados.
- CPL.
- CAC.
- LTV.
- ROI.
- ROAS.
- Conversão.
- Relatórios.
- Planejamento estratégico.

Prepare integrações com redes sociais e plataformas de anúncios.

Não invente métricas de campanhas.

## 23. BOUT People

Inclua:

- Colaboradores.
- Organograma.
- Cargos.
- Funções.
- Responsabilidades.
- Metas individuais.
- Metas coletivas.
- Comissões.
- Repasses.
- Disponibilidade.
- Jornada.
- Reuniões individuais.
- Feedbacks.
- Histórico de entregas.
- Treinamentos.
- Indicadores de desempenho.

Proteja informações confidenciais dos colaboradores.

## 24. BOUT Projects

Inclua:

- Projetos.
- Tarefas.
- Subtarefas.
- Kanban.
- Calendário.
- Prazos.
- Responsáveis.
- Prioridades.
- Comentários.
- Arquivos.
- Checklists.
- Tarefas recorrentes.
- Dependências.
- Histórico.

Integre com Meu Dia, CRM, consultoria e demais módulos autorizados.

## 25. BOUT Intelligence

Crie um assistente empresarial integrado ao sistema.

Funcionalidades:

- Análise financeira.
- Análise comercial.
- Análise de indicadores.
- Identificação de problemas operacionais.
- Sugestões de melhoria.
- Planos de ação.
- Roteiros de vendas.
- Planejamentos de marketing.
- Relatórios executivos.
- Sugestões de reposição.
- Análise de rentabilidade.
- Análise de metas.
- Criação de tarefas.
- Comandos por voz.

Utilize uma interface de conversa moderna.

Permita comandos como:

Registre uma despesa de R$ 350.

Mostre meu lucro neste mês.

Quais clientes precisam de follow-up?

Quais produtos estão abaixo do estoque mínimo?

Agende uma reunião amanhã às 14 horas.

O assistente deverá apresentar uma prévia e solicitar confirmação antes de executar alterações relevantes.

Implemente limites de utilização por plano.

Centralize a integração com provedores de IA no backend.

Utilize recomendações baseadas em regras quando não existir um provedor de IA configurado, deixando essa diferença explícita.

## 26. BOUT Automations

Crie automações baseadas em gatilhos, condições e ações.

Exemplos:

- Novo lead cria tarefa comercial.
- Follow-up vencido gera alerta.
- Venda concluída movimenta estoque.
- Pagamento confirmado atualiza financeiro.
- Estoque baixo gera sugestão de compra.
- Agendamento próximo gera lembrete.
- Pacote de sessões próximo do fim gera aviso.
- Contrato próximo do vencimento cria tarefa.
- Meta atingida gera notificação.

Permita ativar, desativar e editar automações.

Crie histórico de execução, prevenção de duplicidades, tratamento de erros e tentativas controladas de reprocessamento.

## 27. BOUT Inbox

Crie uma central de atendimento com:

- Conversas.
- Responsáveis.
- Etiquetas.
- Respostas rápidas.
- Histórico.
- Anotações internas.
- Status.
- Distribuição de atendimentos.
- Indicadores de atendimento.

Prepare integração oficial com WhatsApp Business, e-mail e outros canais.

Não simule mensagens enviadas quando não houver integração configurada.

## 28. BOUT Documents

Inclua:

- Contratos.
- Propostas.
- Orçamentos.
- Comprovantes.
- Arquivos.
- Documentos empresariais.
- Modelos reutilizáveis.
- Controle de versões.
- Prazos.
- Permissões.
- Exportação em PDF.

Prepare integração futura com assinatura eletrônica.

## 29. BOUT Legal

Crie uma central de solicitações jurídicas.

Inclua documentos, contratos, prazos, reuniões, acompanhamento, comunicação privada e histórico.

Permita contratação de serviços jurídicos prestados por profissionais habilitados, conforme as regras profissionais aplicáveis.

Não apresente o software como substituto de um advogado.

## 30. BOUT Accounting

Crie uma central de relacionamento contábil.

Inclua:

- Envio de documentos.
- Solicitações.
- Guias disponibilizadas pelo contador.
- Calendário de obrigações.
- Documentos fiscais.
- Relatórios.
- Histórico.
- Comunicação privada.

Permita contratação separada de serviços contábeis prestados por profissionais habilitados.

## 31. BOUT Website

Permita criar uma página pública empresarial sem programação.

Inclua:

- Logo.
- Nome.
- Identidade visual.
- Descrição.
- Serviços.
- Produtos.
- Catálogo.
- Horários.
- Endereço.
- Contatos.
- Botão de WhatsApp.
- Formulário de captação.
- Agendamento.
- Solicitação de orçamento.

Integre novos contatos ao CRM quando autorizado.

Permita publicar, editar e visualizar a página antes de publicar.

Prepare suporte futuro para domínio personalizado.

## 32. BOUT Reports

Inclua:

- Relatórios financeiros.
- Comerciais.
- Operacionais.
- Marketing.
- Desempenho por unidade.
- Desempenho por profissional.
- Comparação de períodos.
- Relatórios personalizados.
- Exportação PDF.
- Exportação Excel.

Utilize os dados dos módulos ativos.

## 33. BOUT Academy

Crie uma plataforma educacional com:

- Cursos.
- Videoaulas.
- Trilhas.
- Categorias.
- Materiais complementares.
- Progresso.
- Histórico.
- Favoritos.
- Avaliações.
- Controle de acesso.

Inclua conteúdos de marketing, vendas, gestão, finanças, e-commerce, liderança, inteligência artificial e produtividade.

## 34. BOUT Live

Inclua:

- Lives agendadas.
- Indicador vermelho quando estiver ao vivo.
- Notificações para assinantes autorizados.
- Transmissão incorporada.
- Histórico.
- Gravações.
- Permissões por assinatura.

Não simule transmissão ativa.

## 35. BOUT Consulting

Crie uma central exclusiva de consultoria empresarial.

Inclua:

- Agendamento presencial.
- Agendamento online.
- Diagnóstico empresarial.
- Planejamento estratégico.
- Atas.
- Metas.
- Planos de ação.
- Entregas.
- Tarefas.
- Relatórios.
- Histórico.
- Comunicação com consultores.

Separe a agenda operacional da empresa da agenda de consultoria BOUT.

## 36. Integração entre módulos

Utilize fontes únicas de informação para clientes, produtos, serviços, vendas e movimentações.

Exemplos:

Uma venda concluída poderá atualizar estoque, financeiro e relatórios.

Um agendamento confirmado poderá criar compromisso, notificação e registro administrativo.

Uma sessão concluída poderá atualizar o pacote contratado e criar uma cobrança, quando aplicável.

Uma proposta comercial aprovada poderá gerar contrato e tarefas de implantação.

Não registre automaticamente uma receita como recebida sem confirmação do pagamento.

Garanta integridade e evite duplicidade de eventos.

## 37. Planos de assinatura

Mantenha os valores definidos:

### BOUT START — R$ 298,12/mês

- Consultoria mensal online ou presencial.
- Duas videoaulas por mês.
- Dashboard básico.
- CRM básico.
- Gestão de tarefas.
- Acesso aos módulos definidos no plano.

### BOUT ESSENTIAL — R$ 594,21/mês

- Benefícios do Start.
- Duas consultorias mensais.
- Seis videoaulas por mês.
- CRM avançado.
- Gestão financeira.
- Planejamento estratégico.
- Inteligência artificial com limites.

### BOUT GROWTH — R$ 1.198,94/mês

- Consultoria estratégica semanal.
- Academy completa.
- Lives exclusivas.
- Inteligência artificial com limites superiores.
- Indicadores avançados.
- Ecossistema de gestão conforme configuração do plano.
- Atendimento prioritário.

### BOUT ENTERPRISE

Valor e condições personalizados.

Permita também cadastrar planos exclusivos de software, módulos adicionais, licenças por usuário, licenças por unidade, implantação, White Label e serviços especializados.

Marketing, investimento em anúncios, serviços jurídicos e contábeis poderão ser contratados separadamente.

Todos os preços e benefícios deverão ser configuráveis no painel administrativo.

Não cobre duas vezes por funcionalidades já inclusas.

Não realize cobranças adicionais sem confirmação explícita.

## 38. Pagamentos

Prepare uma integração segura com gateway de pagamento compatível com o Brasil.

Inclua:

- Assinaturas.
- Cartão.
- Pix, quando suportado.
- Histórico.
- Upgrade.
- Downgrade.
- Cancelamento.
- Inadimplência.
- Webhooks.
- Validação de pagamentos no servidor.

Não armazene informações completas de cartão.

Teste inicialmente em ambiente de homologação.

## 39. Painel administrativo BOUT

Crie uma área separada do ambiente das empresas clientes.

Inclua:

- Empresas cadastradas.
- Assinantes ativos.
- Novos contratos.
- MRR.
- ARR.
- Churn.
- Inadimplência.
- Módulos contratados.
- Receita por plano.
- Receita por serviço.
- Custos de infraestrutura.
- Consumo de IA.
- Agenda dos consultores.
- Entregas.
- Chamados.
- Indicadores de satisfação.
- Controle de acesso.
- Histórico de alterações.

Organize as quatro áreas societárias:

- CEO & Growth.
- Marketing & Performance.
- Tecnologia & Produto.
- Operações & Customer Success.

Permita responsabilidades especializadas e metas coletivas.

Não estabeleça uma hierarquia societária automática.

## 40. Central de suporte

Inclua:

- Chamados.
- Base de conhecimento.
- Tutoriais.
- Perguntas frequentes.
- Solicitação de melhorias.
- Relato de erros.
- Histórico.
- Status de resolução.

## 41. Notificações

Inclua notificações internas e prepare notificações push para PWA.

Permita configurar:

- Lembretes de reuniões.
- Agendamentos.
- Follow-ups.
- Tarefas.
- Pagamentos.
- Estoque.
- Metas.
- Lives.
- Mensagens.
- Renovações.

Solicite permissões adequadas e respeite preferências individuais.

Evite informações sensíveis nas notificações.

## 42. Permissões

O acesso a cada funcionalidade dependerá de:

1. Plano contratado.
2. Módulo ativo na empresa.
3. Permissão individual.
4. Autorização para acessar o registro.
5. Restrições específicas de informações confidenciais.

Crie perfis configuráveis para administradores, gestores, comercial, financeiro, recepcionistas, profissionais, estoquistas, marketing, clientes e pacientes.

Valide permissões tanto na interface quanto no servidor.

## 43. Banco de dados

Modele entidades centrais para:

- Empresas.
- Unidades.
- Usuários.
- Vínculos entre usuários e empresas.
- Funções.
- Permissões.
- Módulos.
- Módulos ativos.
- Planos.
- Assinaturas.
- Temas.
- Preferências.
- Clientes.
- Produtos.
- Serviços.
- Tarefas.
- Eventos.
- Notificações.
- Logs de auditoria.

Adicione entidades específicas conforme cada módulo for implementado.

Utilize migrations versionadas.

Evite armazenar informações relacionais importantes em estruturas genéricas sem validação.

Crie índices, restrições e relacionamentos adequados.

## 44. Segurança e privacidade

Implemente:

- Isolamento multiempresa.
- Row Level Security.
- Validação de entrada.
- Controle de acesso no servidor.
- Proteção de credenciais.
- Logs de auditoria.
- Backups.
- Testes de recuperação.
- Armazenamento protegido.
- Políticas de retenção.
- Exportação de dados.
- Procedimentos de atendimento à LGPD.
- Limitação de requisições em rotas sensíveis.
- Proteção de arquivos privados.

Não utilize dados reais de clientes nos testes.

Não conceda acesso indiscriminado a informações sensíveis para administradores BOUT.

Não declare conformidade legal ou certificação de segurança sem validação especializada.

## 45. Qualidade visual e desempenho

Crie componentes reutilizáveis para cards, botões, formulários, tabelas, filtros, gráficos, calendários, menus e notificações.

Inclua:

- Skeleton loading.
- Estados vazios.
- Mensagens de erro.
- Feedback de sucesso.
- Transições discretas.
- Paginação.
- Carregamento sob demanda.
- Interface responsiva.
- Acessibilidade.
- Navegação por teclado.
- Suporte a movimento reduzido.

Carregue os módulos conforme necessário para evitar sobrecarregar a aplicação.

## 46. Primeira etapa autorizada

Neste primeiro momento, não implemente todos os módulos descritos.

Faça exclusivamente:

1. Analise os arquivos existentes.
2. Registre os requisitos nos documentos do projeto.
3. Organize a arquitetura.
4. Defina a estrutura do banco de dados principal.
5. Defina o Design System.
6. Implemente a fundação visual e técnica.
7. Implemente autenticação e estrutura multiempresa.
8. Crie o onboarding.
9. Implemente os temas e a personalização visual.
10. Crie a estrutura de navegação.
11. Implemente a central de módulos.
12. Crie o dashboard inicial.
13. Execute os testes pertinentes.

Caso alguma credencial externa não esteja disponível, documente exatamente o que precisa ser configurado, sem inventar valores ou conexões.

Não avance para os módulos operacionais até receber o próximo comando.

O objetivo é construir uma plataforma sólida que possa crescer sem precisar ser reconstruída.

BOUT ONE — Sua empresa. Suas necessidades. Seu sistema.