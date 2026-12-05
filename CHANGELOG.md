# Changelog

## [0.97.0] · 05/12/2026 · Busca inteligente em todas as profissões e abas
### Alterado
- **Busca padrão do BOUT em todas as abas com pesquisa** (clientes, pacientes, alunos, pets, pessoas, fornecedores, financeiro, CRM, documentos, fiscal, OS, oficina, orçamentos, pedidos, devoluções, vendas on-line, vestuário, atendimento, projetos, tarefas, busca geral do topo e os filtros feitos na própria tela):
  - cada palavra pode ser só o começo: "corte cabe" acha "Corte de cabelo", "joa sil" acha "João da Silva", "amor gol g4" acha o amortecedor do Gol G4; com 3 letras já busca;
  - sem diferença de acento e maiúscula; "de", "da", "pra"... são ignorados;
  - números e códigos valem no meio e sem pontuação: "99999" acha o telefone, "5w30" acha "5W-30";
  - parecidos: palavra de 5 letras ou mais aceita uma letra errada, faltando ou sobrando ("amortecdor", "pastilia"); de 8 ou mais, até duas.
- **Peças e produtos**: a busca também olha fabricante, cor, tamanho, códigos equivalentes e a aplicação (montadora, modelo, motor). O ano dito ("amor gol g4 2001") precisa caber na faixa da aplicação ou na faixa escrita no nome ("2000/2005"). Os resultados vêm do mais certo para o menos, com "serve Gol G4 2000–2005".
- **Similares**: no PDV, nos pedidos, na OS e no balcão das autopeças, depois dos achados aparecem as peças de outras marcas com o mesmo código equivalente, com o selo "Similar".
- Balcão das autopeças: o campo de código também aceita o nome da peça com o veículo.
## [0.96.0] · 05/12/2026 · Impressões nas cores BOUT e áudio na OS que já existe
### Alterado
- **Impressões nas cores do padrão BOUT** (amarelo #FFD500 e preto #101010): faixa amarela no cabeçalho, etiquetas "Empresa" e "Cliente" em preto com letra amarela, quadros com fundo amarelo claro, cabeçalho das tabelas em amarelo, títulos de seção com marca amarela e selo "Powered by BOUT" preto e amarelo. Na bobina (PDV e comanda) as cores ficam leves para a impressora térmica. Empresas com White Label continuam com impressão neutra.
- **Falar pedido numa OS que já existe**: o áudio procura nas OS em aberto o nome completo do cliente (ou nome e sobrenome), a placa (mesmo falada com espaço, como "QWE 4R56") e o carro (modelo), além do nº da OS. A lista mostra por que cada OS foi achada e a mais certa vem primeiro; dá para escolher outra ou abrir uma OS nova.
## [0.95.0] · 05/12/2026 · Impressões no padrão da empresa e lançamentos pelo ⋮ da OS
### Adicionado
- **Todas as impressões no mesmo padrão**: logo da empresa no canto superior esquerdo, título e dados do documento à direita, quadro **Empresa** (nome, razão social, CNPJ/IE, telefone, e-mail e endereço do emitente fiscal) e quadro **Cliente** separados, e rodapé "Powered by BOUT".
  - Vale para OS, pedido de venda e proposta, logística reversa, pedido on-line, comprovante do PDV e comanda do restaurante (bobina 80 mm), recibos, contas agrupadas, proposta e contrato do CRM, documentos, relatórios, consultoria, prontuário (quadro Paciente), QR codes do cardápio e as listas impressas.
  - O quadro do cliente traz documento, telefone, e-mail e endereço completo do cadastro.
  - Empresa com White Label (ocultar a marca BOUT) continua sem a marca nos impressos.
- **⋮ da OS**: "Lançar estoque" (as peças autorizadas saem do estoque antes de concluir) e "Estornar estoque"; "Lançar contas" (o que falta receber cai direto em Contas a receber, com vencimento e forma de pagamento) e "Estornar contas" (cancela a conta enquanto não foi recebida).
### Alterado
- O estoque da OS passa a ser acertado pelo que já saiu: concluir depois de lançar não baixa de novo (só a diferença, se os itens mudaram) e cancelar devolve só o que saiu.
## [0.94.0] · 05/12/2026 · Menu ⋮ nos pedidos da OS e de Vendas online
### Adicionado
- **Ordens de serviço**: menu ⋮ em cada OS da lista, só com o que a OS aceita naquele momento e com as mesmas permissões da tela da OS.
  - Abrir, enviar para aprovação (ou gerar novo link), registrar aprovação, iniciar serviço, concluir, entregar ao cliente, emitir NFS-e (com o Fiscal), imprimir, reabrir como orçamento, cancelar e arquivar.
  - As ações com janela (aprovação, entrega, cancelamento) abrem a OS já com a janela da ação.
- **Vendas online**: menu ⋮ em cada pedido da lista.
  - Abrir, marcar como pago, enviado (com transportadora e rastreio) ou entregue, dar baixa no estoque pendente, imprimir o pedido, copiar o código de rastreio, cancelar e registrar devolução.
- Menu ⋮ de lista reaproveitável (`actionMenu` em `ui.js`), com Esc para fechar.
## [0.93.0] · 05/12/2026 · Logística reversa no PDV
### Adicionado
- **Logística reversa** (PDV, aba nova): devolução de itens de um pedido de venda.
  - Nasce no ⋮ do pedido ("Gerar logística reversa"), com motivo, quanto volta de cada item, transportadora e código de postagem/rastreio.
  - Nunca devolve mais do que foi vendido; o valor é o líquido do item (já com o desconto).
  - Situações: solicitada → em trânsito → recebida → finalizada (ou cancelada antes de receber).
  - Ao receber, os itens voltam ao estoque (se o pedido tinha dado baixa e a pessoa marcar).
  - Ao finalizar, o reembolso (Pix, transferência, dinheiro ou estorno no cartão) vira uma conta a pagar para o cliente; vale-crédito fica registrado na devolução.
  - Menu ⋮ da devolução: rastreio, marcar como recebida, finalizar, imprimir e cancelar.
## [0.92.0] · 05/12/2026 · Pedidos de venda, propostas comerciais e NF de saída no PDV
### Adicionado
- **Pedidos de venda** (PDV, aba nova), no padrão Bling e sem unidade de negócio:
  - Cliente (com cadastro rápido no +), vendedor, data da venda e data prevista.
  - Itens do estoque com quantidade, preço e desconto por item; adicionar por nome, SKU ou leitor de código de barras.
  - Desconto no total, frete e total.
  - Comissão do vendedor (vem a dele ou a padrão; pode ajustar) com o valor calculado sobre o total sem o frete.
  - Pagamento: forma, condição em dias ("30 60 90") com "Gerar parcelas", parcelas editáveis e categoria do Financeiro.
  - Transportador, frete por conta (CIF/FOB), observações (saem na impressão) e observações internas.
- **Menu ⋮ do pedido**, só com o que funciona de verdade: editar, gerar NF-e, lançar/estornar estoque, lançar/estornar contas a receber (uma por parcela), marcar como atendido, clonar, imprimir, enviar por WhatsApp e cancelar (estorna o que estava lançado).
- **Propostas comerciais** (PDV, aba nova): o mesmo formulário com validade; o ⋮ gera o pedido de venda (uma vez só), marca como não aprovada, clona, imprime e envia por WhatsApp.
- **Notas fiscais de saída** (PDV, aba nova, com o Fiscal ligado): a lista de notas emitidas, a mesma do Fiscal.
- **NF-e do pedido de venda**: o pedido vira origem no Fiscal, com o frete rateado nos itens e a modalidade do frete; uma NF-e válida por pedido.
- **Menu ⋮ na lista de Vendas do PDV**: abrir, imprimir comprovante, emitir NFC-e ou NF-e, troca/devolução e cancelar.
## [0.91.0] · 05/12/2026 · Cadastros: clientes, vendedores e produtos
### Adicionado
- **Cadastros**: com o PDV ou o Estoque ligados, o menu Clientes vira Cadastros, com as abas Clientes, Vendedores e Produtos (cada aba só aparece para quem tem acesso ao módulo).
- **Vendedores**: as pessoas da equipe que vendem no PDV.
  - Comissão própria por vendedor (em branco usa a comissão padrão do PDV); vale para as vendas feitas daqui em diante.
  - Meta de vendas do mês com o quanto já foi atingido.
  - Vendas, valor vendido e comissão do mês, e a data da última venda.
  - "Aparece no caixa": quem fica fora não aparece na lista de vendedores do PDV, sem perder o acesso ao sistema.
- **Produtos**: o mesmo cadastro do Estoque, com busca, novo produto e edição.
### Alterado
- O checkbox da NF de entrada usa o mesmo padrão dos outros formulários.
## [0.90.0] · 05/12/2026 · NF de entrada no Estoque
### Adicionado
- **NF de entrada** (Estoque, aba nova): importe o XML da NF-e do fornecedor (um ou vários).
  - Cada item vem com quantidade e custo da nota, já com desconto.
  - O produto é sugerido sozinho: pelo código que aquele fornecedor usou antes, pelo código de barras ou pelo SKU.
  - Para cada item: ligar a um produto (com busca), cadastrar produto novo ou ignorar (brinde, uso interno).
  - "Dar entrada no estoque" soma o saldo com o custo da nota e atualiza o custo médio.
  - Produtos novos são cadastrados com nome, código, código de barras, unidade e NCM da nota (o preço de venda você define depois).
  - O código do fornecedor fica aprendido: a próxima NF já vem ligada.
  - Opcional: as duplicatas da nota viram contas a pagar na mesma hora (com categoria).
  - A mesma NF não entra duas vezes e repetir a entrada não soma de novo; a NF pode ser cancelada com motivo antes da entrada.
  - Fornecedor novo é cadastrado pelo CNPJ da nota.
### Corrigido
- A busca de produtos do Estoque agora ignora acento ("oleo" acha "Óleo").
## [0.89.0] · 05/12/2026 · Listas compactas e Comissões no Financeiro
### Alterado
- **Listas no padrão mais compactas e alinhadas**:
  - A lista usa a largura toda da tela.
  - Letras menores e linhas mais baixas: cada conta cabe em uma linha.
  - Filtro e barra lateral mais estreitos.
  - O texto das ações e ferramentas quebra linha em vez de sair do quadro, e não aparece mais a barra de rolagem lateral.
  - Vale para todas as listas no padrão (Financeiro, OS, PDV, Clientes, Estoque, Notas fiscais…).
### Adicionado
- **Comissões no Financeiro** (aba nova, só para a conta proprietária): apuração do mês por profissional, regras e fechamentos/pagamentos. São as mesmas da Equipe; cada profissional continua vendo só os próprios ganhos em Meu trabalho.
### Técnico
- A leitura da NF-e foi separada em funções reutilizáveis (`parseItems`, `importPayables`), para a NF de entrada do Estoque.
- A migration 081 cria as tabelas da NF de entrada (`stk_nfe_entries`, `stk_nfe_items` e `stk_supplier_codes`); a tela vem na próxima versão.
## [0.88.0] · 05/12/2026 · Contas a pagar e a receber no padrão Bling; lançar pela NF e pelo boleto
### Adicionado
- **Lista no padrão Bling**:
  - Título e seletor **"Todas as contas financeiras"** com busca: todas, "Sem conta financeira" ou cada conta.
  - Colunas: Fornecedor ou Cliente, Histórico, Forma de pagamento, Nº documento (a pagar), Vencimento, Valor, Situação (Atrasada, Em aberto, Paga/Recebida, Cancelada; ícone de recorrente) e menu ⋮ (dar baixa, editar, cancelar).
  - Filtro à esquerda: Opção, Categoria, Tipo de pagamento (única, parcelada, recorrente), Forma de pagamento, Valor, Nº documento e Vendedor (a receber).
  - Busca por nome, e-mail, CPF/CNPJ ou histórico.
  - Na lateral:
    - Ações: Baixar selecionados, Alterar categorias, Imprimir agrupado por fornecedor ou cliente, Gerar recibos e Cancelar.
    - Informações: quantidade e valor total.
    - Ferramentas de apoio: Gerenciar pagamentos, Gerenciar contas recorrentes, Gerenciar categorias e Importação de registros financeiros.
- **Formulário no padrão Bling**:
  - Fornecedor (com **+** para cadastrar na hora) e Valor; Emissão, Competência e Vencimento.
  - Histórico com contador de caracteres.
  - Abas Pagamento, Ocorrência e Anexos.
  - Rodapé Cancelar · Salvar e dar baixa · Salvar.
- **Lançar NF do fornecedor**:
  - Escolha o XML da NF-e (um ou vários). Cada duplicata (boleto) vira uma conta a pagar com vencimento e valor, no formato "Ref. a NF nº 017285" e documento "017285/02".
  - O fornecedor é achado pelo CNPJ ou cadastrado.
  - A prévia permite ajustar vencimentos e avisa se a NF foi emitida para outro CNPJ.
  - Importar de novo não duplica.
- **Ler boleto** no formulário: pela linha digitável ou pelo código de barras, preenche valor, vencimento e forma "Boleto", conferindo o dígito verificador. Conta de consumo traz o valor.
### Técnico
- `server/fin-import.js`: `POST /finance/nfe/preview`, `POST /finance/nfe/import` (chave de importação `nfe:<chave>:<parcela>`) e `POST /finance/boleto/parse`. A leitura é feita no próprio servidor, sem serviço externo.
- `GET /finance/entries` ganhou os filtros `account=none`, `group`, `amount`, `document` e `seller`, e a busca por e-mail e CPF/CNPJ. Sem migration.
- Testes em `tests/fin-import.test.js`.
## [0.87.0] · 05/12/2026 · Oficina: fila de trabalho e pátio
### Adicionado
- **Fila de trabalho no Hoje da oficina**:
  - Cada carro aparece num cartão com a próxima ação, quem precisa agir (recepção, consultor, mecânico, estoque/compras), a promessa de entrega, há quanto tempo está parado e as tarefas feitas.
  - A ordem é: atrasados primeiro, depois a promessa mais próxima.
  - "Minhas" mostra o que é do mecânico e as tarefas sem dono.
  - No celular, o mecânico começa, pausa e conclui a tarefa no próprio cartão, com botões grandes.
- **Pátio** (aba nova): quadro por fase (aguardando aprovação, na fila, em execução, parado, pronto para retirada), por box ou em lista compacta. Duas OS em execução no mesmo box ficam sinalizadas.
- **Boxes da oficina**: box, elevador, vaga ou terceiro.
- **Promessa de entrega** com data e hora. Mudar a promessa pede o motivo, e o histórico mostra de quanto para quanto, quem mudou e por quê.
- **Impedimento** da OS: peça, cliente, terceiro, ferramenta ou outro, com observação e "parado desde". Falta de peça no estoque já aparece sozinha como impedimento.
- **Tempo por tarefa** (aba "Pátio e tempo" na OS):
  - Iniciar, pausar com motivo, retomar e concluir. O tempo em pausa não conta: 40 min ativos + 20 de pausa + 30 ativos dão 70 min produtivos.
  - Repetir a ação não muda nada.
  - A mesma pessoa não fica em duas tarefas: ao começar outra, a anterior é pausada como "outro serviço".
  - Peça é marcada como instalada, sem cronômetro.
- A fase da OS e o estado de cada tarefa são separados: um carro pode estar em execução e ainda ter um item aguardando aprovação.
### Técnico
- Migration 080: `ops_boxes`, `ops_promises` e `ops_item_logs`.
- `ops_orders` ganhou `box_id`, `promised_at`, `block_reason`, `block_note` e `blocked_at`.
- `ops_items` ganhou `work_state`, `work_started_at`, `run_since`, `active_ms` e `pause_reason`.
- Rotas em `server/yard.js`. O "Executar" antigo continua funcionando e marca a tarefa como concluída.
- Testes em `tests/yard.test.js`.
## [0.86.0] · 05/12/2026 · Oficina: do orçamento à ordem de serviço
### Adicionado
- **Novo orçamento** na oficina (botão no topo das Ordens de serviço e nova aba **Orçamentos**). A abertura direta da OS ("Entrada de veículo") e o orçamento dentro de uma OS continuam iguais.
- **Receber o carro** em 4 campos, nesta ordem:
  - Nome do cliente, placa, quilometragem de entrada e carro.
  - Os campos ficam guardados no aparelho até salvar: se a câmera ou a página fechar, eles voltam.
  - A placa já cadastrada sugere o veículo e o cliente, com confirmação.
  - Km menor que a última leitura fica sinalizado para conferência.
  - Um nome igual não une clientes.
- **Fotos do carro na chegada**, como última etapa:
  - Várias fotos pela câmera do celular ou pela galeria, com prévia.
  - A que falhar mostra "Enviar de novo". A que ficou pendente depois de reabrir mostra "Tirar de novo".
  - As fotos ficam no orçamento e vão para a OS como fotos de entrada.
- **Montar o orçamento**:
  - Peças do estoque e serviços do catálogo, com quantidade, preço, prazo, validade e desconto.
  - O total aparece na hora e dá para salvar como rascunho.
  - O orçamento tem número próprio e aparece em Orçamentos enquanto aguarda resposta.
- **Autorização**:
  - Envio por WhatsApp (pede o telefone se faltar) ou por link. O link reaproveita a página de aceite da OS, em `/orc/...`.
  - O cliente autoriza item por item.
  - Também dá para registrar o aceite presencial ou por telefone, com quem autorizou.
  - Mudar um item ou valor cria uma versão nova, e o link antigo deixa de valer.
  - Cada decisão guarda a versão, os itens, o valor, quem autorizou, o canal e a data.
- **Gerar OS** depois do aceite, ou "Registrar autorização e gerar OS" numa ação só:
  - Só as linhas autorizadas vão para a OS, com o valor da versão aceita, mais cliente, veículo, placa, km de entrada e as fotos da chegada.
  - O orçamento mostra "Abrir OS nº …" e a OS mostra de qual orçamento veio.
  - Dois cliques, duas pessoas ou uma nova tentativa devolvem a mesma OS.
  - Um item que ficou pendente e é autorizado depois entra como complemento na mesma OS.
- Rascunho, envio e recusa não iniciam execução nem cobrança.
### Técnico
- Migration 079: `ops_budgets` (número próprio, versão, decisão e vínculo único com a OS), `ops_budget_items`, `ops_budget_photos` e `ops_budget_events`, e `ops_orders.budget_id`.
- Rotas `/workshop/budgets` e página pública `/orc/:token`, que reaproveita a página e o `os-public.js`.
- Mapa do que existe e do que falta: `docs/AUTOMOTIVO_MAPA.md`. Testes: `tests/budgets.test.js`, com o roteiro de conferência.
## [0.85.0] · 05/12/2026 · Voltar, excluir arquivados e autopeças sem buracos
### Adicionado
- **Seta para voltar** no topo, ao lado do nome da página:
  - Aparece quando há uma página anterior no app e volta como o botão do navegador.
  - As abas internas não contam como página.
- **Excluir de vez** um item arquivado, ao lado de "Restaurar":
  - Onde: profissionais, salas e serviços da Agenda; clientes; produtos, fornecedores e categorias do Estoque; negociações e funis do CRM; contas, categorias e centros de custo do Financeiro; e o catálogo de serviços da OS.
  - Em Clientes e no Estoque também dá para excluir em massa.
  - Só sai o que não tem histórico ligado. Se tiver (venda, agendamento, lançamento, movimentação), a exclusão é recusada, o item continua arquivado e a mensagem diz onde ele é usado.
  - A configuração do próprio item sai junto: horários, vínculos com serviços, etapas do funil e saldo zerado.
  - Cada exclusão fica na auditoria com os dados do item.
- **Autopeças · entrega do pedido de balcão com o dinheiro**:
  - Ao entregar, a pessoa escolhe como foi pago: recebido na entrega (forma de pagamento e conta), a prazo (vencimento) ou sem cobrança (garantia ou uso interno).
  - O valor entra no Financeiro como venda de produtos. Antes, a entrega só baixava o estoque e a venda não aparecia no caixa.
  - O pedido entregue mostra o total e como foi pago.
- **Autopeças · nota fiscal do pedido de balcão**: "Emitir NFC-e" e "Emitir NF-e" abrem a nota já com as peças entregues.
### Corrigido
- Indicadores sem base no período ("sem base no período") não aparecem mais em letra de número grande, quebrando em três linhas, em 10 telas (autopeças, oficina, estética, personal, clínica, nutrição, odonto, médico, vet e barbearia).
- A barra de rolagem das abas da área ficou fina no computador.
### Técnico
- Migration 078: `ap_requests` ganhou `total_cents`, `payment` (now/later/none), `payment_method` e `fin_entry_id`.
- Rotas novas: `POST /trash/:entidade/:id/delete`, `POST /trash/:entidade/bulk-delete` e `GET /trash/check/:entidade/:id`. Elas usam a permissão de cada área e conferem os vínculos pelas chaves estrangeiras do banco. Também `GET /fiscal/sources?type=parts`.
- Testes novos: `tests/trash.test.js` e `tests/parts-delivery.test.js`. Antes não havia teste da entrega do balcão.
## [0.84.0] · 05/12/2026 · BOUT Fiscal: NF-e, NFC-e e NFS-e pela Focus NFe
### Adicionado
- **Notas fiscais** (módulo novo, em todos os planos). A emissão é feita pela **Focus NFe**, um emissor autorizado, com a conta da própria empresa. O certificado A1 e o CSC ficam no painel da Focus. No BOUT, a pessoa cola o token: ele é conferido na Focus antes de ser salvo, fica guardado criptografado e não volta para a tela.
- **NFC-e** direto da venda do PDV. A nota sai autorizada na hora. A forma de pagamento entra na nota, com Pix (17), cartão e dinheiro. O desconto é dividido entre os itens.
- **NF-e** de produtos, a partir da venda do PDV ou avulsa:
  - Cliente com CPF ou CNPJ e endereço completo.
  - CFOP de dentro ou de fora do estado.
  - CSOSN para o Simples Nacional, ou CST com alíquota de ICMS para o regime normal.
  - PIS e COFINS.
  - Depois de autorizada: **carta de correção** e **cancelamento** com justificativa.
- **NFS-e** da ordem de serviço concluída ou entregue (entram só os serviços, com o desconto proporcional) ou avulsa. Usa o item da LC 116, a alíquota do ISS, o código do município e o ISS retido.
- **Homologação** é o ambiente padrão. Trocar para produção pede o token de produção e uma confirmação.
- **Lista de notas no padrão**:
  - Filtros por situação, tipo, origem e ambiente.
  - Período e busca por número, CPF/CNPJ ou chave.
  - Em massa: "Atualizar situação".
  - Na lateral: as autorizadas com o total, as em processamento, as com erro e as canceladas.
  - Exportar CSV e imprimir.
- **Detalhe da nota**:
  - Itens com NCM e CFOP, chave de acesso e histórico.
  - XML, DANFE, DANFCe ou DANFSe, e XML do cancelamento, baixados da Focus com o token da empresa. O PDF da prefeitura abre direto.
  - Nota com erro mostra a mensagem da SEFAZ ou da prefeitura e tem "Emitir de novo".
- Uma venda ou OS não fica com duas notas válidas do mesmo tipo. Uma nota com erro ou cancelada libera emitir de novo.
- **Atalhos**: "Emitir NFC-e" no detalhe da venda do PDV e "Emitir NFS-e" no detalhe da OS.
- **Estoque**: o produto ganhou NCM, CEST, origem da mercadoria e um CFOP próprio. Sem NCM a nota não sai, e a tela avisa quais produtos faltam.
- **CEP** agora também devolve o código IBGE do município (ViaCEP), que preenche o emitente.
### Técnico
- Migration 077: `fiscal_settings`, `fiscal_notes` e `fiscal_events`, e as colunas `ncm`, `cest`, `fiscal_origin` e `cfop` em `stk_products`.
- Permissões `fiscal.view`, `fiscal.emit`, `fiscal.cancel` e `fiscal.settings`. Todas as rotas filtram por empresa e as alterações são auditadas.
- Rotina `fiscal-sync` a cada 10 minutos: confere na Focus as notas em processamento. Se a nota não chegou à Focus em 10 minutos, ela fica com erro.
- A nota é gravada com uma referência única antes do envio. Se a resposta se perder, nada é emitido em dobro.
- `FOCUS_URL_HOMOLOGACAO` e `FOCUS_URL_PRODUCAO` são opcionais e servem para os testes. Testes em `tests/fiscal.test.js`, com uma Focus falsa local.
## [0.83.0] · 04/12/2026 · Marketing: agenda individual, vídeo na publicação e publicação automática no Instagram
### Adicionado
- **Agenda individual** no Calendário do Marketing: escolha "Minha agenda", um responsável (ex.: o gestor de tráfego), "Todos" ou "Sem responsável". A visão Agenda lista por dia, com hora, ícone de vídeo, situação e "Publica sozinho" ou "Você publica". A escolha fica salva. Etapas e Mês usam o mesmo filtro.
- **Foto e vídeo na publicação** (migration 076): envio em partes de 4 MB que continua de onde parou se a internet cair. Vídeo MP4 ou MOV até 300 MB. Foto vira JPG. O servidor confere o arquivo.
- **Publicação automática no Instagram**: marque "Publicar sozinho no Instagram" e clique em Agendar. No minuto marcado, o BOUT publica Post, Carrossel (fotos), Reels ou Story pela API oficial da Meta, com o Instagram conectado no Atendimento, e guarda o link. Não publicou (sem permissão da Meta, sem Instagram conectado, mídia fora do padrão)? A publicação continua Agendada, mostra o motivo, avisa o responsável e os gestores e tem o botão "Tentar de novo". Nada é dado como publicado sem a resposta da Meta.
- "Desagendar" volta a publicação para Aprovado.
### Corrigido
- **Agendar** usa a data e a hora da tela: o que foi digitado é salvo antes de mudar a situação. Antes, a data digitada e não salva era ignorada.
- Botões do rodapé da publicação: quebram linha em vez de ficarem cortados (vale para todas as gavetas).

## [0.82.1] · 04/12/2026 · OS: autopeças monta o pedido com o próprio login; fluxo da oficina testado de ponta a ponta
### Adicionado
- **Permissão "Montar o pedido das OS"** (`operations.parts`, migration 075). O papel **Estoquista** (autopeças) passa a ver as OS e a incluir, alterar e retirar peças e serviços, além de marcar "Pedido montado". Não abre OS, não executa, não entrega e não cobra. Gestor, Financeiro, Proprietário e Administrador também têm. Na autopeças, "Pôr na ordem de serviço" aparece para quem monta o pedido.
- Teste do fluxo da oficina na ordem do dono, com 3 logins: chegada do carro, anotação pelo áudio, autopeças monta, mecânico executa, caixa recebe, vendas do mecânico.
### Corrigido
- Quem abre a OS fica como Responsável também quando a OS é aberta sem o formulário. Antes a venda podia ficar sem mecânico.
- Nova OS: as fotos de entrada vêm logo depois do cliente e do veículo, antes do pedido (na chegada o pedido fica vazio).
- OS aberta direto: sem "Autorizado pelo cliente" nos itens, no total e no pagamento.
- A aba Vendas só aparece para quem vende ou cuida do caixa.

## [0.82.0] · 04/12/2026 · OS: entrada direta do veículo e anotação do mecânico pelo áudio
### Adicionado
- **Entrada direta:** na nova OS, a opção "Já entra em execução, sem aprovação do cliente". O mecânico põe nome, telefone, placa, cor e fotos e salva. A OS vai direto para Em execução, mesmo sem peça. Em oficina a opção já vem marcada, e a última escolha fica lembrada no aparelho. Sem a opção, nada muda para quem usa aprovação do cliente.
- Numa OS aberta direto, o que entra no pedido já vale: incluir peça ou serviço não volta a OS para orçamento.
- **Anotação pelo áudio na OS já aberta:** o pedido falado acha a OS aberta pela placa, pelo cliente ou pelo número dito ("ordem de serviço número 12"). Aí oferece "Anotar na OS já aberta" em vez de abrir outra. A anotação entra no relato com data, hora e nome do mecânico. As peças e serviços achados no cadastro podem entrar no pedido; o resto fica só na anotação.
- **Para montar pedido:** a OS anotada ganha a marca "Montar pedido" (lista, filtro e aviso dentro da OS com a anotação). Quem cuida da autopeças ou do caixa inclui as peças e serviços e toca em "Pedido montado".
- Migration 074: `ops_orders.no_approval` e `ops_orders.note_pending_at`.

## [0.81.1] · 04/12/2026 · OS: pedido falado que entende, abas de serviços e peças, vendas por mecânico
### Alterado
- **Pedido falado mais esperto:** entende o pedido sem as palavras "peça" ou "serviço". "Troca de vela 120 reais, preciso da vela NGK pro Gol" vira o serviço Troca de vela a R$ 120 e a peça Vela NGK pro Gol. Entende verbos (trocar, colocar, fazer, instalar, preciso de), preços falados ("R$ 120", "150 reais", "cento e vinte reais", "4 pneus por 1.200 no total"), quantidades, placa, modelo e ano sem vírgulas, e que "o carro está falhando" é relato, não modelo.
- **A fala inteira vai para o relato da OS**, palavra por palavra, para quem cuida da autopeças conferir e fazer o pedido da peça. O título vem do problema ou do primeiro item.
- Preço dito vale no lugar do preço do cadastro e aparece marcado como "preço falado". Item fora do cadastro fica marcado para conferir.
- Busca do cadastro por palavras: "pastilha freio" acha "Pastilha de freio" (no pedido falado e na busca do pedido).
- Com a BOUT IA, ela também interpreta a fala, recebe a lista de serviços cadastrados e devolve o preço de cada item.
- **Pedido em duas abas na mesma OS:** Serviços e Peças e produtos, cada uma com a própria busca e a contagem de itens, na nova OS e dentro da OS.
- **Microfone no computador:** pede o microfone antes de ouvir e mostra o motivo exato quando falha (microfone bloqueado, sem microfone, navegador sem serviço de voz). No Windows, sugere Windows + H para ditar no campo.
### Adicionado
- **Vendas por mecânico** (aba nas Ordens de serviço): OS entregues no período por Responsável, com serviços, peças, total vendido e o que está em aberto. Quem cuida do caixa vê todos; cada mecânico, com o próprio login (papel Profissional), vê só "Minhas vendas". Quem abre a OS já fica como Responsável.

## [0.81.0] · 04/12/2026 · Ordem de serviço completa: pedido, veículo, fotos, caixa e pedido falado
### Adicionado
- **Serviços e preços:** cadastro dos trabalhos (ex.: Troca de óleo, Alinhamento) com preço, custo e tempo. Na OS, ao digitar o nome (com ou sem acento), o preço vem do cadastro.
- **Pedido na OS:** uma busca só para serviços e peças. As peças vêm do estoque, o mesmo da autopeças: nome, código, código equivalente, prateleira e saldo. Item fora do cadastro entra como avulso e o serviço pode ir para o catálogo.
- **Nova OS numa tela só:** cliente (ou cliente novo com telefone), veículo (placa, modelo, ano, cor, km), problema, pedido e fotos de entrada. Uma placa já cadastrada puxa o cliente e o veículo.
- **OS em abas:** Pedido, Cliente e veículo, Fotos, Pagamento, Checklist e Histórico.
- **Fotos de entrada:** tiradas pela câmera do celular, com data, hora e quem tirou, para provar como o veículo chegou.
- **Pagamento na OS:** recebimentos com forma de pagamento (Pix, dinheiro, cartões, etc.), sinal e parcelas. Com o BOUT Finance, cada recebimento entra recebido na conta escolhida (padrão: Caixa). Estorno com motivo, sem apagar.
- **Entrega:** recebe na hora o que falta, ou deixa a receber só o saldo.
- **Caixa das OS:** recebido no período por forma de pagamento e o que falta receber. É o financeiro de quem usa só a ordem de serviço.
- **Falar pedido:** o mecânico fala ("abra uma OS para o cliente tal, placa tal, problema tal, peça tal") e a OS chega montada para conferir. Com a BOUT IA configurada, ela organiza os campos (1 crédito). Sem IA, as palavras-chave fazem isso.
- **Autopeças:** botão "Pôr na ordem de serviço" na ficha da peça, só com o módulo de OS ligado.
### Técnico
- Migration 073: `ops_services`, `ops_payments`, `ops_items.service_id`, `ops_attachments.stage`, e `ai_usage` com o uso `os_voice`. Função SQL `bout_fold` para buscar sem acento.

## [0.80.0] · 04/12/2026 · Partes e modo foco em todas as áreas
### Adicionado
- **Modo foco em todas as áreas com abas do menu:** Atendimento, Barbearia, Clínica, Documentos, Estética, Marketing, Meu Dia, Ordens de serviço, PDV, Personal, Pessoas, Pet, Projetos, Restaurante, Vendas online e Página da empresa, além de Financeiro, Agenda, Estoque e CRM. O botão "Focar em …" aparece no topo da área, e a lateral mostra exatamente as abas que a pessoa vê.
- **Monte seu app:** todas essas áreas deixam ligar só as partes que você usa (Configurar e Integrações ficam sempre). Ao desligar a parte aberta, a área abre na primeira parte ligada.
- O nome das partes segue a profissão (ex.: no Pet, "Atendimentos" para petshop e "Hoje" para veterinário; partes de oficina, dentista, nutricionista e loja de roupas só aparecem para essas profissões).
### Técnico
- O modo foco e as partes passaram a ler as abas que cada página mostra; um teste confere que toda parte do catálogo existe na página da área.

## [0.79.0] · 04/12/2026 · Partes e modo foco também em Agenda, Estoque e CRM
### Adicionado
- **Monte seu app:** Agenda (Agenda, Lista de espera), Estoque (Produtos, Movimentações, Compras, Inventário, Relatórios, Fornecedores e categorias) e CRM (Funil, Lista, Follow-ups, Relatórios) também deixam ligar só as partes que você usa. "Configurar" fica sempre para quem pode configurar.
- Partes que só existem numa profissão aparecem só para ela (ex.: Hoje, Balcão e Aplicações no Estoque de autopeças; Grade de produtos no de vestuário).
- **Modo foco** em Agenda, Estoque e CRM: botão "Focar em …" no topo da página; as abas vão para a lateral, com "Voltar ao menu". A lateral mostra exatamente as abas que a pessoa vê na página.

## [0.78.0] · 04/12/2026 · Monte seu app e modo foco no Financeiro
### Adicionado
- **Monte seu app** (no lugar de Módulos e Profissões): página simples com uma linha por recurso e um botão de ligar. Primeiro vem o pacote da sua profissão; depois o resto, por assunto, e "De outras profissões" para pegar o que servir. O que está fora do plano e o que ainda está em desenvolvimento fica recolhido no fim. Os nomes são os do menu (Agenda, Financeiro), não os nomes técnicos.
- **Ligar só partes de um módulo:** no Financeiro dá para usar, por exemplo, só Contas a pagar. As partes desligadas somem das abas e dos botões do topo; nada é apagado. Pelo menos uma parte fica ligada. Cada troca fica no Registro de alterações.
- Ligar algo que precisa de outro recurso liga os dois juntos e avisa. Desligar continua mostrando o que está em aberto antes.
- **Modo foco no Financeiro:** o botão "Focar no Financeiro" faz o menu deslizar para o lado e as partes do Financeiro (Resumo, Caixas e bancos, Contas a pagar, Contas a receber, Fluxo de caixa, DRE, Contas e categorias) entram na lateral, com "Voltar ao menu" no topo. Ao sair do Financeiro o menu volta sozinho; ao voltar, o foco continua até você sair dele.
### Alterado
- Profissões virou parte do Monte seu app (o link antigo abre a página nova). Planos ficam no botão "Planos" da mesma página.

## [0.77.0] · 04/12/2026 · Pesquisa que acha tudo e app pré-montado pela profissão
### Adicionado
- **Pesquisa que acha tudo:** além de clientes e tarefas, a busca do topo agora acha produtos (pelo nome, código ou código de barras), fornecedores, contas a pagar e a receber, negociações do CRM, ordens de serviço, projetos, documentos e pessoas da equipe. Cada pessoa só vê o que a função dela permite, e só da própria empresa.
- A busca também acha as telas pelo jeito que as pessoas falam: "plano" leva a Plano e pagamentos, "senha" a Senha e segurança, "whatsapp" a Atendimento e Integrações, "contas a pagar" e "DRE" às abas do Financeiro. Funciona sem acento e no plural.
- Todos os ajustes de Configurações aparecem na busca (Organizar menu, Integrações, Plano e pagamentos e os demais).
- **App pré-montado pela profissão:** quem escolhe Barbearia, Psicólogo, Dentista etc. já recebe o menu na ordem da profissão (ex.: Barbearia: Início, Barbearia, Agenda, Financeiro, Estoque, Clientes). A ordem que a pessoa escolher em Organizar menu continua valendo por cima, e há o botão "Voltar ao menu da profissão".
- No onboarding, a tela de módulos virou "Seu app de (profissão) já vem montado", com o pacote da profissão marcado e listado primeiro, separado do que veio pelas respostas.

## [0.76.1] · 04/12/2026 · Celular com um toque só e Organizar menu no fim da lateral
### Corrigido
- **Celular:** tocar uma vez já abre (ex.: Financeiro no menu). Antes o iPhone gastava o 1º toque mostrando a estrela de favorito, que só aparecia "ao passar o mouse". Agora a estrela só aparece no hover em quem tem mouse; no toque, só a estrela já marcada fica visível. Os cartões do Universo também deixaram de exigir dois toques.
- Sem o "flash" cinza ao tocar em botões no celular.
### Alterado
- **Organizar menu** voltou e fica no finalzinho da lateral (abre Configurações › Menu: ordem e favoritos).
### Conferido
- Revisão de 41 telas no tamanho de celular: nenhuma rolagem para o lado, nada fora da tela e nenhum erro de JavaScript.

## [0.76.0] · 04/12/2026 · Menu lateral só com o Menu e botão "Mais" no topo
### Alterado
- **Menu lateral** mostra só o Menu (os módulos do dia a dia) e os favoritos.
- **Botão de três risquinhos** no topo, no lugar do "+", entre as notificações e o perfil. Ele abre: Ações rápidas, a aula em vídeo da área (a câmera), Módulos, Universo BOUT, BOUT Academy, Profissionais (consultoria), Meus clientes (parceiro), Lives BOUT, Marca própria e Painel BOUT, conforme o plano e a permissão de cada pessoa.
- A câmera, o Academy e as mãos dadas (Profissionais) saíram do topo e estão dentro desse botão. O ponto vermelho de live aparece no botão quando há live no ar.
- No celular, a barra de baixo continua com Ações.

## [0.75.4] · 04/12/2026 · Configurações e Central de ajuda no perfil
### Alterado
- **Configurações** e **Central de ajuda** saíram do menu lateral e ficam no menu do perfil (avatar no topo, no computador e no celular), junto de Senha e segurança, Aparência e identidade e Sair.

## [0.75.3] · 04/12/2026 · Equipe no onboarding
### Corrigido
- **Onboarding › Você trabalha**: tocar em "Só eu" ou "Com equipe" redesenhava a página, que voltava ao topo, e o número de colaboradores escolhido se perdia. Agora a troca acontece no lugar, o campo aparece ou some sem pular a tela e o número escolhido volta ao voltar para "Com equipe".
- Opções com "pessoas" ("2 a 5 pessoas") e o rótulo "Número de colaboradores (com você)".
- Botão de opção marcado fica bem visível (borda e fundo na cor da marca), em todas as telas que usam essas opções.

## [0.75.2] · 04/12/2026 · Escolha de profissão no onboarding
### Corrigido
- **Onboarding**: tocar numa profissão não marcava o botão nem mostrava "Perfil escolhido" (erro desde a 0.66.0). Agora marca até 2 profissões, como previsto.
- Teste novo que barra esse tipo de erro em todas as telas.

## [0.75.1] · 04/12/2026 · Alinhamento e espaçamento dos cards
### Corrigido
- **Profissões**: cada módulo numa linha com colunas fixas (ícone, nome e descrição, situação, botão). Selos e botões ficam alinhados em todas as linhas e cards, a descrição ocupa uma linha (texto completo ao passar o mouse) e cards da mesma fileira têm a mesma altura, sem buracos.
- **Financeiro › Resumo**: "A pagar" e "A receber" vazios mostram o aviso centralizado, como no Início, em vez de texto no topo e espaço em branco.
- **Financeiro › Contas e categorias**: receita e centros de custo empilhados de um lado e despesa do outro; a lista curta não estica mais até a altura da longa. Selos Fixa e Variável com a mesma largura.
- **Módulos**: "Usado por" mostra até 4 etiquetas e "+N" com o resto ao passar o mouse, para os cards não ficarem enormes.
- Painéis (Financeiro, Agenda, CRM, Estoque, PDV, Vendas online, Marca): card largo sem dados centraliza o aviso de vazio.
- Varredura de 40 páginas e suas abas, no notebook e no celular, sem outros cards desalinhados.

## [0.75.0] · 04/12/2026 · Relatórios dentro de cada área
### Alterado
- **Relatórios saíram do menu e foram para dentro de cada área**: botão **Relatórios** no topo do Financeiro, Agenda, PDV, OS, Tarefas, Meu Dia, CRM e Marketing. Abre só os relatórios daquela área, com PDF e Excel.
  - No Financeiro, os relatórios mudam conforme a aba: Contas a pagar, Contas a receber, Caixas e bancos, Fluxo de caixa, DRE e Contas e categorias.
- **Relatórios em todos os planos** (Start incluso), sempre ativos. Cada pessoa vê os relatórios das áreas e permissões que já tem; não existe mais permissão separada para abrir relatórios.
### Adicionado
- **Relatório do dia**: o painel abre em "Hoje", com Ontem, Esta semana, Este mês e os demais períodos; comparação com o período anterior continua.
- Novos relatórios: **Movimento diário (caixas e bancos)**, **Contas a pagar**, **Contas a receber** (com situação paga, em aberto ou atrasada), **Agenda por dia** e **Vendas por dia (PDV)**.
### Banco
- Migration `071_reports_everywhere`: relatórios no núcleo e em todos os planos; benefício do Start atualizado.

## [0.74.1] · 04/12/2026 · Fechar busca e ações rápidas
### Corrigido
- Botão **X** para fechar a busca (lupa) e o painel de ações rápidas, inclusive no celular.
- Páginas do Universo BOUT (Academy, Live, Consulting, Legal, Accounting) voltaram a abrir.

## [0.74.0] · 04/12/2026 · Universo BOUT
### Adicionado
- **Universo BOUT** no menu lateral: uma central com BOUT Consulting, BOUT Academy, BOUT Live, BOUT Legal e BOUT Accounting, três cards por linha no notebook e um por linha no celular. Cada card mostra o que importa agora (próxima reunião, curso para continuar, próxima live, solicitações em aberto, contador) e abre a página do serviço.
  - Card fora do plano mostra o plano que libera; módulo desligado leva a Módulos; sem permissão, explica que o acesso depende do responsável.
- **Meus serviços e solicitações**: serviços contratados, consultorias, solicitações, orçamentos, documentos e valores combinados, lidos das próprias áreas, sem duplicar nada. A BOUT não cobra por esses serviços: os honorários são combinados direto com o profissional.
- **Benefícios da minha assinatura**: o que o plano inclui em cada serviço (consultorias do período, cursos, lives liberadas) e o uso do plano.
- **Indicador de live**: ponto vermelho pulsante ao lado do Universo BOUT no menu e no card BOUT Live, só quando uma live está de fato no ar e liberada para o plano.
- **Inscrição nas lives**: a live inscrita entra na Agenda de quem se inscreveu e sai ao cancelar.
- **Compromissos BOUT na Agenda**: reuniões de consultoria, reuniões com advogado e contador parceiros e lives inscritas aparecem acima do calendário, com o botão Entrar quando há link.
- **Configurações › Menu**: ordem do menu e favoritos (antes "Organizar menu" no rodapé).
### Alterado
- BOUT Consulting, BOUT Legal e BOUT Accounting voltam a abrir para a empresa, pelo Universo BOUT, com as telas que já existiam (diagnóstico, metas, planos de ação, entregas, solicitações, propostas e documentos com sigilo). BOUT Legal e BOUT Accounting ganharam o atalho para agendar com o profissional.
- O botão BOUT TV e o botão de Profissionais saíram do topo: o conteúdo deles está no Universo BOUT.
- Rodapé do menu: Módulos, Universo BOUT, Configurações e Central de ajuda. Profissões abre por Módulos e Conheça a BOUT pela Central de ajuda. Os módulos ativos continuam no menu.

## [0.73.0] · 04/12/2026 · Agendas, financeiro da equipe e comissões
### Adicionado
- **Meu trabalho** (para quem atende): Hoje, Minha agenda (dia e semana, horários de atendimento, bloqueios) e Meus ganhos (extrato do mês com prevista, aguardando aprovação, aprovada a pagar e paga, previsão dos próximos agendamentos, fechamentos e CSV). Cada pessoa vê só a própria agenda e os próprios ganhos.
- **Equipe** (só a conta proprietária): agenda de todos lado a lado no notebook e por pessoa no celular, com filtros por profissional, unidade e serviço; passar compromissos futuros para outra pessoa; bloqueios e férias.
- **Financeiro da equipe**: serviços, comissão do mês, previsão, aprovação em lote, anulação com motivo, ajuste ou bônus com motivo e extrato da equipe em CSV.
- **Regras de comissão**: percentual ou valor fixo, por profissional e por serviço, base cheia ou menos descontos, apurada ao concluir ou ao receber. Cada mudança é uma versão nova; regra retroativa pede motivo.
- **Atendimentos**: agendamento concluído vira atendimento sozinho; lançamento manual com vários serviços; divisão entre profissionais que precisa somar 100%; recebimentos parciais proporcionais; a mesma baixa repetida não duplica; estorno depois de pago vira ajuste.
- **Fechamentos**: por profissional (todos de uma vez no Growth). Com o Financeiro ativo vira um título a pagar em Comissões; sem ele, pagamento com data e referência. O profissional é avisado.
- **Contestações**: o profissional contesta um lançamento e só a proprietária vê e responde.
- **Ajustes**: a proprietária decide se a equipe pode criar e remarcar os próprios compromissos e bloquear os próprios horários; fila de profissionais sem conta ligada.
- Planos: Start e Essential com regras simples e fechamento por pessoa; Growth com regra por serviço, divisão e fechamento em lote; Enterprise com comparação de ocupação. Nenhum limite ou preço mudou.
- Academy: categorias **Empreendedorismo** e **Estratégia**.
### Alterado
- O botão **Aula em vídeo** fica no topo, ao lado do Academy.

## [0.72.0] · 04/12/2026 · Planos: todas as profissões em todos os planos, com limites
### Alterado
- **Todas as profissões em todos os planos**, inclusive o Start: Financeiro, Agenda, Documentos, Saúde, Barbearia, Estética, Personal, Pet, Restaurante, Comércio, Estoque, PDV, Operações, Pessoas e Marketing.
- **Módulos mais fortes nos planos de cima**: Relatórios a partir do Essential; BOUT IA, Automações, Site e Lives a partir do Growth; Jurídico, Contábil e Marca própria no Enterprise.
  - Quem estava no Start e tinha BOUT IA ou Automações ligados deixa de ver esses módulos. A escolha fica guardada e volta sozinha ao subir de plano. A IA do atendimento no WhatsApp e no Instagram continua no Start.
- Benefícios dos planos reescritos com os limites.
- Equipe BOUT: **Academy** e **Profissionais** saíram do rodapé do menu e viraram botões no topo, à direita da busca.
### Adicionado
- **Limites por plano** (Start / Essential / Growth / Enterprise): pessoas na equipe 2 / 5 / 15 / sem limite; profissionais na agenda 1 / 3 / 10 / sem limite; unidades 1 / 1 / 3 / sem limite; clientes 300 / 2.000 / sem limite / sem limite.
  - Barram só o que é novo: convidar, aceitar convite, reativar colaborador, cadastrar ou restaurar unidade, profissional e cliente. Nada é apagado nem arquivado.
  - Convite pendente ocupa vaga; a equipe BOUT não conta. Atendimento, agenda online e vendas nunca travam por limite de clientes.
- **Uso do plano** em Configurações › Plano e pagamentos e na aba Planos de Módulos, com os limites de cada plano.
- Migration 068: módulos e benefícios dos planos.
## [0.71.0] · 04/12/2026 · Profissões: o app personalizado de cada empresa
### Adicionado
- **Profissões** (nova aba no menu): mostra o que vem na profissão da empresa e o que vem em cada uma das outras, com busca.
  - Quem gerencia os módulos (dono, administrador ou a equipe BOUT dentro da empresa) pode **tirar** o que não usa e **pegar** módulos de outras profissões. Vale só para aquela empresa.
  - Usa o mesmo liga/desliga de Módulos: nada é apagado, desligar só esconde do menu, avisa o que está em aberto e as dependências, e fica na auditoria.
- A tela de Módulos aponta para Profissões.
## [0.70.0] · 04/12/2026 · Módulos só com o que serve a todas as profissões
### Alterado
- **Módulos**: a tela mostra só os módulos que servem a qualquer profissão, como Agenda, Documentos, Projetos, Operações, Automações e Relatórios.
  - Os módulos de cada profissão saíram dali: Saúde, Barbearia, Estética, Personal, Pet e Restaurante. Eles vêm com o perfil escolhido no onboarding ou em Configurações › Empresa.
  - Nada foi desligado: quem já usa continua com eles no menu.
## [0.69.0] · 04/12/2026 · Apresentação da BOUT
### Adicionado
- **Apresentação da BOUT** em `/apresentacao`, página pública, sem login. Tem:
  - a história;
  - a expansão: perfis lançados contados direto do catálogo, meta de 90 perfis para maio de 2027, barra de progresso e quantos faltam;
  - os segmentos atendidos, com os perfis de cada um.
- **Editar segmentos**: criar, renomear e juntar segmentos e mover perfis entre eles. É só visual: não muda módulos, permissões nem o número de perfis.
  - Logado: "Salvar para mim" guarda a sua organização, separada da de cada outra pessoa.
  - Com perfis escondidos, a lista aparece como "Minha seleção". O progresso continua contando o catálogo lançado.
  - Equipe BOUT: "Salvar como oficial" muda o que todos veem. Fica registrado na auditoria.
  - Sem login: "Salvar neste navegador". Em qualquer caso: "Baixar cópia atualizada", um arquivo .html que abre sozinho com a organização escolhida.
- **Conheça a BOUT**: nova aba no menu do app, para todos, com a mesma apresentação. Mostra os segmentos da pessoa ou os oficiais e tem os botões "Editar segmentos" e "Copiar link da apresentação".
- A versão de impressão não mostra os controles de edição.
### Técnico
- Migration `067_presentation`: tabelas `presentation_layout` (oficial) e `presentation_user_layouts` (usuário + empresa). Rotas:
  - `GET /apresentacao`;
  - `PUT /apresentacao/minha`;
  - `PUT /apresentacao/oficial` (só equipe BOUT);
  - `GET /api/public/apresentacao`.
- Símbolo original em `public/img/bout-simbolo.webp`. Testes: 307.
## [0.68.0] · 04/12/2026 · Funcionário IA com um nome por canal
### Adicionado
- **Funcionário IA**: campo "Nome no Instagram". Ex.: Bianca atende no WhatsApp e Julia no Direct. Vazio: usa o mesmo nome do WhatsApp.
### Técnico
- Migration `066_agent_instagram_name`; `instagram_name` em /agent/settings (2 a 40 letras), registrado na auditoria. Testes: 303.
## [0.67.2] · 04/12/2026 · Correção no menu
### Corrigido
- "Organizar menu" aparecia marcado como item ativo nas telas comuns.
## [0.67.1] · 04/12/2026 · Ordem do menu e correção
### Alterado
- **Menu**: Configurações e Painel BOUT ficam logo acima de "Organizar menu".
### Corrigido
- A 0.67.0 deixava as telas sem carregar (erro ao marcar o item ativo do menu).
## [0.67.0] · 04/12/2026 · Menu "Profissionais" da equipe BOUT
### Alterado
- **Menu da equipe BOUT**: Consultoria BOUT, BOUT Legal · Profissionais e BOUT Accounting · Contadores viraram um item só, **Profissionais**, com as abas Consultoria, Advocacia e Contábeis.
  - Os endereços antigos (#/consultoria-bout, #/juridico-pro, #/contabil-pro) continuam funcionando e abrem na aba certa.
  - Na busca rápida aparecem como "Profissionais › Advocacia" e assim por diante.
## [0.66.0] · 04/12/2026 · Até 2 profissões no onboarding
### Adicionado
- **Onboarding**: dá para escolher até 2 profissões, por exemplo Autopeças e Oficina mecânica.
  - Tocar de novo tira a escolha; tocar numa terceira troca a segunda; "Outro segmento" fica sozinho.
  - Os módulos recomendados e o que a empresa faz somam as duas profissões; o tema e o painel inicial são os da primeira.
  - A segunda profissão acrescenta as categorias de receita e os nomes de menu que a primeira não definiu, sem trocar o perfil principal.
### Técnico
- `segment2` opcional em /onboarding/recommend e /onboarding/complete, guardado nas respostas do onboarding e no histórico de perfis. Testes: 302.
## [0.65.0] · 04/12/2026 · Métricas do Instagram no Marketing
### Adicionado
- **BOUT Marketing › Instagram**: nova aba com os números reais da conta conectada no Atendimento.
  - Seguidores, seguindo, publicações e engajamento médio (curtidas e comentários por post ÷ seguidores, nos últimos 12 posts).
  - Últimos 30 dias: alcance, contas com engajamento, interações, visitas ao perfil e cliques no link. Precisa da permissão de estatísticas da Meta; sem ela, aparece o motivo e o que fazer.
  - Últimas publicações com tipo, data, curtidas, comentários e link para o post.
  - Botão Atualizar; os números ficam guardados 10 minutos para não gastar o limite da Meta.
- **Integrações** mostram o Instagram como conectado quando a conta está ligada no Atendimento.
### Técnico
- Rota `GET /marketing/instagram` (permissão marketing.view). Curtidas ocultas ficam vazias, não zero; links que não são do Instagram são descartados. Testes: 301.
## [0.64.1] · 04/12/2026 · Diagnóstico do Direct do Instagram
### Técnico
- O webhook do Instagram registra no painel do servidor o que a Meta entregou (conta, quantidade de eventos, assinatura inválida), sem o conteúdo das mensagens.
## [0.64.0] · 04/12/2026 · Atendimento sempre ativo
### Alterado
- **BOUT Inbox (Atendimento)** agora vem sempre ativo em todas as empresas e em todos os planos, desde o Start (como as Automações). Não aparece mais a opção de desligar; empresas que já existem passam a ter o Atendimento ligado.
- Descrição do módulo cita o Direct do Instagram.
### Corrigido
- Instagram: a chave secreta e o ID do app da Meta são lidos sem espaços ou quebras de linha coladas por engano no painel do servidor.
### Técnico
- Migration 065 coloca o Inbox em todos os planos já existentes. Testes ajustados (300); o onboarding e a configuração recomendada não desligam mais o Atendimento.
## [0.63.0] · 04/12/2026 · Listas no padrão: OS, PDV e pedidos on-line
### Adicionado
- **Ordens de serviço**: a lista ganhou o novo padrão.
  - Filtro de situação e "só as minhas".
  - Em massa, dá para **definir o responsável** ou **o prazo** de várias OS em aberto; a mudança fica no histórico de cada OS.
  - Barra lateral com quantidade, valor e atrasadas; exportar CSV e imprimir.
- **PDV · Vendas**: a lista ganhou o novo padrão.
  - Período de/até (antes era só um dia).
  - Filtros por situação e forma de pagamento, e busca por nº, cliente ou vendedor.
  - Barra lateral com total concluído, ticket médio e canceladas; exportar CSV e imprimir.
- **Vendas on-line · Pedidos**: a lista ganhou o novo padrão.
  - Filtros por situação e canal.
  - Em massa: **marcar como pago, enviado ou entregue**. Só passam os pedidos em que a mudança é permitida, e a baixa de estoque pendente é avisada. Cancelar e devolver continuam um a um, com motivo.
  - Barra lateral com o vendido, o lucro e os pedidos sem baixa; importar planilha, exportar CSV e imprimir.
- A barra lateral direita agora começa fechada em telas com menos de 1680 px, para sobrar espaço para a tabela. A escolha de cada pessoa continua guardada.
### Técnico
- Rotas novas: `POST /operations/orders/bulk` (assign, due) e `POST /commerce/orders/bulk` (paid, shipped, delivered), com as mesmas permissões e validações das ações uma a uma, isolamento por empresa e auditoria.
- Testes acrescentados em `tests/bulk.test.js`. Sem migration.
## [0.62.0] · 04/12/2026 · Onboarding guiado
### Adicionado
- **Achar a profissão ficou mais fácil**: a pessoa digita a profissão como fala no dia a dia ("dentista", "loja de roupa", "vendo no Mercado Livre", "manicure") e a lista se filtra.
  - A busca ignora palavras como "de", "no" e "sou" e aceita variações (loja/lojista, roupa/roupas).
  - Também dá para filtrar por área: Saúde, Beleza, Esporte, Comércio, Internet, Alimentação, Automotivo, Pets, Escritório, Marketing e Serviços técnicos.
- **"Não sei qual escolher"**: perguntas curtas (o que mais faz, que tipo de atendimento, onde vende…) levam a um ou poucos perfis para escolher.
- **Nova etapa "Conte um pouco do seu trabalho"**, que monta o perfil da empresa com estas perguntas:
  - especialidade;
  - como os clientes chegam;
  - como cobra;
  - onde atende;
  - o que mais atrapalha hoje.
- **O que muda com as respostas**:
  - Os interruptores de "Como a empresa funciona" já vêm marcados pela profissão e pelas respostas.
  - Os objetivos já vêm marcados pelo que mais atrapalha.
  - A recomendação de módulos usa o perfil: WhatsApp → Atendimento; redes ou Google → Marketing; marketplaces → Vendas on-line; venda no balcão → PDV; contrato mensal → Documentos; orçamento → Ordens de serviço (fora da saúde).
  - A tela de módulos mostra o resumo **Perfil montado**.
- O perfil respondido fica guardado por empresa, para a consultoria e a IA usarem: `GET /onboarding/answers`, só para quem configura a empresa.
### Técnico
- Migration `064_onboarding_profile`: tabela `onboarding_answers`, uma linha por empresa.
- O catálogo ganhou `AREAS`, `SEGMENT_HINTS` (área, palavras-chave e o que cada profissão costuma fazer) e `PROFILE_Q`.
- O servidor só guarda valores conhecidos. Teste em `tests/onboarding-guided.test.js`.
## [0.61.0] · 04/12/2026 · Listas no padrão com filtro e barra lateral
### Adicionado
- **Novo padrão das listas** (componente `public/js/listview.js`), já aplicado no Financeiro (Caixas e bancos, Contas a pagar, Contas a receber), em Clientes e no Estoque (Produtos, Movimentações, Compras). Os painéis não mudaram.
  - **Filtro recolhível à esquerda**, com busca e período no topo.
  - Cada filtro aplicado vira um chip que pode ser removido, e há um botão **Limpar filtros**.
  - **Seleção em massa** por caixa de seleção, com a barra "N selecionados" e a soma em reais.
  - **Barra lateral recolhível à direita**, com três partes:
    - **Ações nos selecionados**, mostrando quantos itens cada ação atinge.
    - **Informações**: quantidade, totais e saldos do filtro.
    - **Ferramentas de apoio**: exportar CSV, importar e imprimir a lista.
  - O sistema lembra se o filtro e a barra lateral ficam abertos ou fechados.
  - No celular, os dois abrem por cima da lista e fecham com Esc ou tocando fora.
- **Financeiro em massa**:
  - Pagar ou receber várias contas na mesma data e conta.
  - Marcar como conferido com o extrato, ou desfazer a conferência.
  - Trocar a categoria.
  - Cancelar contas em aberto.
  - Novos filtros por conta e por centro de custo.
- **Clientes em massa**:
  - Trocar o responsável, arquivar e restaurar.
  - Novos filtros por tipo (PF/PJ), responsável, cidade e unidade.
- **Estoque em massa**:
  - Reajustar o preço de venda em %. O custo não muda.
  - Trocar a categoria ou o fornecedor.
  - Arquivar e restaurar.
  - Novos filtros por fornecedor e por situação (ativos ou arquivados); as movimentações ganharam filtro de período.
### Técnico
- `server/bulk.js` valida a seleção (até 500 itens).
  - Cada item é conferido pela empresa: item de outra empresa volta como "não encontrado".
  - A resposta traz `{ done, skipped: [{ id, reason }] }`.
  - Cada alteração fica na auditoria com `bulk`.
- Rotas novas: `POST /finance/entries/bulk`, `POST /customers/bulk` e `POST /stock/products/bulk`, com as mesmas permissões das ações uma a uma.
- Teste em `tests/bulk.test.js`. Sem migration.
## [0.60.0] · 04/12/2026 · Perfil Lojista de vestuário
### Adicionado
- **Perfil Lojista de vestuário** (segmento "Loja de roupas", dentro do PDV): o PDV ganha as abas **Hoje**, **Grade de produtos** e **Trocas**; o Estoque mostra a Grade para o estoquista.
  - O Painel Hoje mostra as vendas do turno, as variantes em ruptura (inclusive quando o modelo ainda tem saldo em outra cor ou tamanho), as trocas do dia e os recebimentos com divergência.
  - O indicador **unidades vendidas por cor e tamanho** abre com período, unidade e as vendas e trocas de origem. Sem movimento no período, mostra "sem base no período".
- **Modelo cadastrado uma vez**: cores × tamanhos viram variantes. Cada variante tem SKU (REF-COR-TAM), código de barras e preço próprios e é vendida no PDV pelo leitor. A foto do modelo é opcional.
- **Recebimento em grade**: esperado × contado por variante. A variante que bate entra no estoque; a divergente fica pendente e o gestor autoriza só aquela variante, sem mexer nas demais. Repetir o envio não lança duas vezes.
- **Troca pelo SKU correto**: uma variante volta e a outra sai, com o motivo registrado e ligação opcional à venda.
  - Diferença em dinheiro: entra como suprimento ou sai como sangria do caixa.
  - Diferença em Pix ou cartão: vira lançamento no financeiro.
  - Repetir a troca não troca duas vezes.
- **Papéis**: o vendedor vende e troca, sem ver custo; o estoquista cadastra e recebe; o gestor autoriza a divergência.
### Técnico
- Migration `063_apparel`:
  - Tabelas novas: `vt_models`, `vt_receipts`, `vt_receipt_lines`, `vt_exchanges`.
  - `stk_products` ganha `model_id`, `color` e `size`.
- Rotas em `server/apparel.js` (`/apparel/*`); tela em `public/js/pages/vestuario.js`, aberta pelo PDV e pelo Estoque. Teste em `tests/apparel.test.js`.
## [0.59.0] · 04/12/2026 · Perfil Comerciante de autopeças
### Adicionado
- **Perfil Comerciante de autopeças** (BOUT Stock, versão 2): o Estoque ganha as abas **Hoje**, **Balcão** e **Aplicações**.
  - O Painel Hoje mostra a busca por veículo, as reservas abertas, a reposição (abaixo do mínimo e peças pedidas em falta), as divergências com os canais e os ajustes aguardando o gestor.
  - O indicador **linhas atendidas de imediato ÷ solicitadas** abre com período, unidade e as linhas de origem. Sem pedidos no período, mostra "sem base no período".
- **Três verificações separadas no balcão**:
  - **Código equivalente**: SKU, código de barras ou referência cruzada original, paralela ou do fabricante, buscada sem pontuação.
  - **Aplicação confirmada**: marca, modelo, anos, motor, posição, quantidade por veículo e fonte, com comprovante opcional. Filtrando por motor, só aparece a peça confirmada para aquele motor; as não confirmadas ficam à parte.
  - **Saldo disponível**.
- **Reserva por linha**: exige confirmar que a peça foi localizada na prateleira. Sem saldo, a linha fica "em falta", com o motivo, e nada é reservado. Repetir o envio não reserva duas vezes. A entrega baixa o estoque como venda de balcão.
- **Conciliação com os canais**: o saldo anunciado em cada canal é informado à mão e marcado como manual, porque a integração não está configurada. A divergência mostra o SKU, o canal, a diferença e como corrigir.
- **Ajuste de saldo identificado**: o estoquista registra a contagem e o gestor aprova; a aprovação vira movimentação de ajuste.
- **Permissões novas no Estoque**: `stock.counter` (balcão, dado à Recepção, ao Comercial, ao Estoquista e ao Gestor) e `stock.approve` (aprovar ajuste, dado ao Gestor). O balconista consulta e reserva sem abrir o estoque completo e sem ver o custo.
### Técnico
- Migration `062_autoparts`:
  - `stk_products` ganha `manufacturer` e `location`.
  - Tabelas novas: `ap_cross_refs`, `ap_applications`, `ap_files`, `ap_requests`, `ap_request_lines`, `ap_channel_stock`, `ap_adjustments`.
- Rotas em `server/autoparts.js` (`/parts/*`); tela em `public/js/pages/autopecas.js`, aberta pelo Estoque. Teste em `tests/autoparts.test.js`.
## [0.58.0] · 04/12/2026 · Perfil Mecânico automotivo
### Adicionado
- **Perfil Mecânico automotivo** (BOUT Operations, versão 2): a tela inicial é o **Painel Hoje**, com veículos no pátio, orçamentos aguardando o cliente, prontos para entrega e o indicador **valor aprovado ÷ valor orçado** do mês. Ao tocar no indicador, aparecem o período, a unidade e as OS que formam o número. Sem orçamento decidido no período, mostra "sem base no período".
- **Entrada de veículo**: placa (padrão antigo ou Mercosul), modelo, ano, quilometragem, cliente (já cadastrado ou novo) e queixa abrem a OS. Quilometragem menor que a última registrada pede confirmação. Lista de veículos com busca.
- **Vistoria**: cada item (o que foi vistoriado, constatação, gravidade ok/atenção/urgente e fotos) é confirmado um a um e fica gravado no servidor. O texto em digitação fica salvo no aparelho até confirmar. A foto que não chegou aparece como "pendente de envio", com botão para enviar de novo.
- **Aprovação item a item**: o cliente desmarca no link o que não quer fazer agora, e o total autorizado é atualizado na hora. A equipe também registra aprovação parcial. Só os itens autorizados são executados, baixam estoque e são cobrados na entrega.
- **Execução por item**: o mecânico marca cada item autorizado como executado, com horas e técnico. A OS passa para "em execução" sozinha.
- Papel Financeiro (caixa) passa a ver as OS e entregar/cobrar.
### Técnico
- Migration `061_workshop`: `ops_vehicles`, `ops_inspection_lines`, `ops_inspection_photos`; `ops_orders` + `vehicle_id`, `km`; `ops_items` + `approval`, `decided_at`, `executed_at`, `executed_by`, `technician_id`, `hours_m`. Rotas em `server/workshop.js` (`/workshop/*`). Teste em `tests/workshop.test.js`.
## [0.57.0] · 04/12/2026 · Aula em vídeo em cada área
### Adicionado
- **Botão "Aula em vídeo" no topo de cada área** do sistema (Clínica, Barbearia, Pet, Financeiro, Agenda…). A equipe BOUT vê o botão em todas as áreas e envia (ou troca, ou retira) o vídeo ali mesmo, com título e duração; o envio é em partes, com barra de progresso, e continua se a internet cair. Quem abre a área vê o botão destacado e assiste na hora, no computador ou no celular, mesmo sem a BOUT Academy contratada.
### Técnico
- Migration `060_area_videos`: `aca_area_videos` (área = rota do app → vídeo da BOUT). Rotas `GET /academy/area-videos` e `PUT /admin/academy/area-videos/:area`; `/bootstrap` traz `areaVideos`. Envio de vídeo compartilhado em `public/js/video-upload.js` (aulas da Academy e áreas). Teste em `tests/academy-videos.test.js`.
## [0.56.0] · 04/12/2026 · BOUT Academy: vídeos enviados e guias por profissão
### Alterado
- A aba **Cursos** passou a se chamar **BOUT Academy** (menu, botão do topo, painel BOUT, widget do Início e avisos). Dentro dela, a aba de cursos virou **Catálogo**.
### Adicionado
- **Enviar vídeo direto na aula** (empresa em BOUT Academy › Cursos da empresa; equipe BOUT no Painel BOUT › BOUT Academy (catálogo)): MP4, WebM ou MOV do computador ou do celular, enviado em partes com barra de progresso; se a internet cair, continua de onde parou. Limite por vídeo (padrão 500 MB, variável `ACADEMY_VIDEO_MAX_MB`) e checagem do espaço livre no servidor antes de começar. O link do YouTube/Vimeo continua aceito.
- **Assistir o vídeo enviado** no próprio BOUT, com avançar e voltar; só quem tem acesso ao curso assiste (outra empresa não abre).
- **Cursos "como usar o BOUT" para cada profissão** (categoria "Como usar o BOUT"): Primeiros passos no BOUT Business e BOUT para Barbeiros, Esteticistas, Personal Trainers, Fisioterapeutas, Psicólogos, Dentistas, Médicos de consultório, Nutricionistas e Veterinários. O curso da profissão da empresa aparece primeiro, com "Para o seu perfil"; os das outras profissões ficam na categoria. Aulas em texto passo a passo; a equipe BOUT pode enviar o vídeo de cada aula.
### Técnico
- Migration `059_academy_videos`: `aca_videos`, `aca_lessons.video_id`, `aca_courses.guide_key`/`guide_version`/`profile_key`. Vídeos em `DATA_DIR/academy-videos`. Guias em `server/academy-guides.js` (sincronizados na inicialização; subir a versão atualiza o texto sem perder o vídeo). Partes de vídeo são a única exceção ao corpo JSON (PUT binário com cabeçalho `x-bout-upload`). Testes em `tests/academy-videos.test.js`.
## [0.55.0] · 04/12/2026 · Perfil Veterinário
### Adicionado
- **Perfil Veterinário (novo, v1)** sobre o BOUT Pet: solo ou equipe; abre no Painel Hoje (Pet › Hoje) com consultas do dia, registros em rascunho, retornos e vacinas a vencer; cada item abre o prontuário do animal. Os atendimentos do dia passam para Pet › Atendimentos.
- **Prontuário animal** (Pet › Prontuário animal, só veterinário): linha do tempo por animal (registros, peso com data, vacinas, anexos), identidade própria (identificador/microchip) mesmo dividindo o tutor; animais do mesmo tutor com históricos separados.
- **Registro com rascunho protegido**: salvamento automático com estado visível (último salvamento, aviso sem conexão e nova tentativa), preso ao pet certo (texto aberto na ficha de outro animal é recusado) e sem sobrescrever versão mais nova; **assinatura única** com vacina informada pelo veterinário (vira dose na carteira com a próxima data e o lembrete do próprio animal) e retorno programado.
- **Exportação por pet** com manifesto: identidade do animal e do tutor, eventos (registros, pesos, vacinas, retornos), anexos com soma de verificação e contagens.
- **Indicador "Retornos em atraso por animal"** com período, unidade e os animais de origem; sem retorno previsto aparece "sem base no período".
- **Link do tutor** (`/tutor/...`): carteira de vacinas e só os documentos que o veterinário liberou, em PDF.
- Permissão nova **pet.clinical** (Profissional, Gestor, Proprietário e Administrador); Recepção identifica tutor e pet e faz o check-in sem ler o prontuário.
### Corrigido
- Teste do Funcionário IA dependia do dia da semana (sábado tem expediente curto); o agendamento do teste agora é um encaixe.
### Técnico
- `server/vet.js`, `public/js/pages/vet.js`, `public/tutor.html`, `public/js/tutor.js`. Migration `058_vet`: `pet_pets.identifier`, `vet_records`, `vet_weights`, `vet_attachments`, `vet_returns`, `vet_tutor_links`. Testes em `tests/vet.test.js`.
## [0.54.0] · 03/12/2026 · Perfil Nutricionista
### Adicionado
- **Perfil Nutricionista (v2)**: solo ou equipe; abre no Painel Hoje com avaliações de hoje, retornos, planos aguardando liberação e entregas pendentes; cada item abre a ficha.
- **Avaliações** (Clínica › Avaliações): medidas com valor, unidade e data (peso, altura, cintura, quadril, braço, gordura, massa muscular, IMC ou outra) e observações criptografadas, com autor.
- **Planos alimentares** versionados (Clínica › Planos alimentares): dias, refeições com horário, alimentos com porção, substituições e orientações; "Completar a semana" e "Copiar dia". Rascunho → **Conferir PDF** (cada dia, refeição, alimento e substituição procurados no PDF gerado) → **Liberar ao paciente**: a versão anterior fica no histórico profissional e o paciente passa a ver só a nova.
- **Link do paciente** (`/plano/...`): o paciente vê só a versão liberada, dia a dia, e baixa o PDF da mesma versão; gerar novo link desativa o anterior.
- **Entrega ao paciente**: pelo WhatsApp conectado (mensagem com o link) ou envio manual identificado quando o WhatsApp não está conectado; entrega pendente ou com erro pode ser repetida sem publicar outra versão.
- **Indicador "Pacientes com retorno realizado ÷ pacientes com retorno previsto"** com período, unidade e os pacientes de origem; sem retorno previsto aparece "sem base no período".
### Corrigido
- Profissional ligado à agenda passa a ter acesso ao prontuário dos próprios pacientes mesmo antes de alguém abrir a tela da Clínica.
- Datas e horários em PDFs (sessões do Psicólogo e plano alimentar) no horário de Brasília.
- Painéis com 4 indicadores sem espaço vazio em telas médias.
### Técnico
- `server/nutrition.js`, `public/js/pages/nutri.js`, `public/plano.html`, `public/js/plano.js`. Migration `057_nutrition`: `nut_evaluations`, `nut_measures`, `nut_plan_versions` (uma liberada e um rascunho por paciente), `nut_links`, `nut_deliveries`. Testes em `tests/nutrition.test.js` (WhatsApp falso local).
## [0.53.0] · 03/12/2026 · Perfil Médico de consultório
### Adicionado
- **Perfil Médico de consultório (v2 do perfil "clinica")**: solo ou equipe; abre no Painel Hoje com fila de chegada, consultas abertas, agendados ainda sem chegada e retornos previstos; cada item abre o atendimento ou a ficha.
- **Recepção** (Clínica › Recepção): "Chegou" nos agendados do dia (com modalidade presencial, teleconsulta ou domiciliar), chegada sem agendamento e fila do dia, sem conteúdo clínico.
- **Atendimentos** (Clínica › Atendimentos, só médico): abrir o atendimento a partir da fila (início), registro com **salvamento automático protegido** (mostra o último salvamento e a versão; sem conexão, avisa desde quando há alterações não salvas e tenta de novo sozinho; outra janela que salvou depois não é sobrescrita: aparecem as duas versões para escolher; recarregar a página recupera o rascunho, que só quem atende lê) e **conclusão única** (assina o registro, cria a sessão para cobrança e o retorno; repetir não duplica).
- **Indicador "Mediana de minutos da chegada ao início"** (mês no painel; período e unidade na janela), com os atendimentos de origem; sem atendimento iniciado aparece "sem base no período".
- **Importar agenda** (CSV ou JSON) com **conferência por dia**: linhas no arquivo × importadas × presentes na agenda, linhas com erro identificadas e "Tentar de novo" sem duplicar; reimportar a mesma referência não duplica.
### Técnico
- `server/encounters.js`, `public/js/pages/medico.js`. Migration `056_encounters`: `hlt_encounters`, `hlt_records.draft_rev` e `encounter_id`, `sch_import_batches`, `sch_import_rows`. `PUT /health/records/:id` aceita `rev` (409 com a versão do servidor) e `autosave`. Testes em `tests/medical.test.js`; `tests/profiles.test.js` atualizado para a versão 2 do perfil clinica.
## [0.52.0] · 03/12/2026 · Perfil Dentista
### Adicionado
- **Perfil Dentista (v2)**: solo ou equipe; abre no Painel Hoje do consultório (Clínica › Hoje) com cadeira de hoje, aprovações pendentes e procedimentos em aberto; cada item abre o plano do paciente.
- **Odontograma** (Clínica › Odontograma, só dentista): arcadas permanente e decídua (numeração FDI), achados por dente e face (oclusal/incisal, mesial, distal, vestibular, lingual/palatina) ou dente inteiro, com condição e observação criptografada; cores para achado, no orçamento e tratado.
- **Planos de tratamento** com **orçamento versionado**: rascunho → apresentado ao paciente (versão fixa) → editar depois disso cria a versão seguinte. **Aceite por item** amarrado à versão vigente (versão antiga ou item de outra versão são recusados; decidir duas vezes não é possível).
- **Agendar aprovados**: só os itens aprovados entram na agenda, em sequência no dia escolhido; concluir o procedimento mantém o vínculo com dente e face, marca o achado como tratado e o agendamento como atendido.
- **Indicador "Valor aprovado ÷ valor proposto"** na mesma safra (orçamentos apresentados no período), por unidade, com os orçamentos de origem; sem orçamento apresentado aparece "sem base no período".
- **Exportação do odontograma** com manifesto (paciente, contagens de achados, dentes, faces, procedimentos, registros e anexos, soma de verificação de cada anexo e do conteúdo) e **Validar arquivo** antes de migrar, apontando cada divergência.
### Técnico
- `server/dental.js` (rotas `/dental/*`), `public/js/pages/odonto.js`. Migration `055_dental`: `dnt_findings`, `dnt_plans`, `dnt_plan_versions`, `dnt_plan_items`. `/health/setup` informa o perfil. Testes em `tests/dental.test.js`.
## [0.51.0] · 03/12/2026 · Perfil Psicólogo
### Adicionado
- **Perfil Psicólogo (v2)**: solo ou equipe no primeiro acesso; abre no Painel Hoje do BOUT Health com sessões de hoje (com a presença), retornos dos próximos 7 dias, honorários vencidos (só para o financeiro) e evolução pendente (só para quem tem prontuário). Cada pendência abre o registro.
- **Indicador "Faltas ÷ sessões previstas"** (mês até hoje no painel; período e unidade na janela do indicador) com a lista das faltas de origem; sem sessão prevista aparece "sem base no período".
- **Valor por sessão e responsável financeiro** na ficha do paciente (nome, CPF/CNPJ, telefone, e-mail).
- **Honorários** (aba nova): lançar os honorários de uma sessão já registrada pela recepção (uma vez só), confirmar recebimento, **relatório CSV** com vencimento, pagamento, paciente, responsável e valor (sem conteúdo clínico) e **recibo em PDF** emitido só depois do pagamento confirmado, em nome do responsável financeiro.
- **Anotação restrita**: registro que só quem escreveu lê (fica fora da visão geral do prontuário, da exportação de outros usuários, do PDF de outros usuários, dos anexos, da cobrança, do recibo e dos lembretes).
- **PDF das sessões** com prévia antes de emitir: intervalo, número de sessões, páginas, primeira e última linha de cada sessão e avisos de texto (caracteres que a fonte não tem, palavras longas). PDF com acentos e "Página N de M".
### Técnico
- `server/pdf.js`: gerador de PDF sem dependências (Courier, WinAnsi, paginação) e leitura do texto para conferência. `sendFile` em `server/http.js` e `download()` em `public/js/api.js` para arquivos.
- Migration `054_health_psych`: `hlt_patients` + `session_price_cents`, `payer_name`, `payer_document`, `payer_phone`, `payer_email`; `hlt_records.private`. Rotas `GET /health/absence`, `GET /health/fees`, `GET /health/fees/export`, `GET /health/fees/:id/receipt`, `POST /health/sessions/:id/charge`, `GET /health/patients/:id/records/pdf`. Testes em `tests/psych.test.js`.
## [0.50.0] · 03/12/2026 · Perfil Fisioterapeuta
### Adicionado
- **Perfil Fisioterapeuta (v2)**: abre no novo **Painel Hoje** do BOUT Health (Clínica › Hoje) com próximas sessões, evolução pendente (só para quem tem acesso clínico) e reavaliações vencidas.
- **Indicador "Planos com reavaliação vencida"** = planos ativos com a reavaliação vencida ÷ planos ativos; sem plano ativo aparece "sem base no período".
- **Plano de sessões no prontuário**: objetivo funcional (criptografado), sessões usadas e restantes, próxima reavaliação e intervalo (7 a 365 dias). Registrar avaliação ou reavaliação no plano recalcula a próxima data.
- **Tipo do registro** (avaliação, evolução, reavaliação) e ligação com o plano; ordem própria por paciente (vários registros no mesmo dia mantêm a sequência).
- **Exportar evolução** (profissional): arquivo com manifesto (paciente, quem exportou, contagem de registros, adendos e anexos) e os registros na ordem, com autoria, assinatura e adendos. Auditado.
- **Importar histórico**: registros de outro sistema entram assinados com o autor original, na ordem do arquivo, com anexos de imagem; reimportar a mesma referência não duplica; erros por registro sem bloquear os demais.
- **Parcelas na venda do pacote** (até 24): um lançamento por mês, centavos que sobram na 1ª; o financeiro confirma cada parcela no BOUT Finance sem acesso ao prontuário.
### Segurança
- Recepção remarca na agenda e vê o plano administrativo (sessões restantes, data da reavaliação), nunca o objetivo nem a evolução. A ficha do paciente não envia mais o campo criptografado do plano.
### Técnico
- Migration `053_health_plans`: `hlt_packages` + `goal_enc`, `reeval_due`, `reeval_every_days`; `hlt_records` + `kind`, `origin`, `external_ref` (única por paciente), `seq`, `package_id`. Rotas `GET /health/today`, `PUT /health/packages/:id/plan`, `GET /health/patients/:id/records/export`, `POST /health/patients/:id/records/import`. Testes em `tests/physio.test.js`.
## [0.49.2] · 03/12/2026 · Funcionário IA 24 horas
### Adicionado
- **Funcionário IA 24 horas, sem depender do app aberto**: ele roda no servidor; a tela agora mostra "Ligado 24 horas: responde mesmo com o app, o celular e o computador desligados".
- **Retomada automática**: a cada minuto (e logo depois de o servidor subir após uma atualização), mensagem de cliente que ficou sem resposta é respondida. Cada mensagem é retomada uma vez só.
- **Volta automática da IA** (Atendimento › Funcionário IA): "Quando a equipe assumir uma conversa e não responder o cliente": nunca (padrão), 15 min, 30 min, 1 h ou 2 h. Se o cliente escrever de novo e ninguém da equipe responder no tempo escolhido (à noite, por exemplo), a IA volta a atender e a conversa registra o motivo. O botão "Pausar IA" e as pausas por limite (créditos, mensagens demais) continuam valendo até alguém devolver.
### Técnico
- Migration `052_agent_247`: `agent_settings.resume_after_min`; `ibx_conversations.ai_paused_by` (human, ai, limit, manual) e `ai_paused_at` (pausas existentes classificadas pelo motivo). Rotina `ai-agent-catchup` (também a cada minuto fora da lista). Testes em `tests/agent-247.test.js`.
## [0.49.1] · 03/12/2026 · WhatsApp Business pelo login da Meta
### Adicionado
- **Atendimento › Configurar › WhatsApp Business oficial › Entrar com o Facebook**: a empresa entra na conta da Meta, escolhe a conta do WhatsApp Business e o número, e o BOUT cria o canal sozinho (número, conta e acesso guardados criptografados) e liga o recebimento das mensagens. Antes só dava para conectar colando os dados do número (continua disponível em "Colar os dados do número").
- Entrar de novo com o mesmo número atualiza o canal (não duplica); número já conectado em outra empresa é recusado com aviso; a tela avisa ao voltar ("WhatsApp conectado: …" ou o motivo do erro).
### Técnico
- `server/whatsapp-login.js`: POST `/inbox/whatsapp/connect` (inbox.manage) e retorno em `/api/public/inbox/whatsapp-login`. Servidor: META_APP_ID, META_APP_SECRET e WA_CONFIG_ID (ou META_CONFIG_ID, a configuração do cadastro incorporado do WhatsApp no app da Meta). O endereço de retorno precisa estar liberado no app da Meta e o webhook do app deve apontar para `/api/public/inbox/whatsapp`. Estados de uso único reaproveitam a tabela `ig_oauth_states` com prefixo `wa:` (o login do Instagram não aceita esses estados). Testes em `tests/whatsapp-login.test.js`.
## [0.49.0] · 03/12/2026 · Perfil Personal trainer (BOUT Personal)
### Adicionado
- **BOUT Personal** (módulo novo, plano Growth): alunos, **fichas A/B** com exercícios, séries, repetições, carga com unidade (kg, lb, placa, peso corporal) e descanso.
- **Versão da ficha**: rascunho → publicar. "Editar" cria a próxima versão a partir da publicada; a versão anterior e tudo que o aluno já executou ficam guardados como eram. Treinos previstos daqui para frente passam para a ficha nova.
- **Treinos previstos** por dia da semana (A, B…) por 1 a 8 semanas.
- **Link do aluno** (`/treino/…`, sem login, só o treino dele): mostra a última ficha publicada, navega por data e registra cada série. Cada série mostra **"Salvo no servidor às HH:MM"**; sem internet fica **"Aguardando envio (guardado neste celular)"** e é enviada sozinha quando a conexão volta, sem duplicar. Gerar um link novo desativa o anterior.
- **Prescrito e feito lado a lado**: cada série guarda a carga prescrita e a carga feita (ex.: 20 kg × 16 kg, marcada como "abaixo").
- **Painel Hoje**: alunos do dia, treinos concluídos e execuções pendentes (abre a lista filtrada).
- **Indicador "Treinos concluídos ÷ previstos"** por período e aluno, com os treinos de origem ("sem base no período" sem treinos previstos).
- Papéis: o personal (profissional) cadastra, publica, marca treinos e gera o link; a recepção só consulta; o aluno só registra o próprio treino.
- **Perfil Personal trainer** (versão 1): menu "Alunos" e abre no painel Hoje.
### Técnico
- Migration `051_fitness` (fit_students, fit_plans, fit_workouts, fit_exercises, fit_schedule, fit_executions, fit_execution_sets). `server/fitness.js`, páginas `personal.js` (`#/personal`) e `treino.html`/`treino.js`. Testes em `tests/fitness.test.js`.
## [0.48.0] · 03/12/2026 · Perfil Esteticista (BOUT Estética) e Integrações com a situação real
### Adicionado
- **BOUT Estética** (módulo novo, plano Growth): avaliação do profissional → proposta com número de sessões → pacote. Cada pacote tem **saldo de sessões** (só a sessão realizada baixa; reagendar não gasta) **separado do saldo financeiro** (pagamentos, lançados no Financeiro).
- Cada sessão ocupa **profissional, sala e equipamento** na Agenda. No conflito, o app mostra **alternativas**: outro aparelho livre, outra sala livre e os próximos horários livres do dia.
- **Imagens só com autorização do cliente por finalidade** (acompanhamento, divulgação, ensino), revogável; só os profissionais veem; toda visualização fica registrada.
- **Importação conferida** de outro sistema (pacotes e créditos, sessões e imagens): contagem por tipo, motivo de cada falha, reprocessar só o item rejeitado e "liberar a clínica para operar" depois de conferir (até lá, aviso na tela).
- **Painel Hoje**: salas ocupadas agora, sessões do dia e pacotes a vencer em 15 dias (cada cartão abre o registro filtrado).
- **Indicador "Sessões realizadas ÷ sessões vendidas"** por pacote e no total, com período e unidade ("sem base no período" quando não há venda) e receita recebida no período (sem contar saldos importados).
- Papéis: recepção agenda sala, vende e recebe; profissional avalia, conclui sessão e vê imagens; gestor vê receita e indicadores; importação só para quem tem permissão.
- **Perfil Esteticista (versão 2 do perfil de estética)**: abre no painel Hoje da Estética.
### Corrigido
- **Configurações › Integrações**: o WhatsApp aparecia como "Atendimento desligado" mesmo conectado (a tela consultava um endereço que não existe). Agora mostra a situação real do **WhatsApp** e do **Instagram Direct** (Conectado com o número/conta, Com problema com o motivo, Não conectado, ou Aguardando liberação da BOUT quando faltam as chaves da Meta no servidor).
### Técnico
- Migration `050_aesthetics` (est_evaluations, est_packages, est_sessions, est_payments, est_image_consents, est_images, est_imports, est_import_items). `server/aesthetics.js`, página `estetica.js` (`#/estetica`). Testes em `tests/aesthetics.test.js`.
## [0.47.0] · 03/12/2026 · Perfil Barbeiro
### Adicionado
- **Perfil Barbeiro (versão 2 do perfil de barbearia)**: no primeiro acesso, solo ou equipe, e o app abre direto na **Fila de hoje** (painel Hoje). Categorias de receita iniciais: Cortes e barba, Clube de assinatura.
- **Painel Hoje** na Barbearia: próximo da fila, benefícios do clube disponíveis (quem está na fila ou na agenda de hoje com uso no ciclo) e cadeiras livres. Cada cartão abre o registro: o próximo abre a comanda, benefícios filtram a fila, cadeiras abrem os barbeiros.
- **Fila e reservas na mesma tela** com "Atualizado às" e atualização automática a cada 20 segundos.
- **Clube na fila**: cada cliente mostra o benefício do ciclo ("Clube · 1 de 2 no ciclo", "usos do ciclo esgotados").
- **Chamar próximo**: o barbeiro chama o primeiro da fila que é dele ou sem barbeiro definido; quem não é barbeiro escolhe a cadeira. A comanda guarda quem chamou e quando.
- **Atendente organiza a fila**: subir e descer clientes.
- **Cadeira** de cada barbeiro (aba Barbeiros).
- **Regras do clube no próximo ciclo**: com assinantes ativos, mudar mensalidade, usos ou serviços vale a partir do mês seguinte (o ciclo atual segue como foi vendido); o plano mostra "Muda no próximo ciclo" e o que muda. Só o gestor (permissão de configurações da barbearia) altera.
- **Indicador "Utilizações do clube por assinante ativo"** com período, unidade e as comandas de origem; sem assinantes no período mostra "sem base no período".
### Corrigido
- Dois barbeiros chamando a mesma pessoa ao mesmo tempo: agora só um assume; o outro recebe "Este cliente já foi chamado por …" e a fila continua com o seguinte.
### Técnico
- Migration `049_barber_profile` (cadeira, quem chamou, ordem da fila, regras pendentes do plano). Rotas `GET /barber/today`, `POST /barber/call-next`, `POST /barber/tickets/:id/move`. Testes em `tests/barber-profile.test.js`.
## [0.46.4] · 03/12/2026 · Aparência sempre salva
### Corrigido
- **Configurações › Aparência e identidade**: quando a combinação de cores deixava o texto difícil de ler (no modo claro ou no escuro, inclusive no modo que não estava na tela), o botão **Salvar e aplicar** ficava apagado sem explicar. Agora o botão sempre funciona: um aviso embaixo da prévia diz o que ficaria ilegível e, ao salvar, o app pergunta e ajusta só a cor dos textos (preto ou branco, o que ficar legível). As outras cores ficam como foram escolhidas.
## [0.46.3] · 03/12/2026 · Tema claro e escuro sem pular
### Corrigido
- **Configurações › Aparência e identidade**: ao trocar entre Claro, Escuro e Automático, qualquer outro clique na tela (como em "Modo escuro" nas Cores, num rótulo ou num texto) fazia o tema voltar sozinho para o modo em que o app estava. Os botões de modo usavam o mesmo marcador que o app põe na página para indicar o modo atual. Agora o modo escolhido só muda pelos botões Claro, Escuro e Automático.
## [0.46.2] · 03/12/2026 · Tema Personalizado com paleta própria
### Alterado
- **Configurações › Aparência e identidade**: o tema **Personalizado** fica sempre na lista de temas ("Novo personalizado" quando já existe um). Escolhido, cada cor (fundo, textos, cards, menu lateral, principal, secundária e destaque) é trocada uma a uma.
- Cada cor abre uma **paleta do próprio app** (24 cores) ao clicar no quadrado: clicou, mudou, com a prévia e o contraste na hora. Não depende mais do seletor de cor do navegador, que em alguns computadores e no iPhone não aplicava a cor. Continua dando para digitar o código (HEX ou RGB) e usar "Outra cor".
- Temas personalizados já salvos aparecem como "cores editáveis" e podem ser ajustados direto.
## [0.46.1] · 03/12/2026 · Cor escolhida no seletor passa a valer
### Corrigido
- **Configurações › Aparência e identidade › Cores**: a cor escolhida no seletor não mudava em alguns navegadores (janela de cores do Windows, iPhone/Safari), que só avisam a cor quando o seletor fecha. Agora a cor vale tanto enquanto arrasta quanto ao fechar o seletor, e também ao sair dos campos HEX e RGB; a prévia e o contraste atualizam na hora.
## [0.46.0] · 03/12/2026 · Base modular: perfis profissionais
### Adicionado
- **Perfis profissionais com versão e estado**: cada profissão/segmento é um perfil (versão 1) que monta o menu (módulos e nomes, ex.: "Pacientes" na clínica, "Tutores" no petshop, "Alunos" na academia) e os dados iniciais (categorias de receita como Consultas, Sessões, Honorários, Banho e tosa). O perfil nunca dá nem tira permissão: só a função de cada pessoa autoriza ações.
- **Onboarding**: lista navegável de perfis com estado (Disponível / Em desenvolvimento, que ainda não pode ser escolhido) e a pergunta **Só eu / Com equipe** (quem trabalha só não recebe a gestão de equipe na recomendação). A empresa guarda com qual versão do perfil foi configurada.
- **Configurações › Empresa › Perfil profissional**: perfil atual, versão, solo/equipe, aviso quando há versão nova, troca de perfil com confirmação e histórico. Trocar liga os módulos do perfil que estão no plano e faltam, **nunca desliga nada nem apaga dados**, troca só os nomes do menu que o perfil anterior colocou (nomes escolhidos à mão ficam) e não duplica categorias.
- **Módulos › desligar**: a confirmação mostra o que está em aberto naquele módulo (agendamentos futuros, contas a receber e a pagar, negociações, tarefas, OS, compras, caixas, comandas, conversas, pedidos online, projetos, atendimentos, retornos, publicações) e os módulos que dependem dele. O card mostra também "Usado por".
- **Repetição segura**: todo envio do app leva uma chave de repetição (`Idempotency-Key`). Se a internet cair no meio, o app reenvia uma vez e o servidor devolve o resultado do primeiro envio, sem gravar duas vezes (venda, baixa financeira, movimento de estoque, lançamento, mensagem). Falhou? A chave fica livre para tentar de novo. Chaves valem 7 dias.
### Técnico
- Migration `048_profiles`: `profiles`, `profile_versions`, `company_profiles`, `company_profile_history`, `idempotency_keys`. Empresas existentes recebem o perfil do segmento que já tinham (versão 1), sem mudar módulos, nomes nem dados; validado em teste sobre base com dados anteriores.
- `server/profiles.js` (GET `/profiles`, PUT `/company/profile`), GET `/modules/:key/impact`, perfis em `server/catalog.js` (PROFILES).
- Já existiam e seguem valendo: módulos ligam e desligam preservando dados, empresa/unidade/usuário/função/permissão separados e checados no servidor, prontuário restrito ao profissional com registro de leitura, assinatura e adendos, tema BOUT (amarelo, preto e branco) com cores editáveis e o tema neutro para clínicas.
## [0.45.0] · 03/12/2026 · Configuração do app recomendada pela consultoria
### Adicionado
- **Painel BOUT › Consultoria › Configuração do app**: depois do diagnóstico, o consultor marca quais módulos a empresa deve usar e como aparecem no menu (ex.: "Pacientes" em vez de "Clientes"), salva como rascunho e aplica na hora ou envia para a empresa.
- **Módulos (empresa)**: a recomendação enviada aparece no topo para o dono/administrador (permissão `modules.manage`), com o que será ativado e desativado e o botão **Aplicar configuração**. O Início avisa quando há recomendação nova.
- Aplicar ativa o recomendado (com dependências) e desativa o resto. Nenhum dado é apagado, o plano e a mensalidade não mudam e módulos fora do plano não são ativados. A Consultoria nunca é desativada.
- **Voltar à configuração anterior**: desfaz a aplicação (módulos e nomes do menu como estavam antes), pelo consultor ou pela empresa.
- Tudo continua podendo ser ativado ou desativado depois em Módulos. Histórico da consultoria e auditoria registram envio, aplicação e desfazer.
### Técnico
- Migration `047_consulting_setups` (tabela `cns_setups`). Rotas `/consulting/setups` (empresa) e `/admin/consulting/c/:cid/setups` (equipe BOUT).
## [0.44.1] · 03/12/2026 · Instagram pelo login unificado da Meta
### Alterado
- **Conectar Instagram** agora usa o login unificado da Meta (Login do Facebook para Empresas com configuração compatível com o Instagram), o único disponível para apps novos. A empresa entra com o Facebook ou o Instagram e escolhe a conta Profissional; não precisa de Página do Facebook. O acesso é um token da empresa que não vence (se a Meta mandar validade, a equipe é avisada 10 dias antes para conectar de novo).
- Tudo passa por graph.facebook.com: contas escolhidas em /me/assigned_instagram_accounts, aviso de mensagens por conta (/{conta}/subscribed_apps) e envio por /{conta}/messages.
### Técnico
- Servidor: META_APP_ID, META_APP_SECRET e IG_CONFIG_ID (IG_APP_ID/IG_APP_SECRET substituem se existirem). Webhook assinado com a chave secreta do app.
## [0.44.0] · 03/12/2026 · Instagram Direct no Atendimento
### Adicionado
- **Instagram Direct no Atendimento**: em Atendimento › Configurar, o botão **Conectar Instagram** abre o login do próprio Instagram (conta Profissional, sem precisar de Página do Facebook). As mensagens do Direct chegam na central como conversas com origem "Instagram" e a equipe responde dali (até 24 h depois da última mensagem do cliente, como no WhatsApp).
- **Funcionário IA no Instagram**: responde no Direct com respostas rápidas (até 13 opções curtas; opções longas vão como lista numerada), sem negrito (o Instagram não mostra) e, para marcar horário, pede o celular com DDD (no Instagram não aparece o telefone). Se alguém responder pelo app do Instagram, a mensagem entra no histórico e a IA pausa na conversa.
- Acesso ao Instagram guardado criptografado e renovado sozinho antes de vencer (rotina diária "instagram-tokens").
### Técnico
- Migration 046: canal e conversa aceitam "instagram" (tabelas refeitas preservando conversas, mensagens e modelos) e tabela do login (state de uso único, 15 min). O executor de migrations ganhou o modo "-- fk-off" para refazer tabelas com filhos, conferindo as chaves estrangeiras antes de gravar.
- Servidor: IG_APP_ID e IG_APP_SECRET. Retorno do login em /api/public/instagram/callback e webhook em /api/public/instagram/webhook (token de verificação = WA_VERIFY_TOKEN).
## [0.43.3] · 03/12/2026 · Celular sem zoom e sem cortes
### Corrigido
- **Celular (app, login e páginas públicas)**: tocar num campo não dá mais zoom no iPhone (campos com 16 px no celular e no tablet). Toque duplo não amplia a tela e a escala fica travada no tamanho certo.
- **Barra do topo no celular**: saíram o "+" (já está em "Ações", na barra de baixo) e o nome da tela (já aparece grande na página), que ficavam cortados ("Atendi…"). Os ícones ficam alinhados à direita.
- Endereços longos (ex.: webhook do WhatsApp em Atendimento › Configurar) quebram a linha em vez de sair da tela.
## [0.43.2] · 03/12/2026 · Modelos da Meta não ficam mais presos em "Em análise"
### Corrigido
- **Funcionário IA › Modelos de mensagem da Meta**: um modelo que não existe na conta do WhatsApp na Meta (envio que não chegou lá ou modelo apagado) ficava para sempre como "Em análise" e o botão "Enviar para aprovação" pulava ele. Agora "Atualizar situação" mostra "Verificar · Não encontrado na conta do WhatsApp na Meta" e "Enviar para aprovação" confere com a Meta antes e reenvia só o que falta.
## [0.43.1] · 03/12/2026 · Agenda: cartão de 30 minutos sem corte
### Corrigido
- **Agenda (dia e semana)**: o cartão de um atendimento de 30 minutos ainda cortava a segunda linha (serviço) em algumas telas, porque o texto ocupava quase toda a altura. Cada meia hora agora tem 50 px (antes 40) e o cartão tem mais respiro interno. Atendimentos curtos (menos de 30 minutos) mostram tudo numa linha só ("11:00 Cliente · Serviço").
### Configurado
- **E-mail em produção** (Resend, domínio boutbusiness.com.br verificado): avisos de live e de curso novo, aviso de renovação, convites, confirmação de e-mail, recuperação de senha e confirmação de agendamento agora também saem por e-mail, como "BOUT <avisos@boutbusiness.com.br>".
## [0.43.0] · 03/12/2026 · Avisos de lives e cursos novos para todos os assinantes
### Adicionado
- **BOUT Live**: além do aviso de live agendada e do "Ao vivo agora" (quando a equipe BOUT inicia a transmissão), agora sai "Falta 1 hora" e "Faltam 30 minutos" antes de cada live, conferidos a cada minuto. Cada aviso sai uma vez só e só quando é verdade (live criada 45 min antes não recebe "1 hora").
- **BOUT Academy**: quando a equipe BOUT publica um curso novo pela primeira vez, todos os assinantes são avisados ("Curso novo no Academy"). Republicar não avisa de novo.
- Os avisos vão para todas as pessoas das empresas com plano ativo (em teste, ativo ou liberado) e o módulo ligado: no sino e por e-mail (quando o e-mail está configurado no servidor). Quem tem plano abaixo do mínimo da live ou do curso também é avisado, com o plano que libera o conteúdo.
- Rotina "live-reminders" no Painel BOUT (Rotinas) para conferir os lembretes manualmente.
### Corrigido
- Funcionário IA: o texto que a IA escrevia junto com as opções (ex.: "Temos 3 planos.") se perdia e a resposta podia sair cortada. Agora todo o texto vai para o cliente e o limite de tamanho da resposta foi ampliado.
## [0.42.1] · 03/12/2026 · Agenda sem cartão cortado
### Corrigido
- Agenda (dia e semana): agendamento de 30 minutos aparecia cortado (só metade do nome e do serviço). A hora ficou mais alta na grade, o horário, o cliente e o serviço cabem inteiros, e atendimentos mais curtos mostram uma linha só (o texto completo aparece ao passar o mouse).
- Agendamento fora do horário de funcionamento (ex.: marcado antes de mudar o expediente) agora aparece inteiro na grade, em vez de ficar espremido no topo.
## [0.42.0] · 03/12/2026 · Funcionário IA remarca, cancela e sabe na hora o que muda no app e no site
### Adicionado
- **Remarcar pelo WhatsApp**: o cliente escolhe qual horário (opções), o novo horário (opções) e confirma; a troca é feita numa operação só (se o novo horário não estiver livre, o antigo continua marcado). O profissional é avisado no sino e a ação aparece em "O que ele fez".
- **Cancelar** segue o mesmo passo a passo com confirmação ("Sim, cancelar" / "Não, manter").
- **Dados ao vivo** em cada resposta: página de agendamento online (se publicada), site da empresa publicado no BOUT Website (descrição, serviços e preços, produtos, horários, endereço, contatos) e, na conta da própria BOUT, os planos, preços e módulos do site boutbusiness.com.br. O que é alterado no app ou no site vale já na mensagem seguinte e prevalece sobre o texto escrito em "O que ele precisa saber".
- Conversa sem cliente ligado é ligada pelo mesmo WhatsApp do cadastro (ex.: quem marcou pela página de agendamento), para a IA ver, remarcar e cancelar os horários dele.
### Alterado
- Apresentação: "Olá! Sou Bianca, da BOUT." Se o cliente perguntar, ela diz que é a assistente virtual da empresa (nunca diz que é uma pessoa).
### Corrigido
- A IA parava de responder quando o cliente tocava em "Falar com uma pessoa" e logo depois em outra opção do menu. Agora, se ninguém da equipe respondeu ainda, ela volta a atender ao tocar em outra opção (a conversa registra o motivo). Pausa feita por uma pessoa da equipe continua valendo.
- Mensagem que chegava enquanto a IA ainda estava escrevendo a resposta ficava sem resposta. Agora ela é respondida em seguida.
## [0.41.8] · 03/12/2026 · Apresentação garantida antes do menu
### Corrigido
- Quando a IA mandava só o menu na primeira resposta, o cliente não via a apresentação. Agora o BOUT coloca a apresentação ("Olá! Sou ..., assistente virtual da ...") antes do menu na primeira resposta da conversa, também no "Testar sem risco".
## [0.41.7] · 03/12/2026 · Funcionário IA se apresenta antes do menu
### Alterado
- Na primeira mensagem, o Funcionário IA se apresenta ("Olá! Sou a ..., assistente virtual da ...") e logo abaixo vem o menu de atendimento para tocar; antes podia mandar só a pergunta do menu.
## [0.41.6] · 03/12/2026 · Funcionário IA em formato de questionário
### Adicionado
- Atendimento › Funcionário IA › **Menu de atendimento** (uma opção por linha, de 2 a 10, até 24 letras): no começo da conversa o cliente recebe as opções para tocar no WhatsApp (ex.: "Agendar apresentação", "Planos e preços", "Falar com uma pessoa").
- O atendimento segue passo a passo, sempre com opções para tocar: serviço → horário → nome → confirmação ("Confirmar" / "Trocar horário"). Até 3 opções curtas vão como botões; mais que isso, como lista "Ver opções" (opção longa vai abreviada no título e inteira na descrição, e a resposta tocada chega inteira).
- Se o WhatsApp recusar os botões, a pergunta sai como texto com as opções numeradas; o cliente pode responder com o número. As opções oferecidas ficam no histórico para a IA lembrar o que perguntou.
- "Testar sem risco" mostra as opções como botões para tocar, igual ao WhatsApp.
- Migration 045_agent_menu.
## [0.41.5] · 03/12/2026 · Funcionário IA com memória da conversa
### Corrigido
- O Funcionário IA "esquecia" o que tinha feito: o histórico só levava os textos, então na mensagem seguinte ele não sabia que já tinha marcado ou cancelado um horário e se contradizia. Agora cada resposta leva também os registros das ações (horário marcado/cancelado) no ponto da conversa em que aconteceram.
- Quando a conversa anterior foi encerrada e o cliente escreve de novo, a IA recebe o fim da conversa anterior com o mesmo cliente e continua de onde parou.
- Regras novas: não se apresentar de novo, não pedir de novo o que o cliente já informou e consultar os agendamentos do cliente na dúvida. Marcadores internos nunca vão para o cliente.
## [0.41.4] · 03/12/2026 · Funcionário IA passa a agenda direto
### Alterado
- Quando o cliente pede a agenda ou quer marcar sem dizer o dia, o Funcionário IA já consulta os horários livres a partir de hoje e manda as próximas opções (dia e hora), sem perguntar o dia antes. Com um único serviço, usa esse serviço direto.
## [0.41.3] · 03/12/2026 · WhatsApp: trocar de número sem colar as chaves
### Adicionado
- Atendimento › Configurar › **Editar** canal: dá para trocar a identificação do número e da conta (ex.: do número de teste da Meta para o número oficial) deixando o token e a chave secreta em branco; o BOUT reaproveita as chaves já salvas, confere o novo número com a Meta e liga o recebimento de mensagens na conta. Número já usado em outro canal é recusado.
## [0.41.2] · 03/12/2026 · WhatsApp: recebimento ligado na conta
### Corrigido
- Ao conectar, atualizar ou **testar** um canal do WhatsApp com a identificação da conta (WABA), o BOUT agora liga o envio das mensagens recebidas para o webhook do app (`POST /{waba}/subscribed_apps` na Meta). Sem isso a Meta não avisava o BOUT e as mensagens dos clientes não chegavam ao Atendimento. Se a Meta recusar, a tela mostra o motivo.
## [0.41.1] · 03/12/2026 · Política de Privacidade
### Adicionado
- Página pública **/privacidade** (LGPD): quem somos, papéis (controladora e operadora), dados tratados, finalidades e bases legais, fornecedores (Render, Meta, Anthropic, Asaas, Resend, marketplaces, CEP, Google Fonts), transferência internacional, prazo, segurança, cookies, direitos do titular e como pedir a exclusão (/privacidade#exclusao). Link no rodapé e no sitemap. É o endereço usado para publicar o app do WhatsApp na Meta.
## [0.41.0] · 03/12/2026 · Funcionário IA no WhatsApp: atende, marca, lembra, cobra e faz follow-up
### Adicionado
- **Atendimento · Funcionário IA**: um atendente com IA responde os clientes no WhatsApp sozinho, com o nome, o jeito de falar e o que a empresa ensinar em "O que ele precisa saber" (endereço, preços, regras). Não inventa: quando não sabe, quando o cliente pede uma pessoa, reclama ou fala de dinheiro fora do combinado, passa para a equipe, pausa e avisa no sino.
- Marca, mostra e cancela horários na Agenda com as mesmas regras da página de agendamento online (só serviços liberados para marcar online, profissional livre, antecedência).
- Mostra as cobranças em aberto do cliente e a forma de pagamento cadastrada (nunca pede dados de cartão).
- Ao encerrar, manda ao cliente um resumo do que foi combinado e marca a conversa como resolvida.
- Follow-up: quando o cliente fica de pensar, marca um retorno e chama de novo (até 3 vezes).
- Lembretes automáticos: horário marcado (X horas antes) e pagamento que vence hoje ou amanhã, cada um enviado uma vez só.
- Resumo do dia para o dono no sino e, se quiser, no WhatsApp, no horário escolhido.
- Fora da janela de 24 horas do WhatsApp usa modelos de mensagem aprovados pela Meta (enviar para aprovação e atualizar situação na própria tela). A Meta cobra essas mensagens na conta da empresa.
- Na conversa: selo "IA atendendo" ou "IA pausada", botão Pausar IA / Devolver para a IA. Quando uma pessoa da equipe responde, a IA pausa sozinha naquela conversa.
- "Testar sem risco": conversar com o funcionário como se fosse cliente, sem marcar, cancelar nem enviar nada.
- "O que ele fez": lista de tudo que o funcionário fez (respostas, marcações, lembretes, passagens para a equipe).
- Usa os créditos da BOUT IA: 1 crédito por conversa por dia. Sem créditos ou com erro na IA, passa para a equipe sem gastar crédito.
## [0.40.0] · 03/12/2026 · Agenda de cada profissional: o cliente escolhe o consultor, o contador ou o advogado
### Adicionado
- **Minha agenda** (para consultores, contadores e advogados, cada um com a própria conta): dias e horários de atendimento (vários horários por dia, botão para copiar segunda para a semana), duração da reunião, antecedência mínima, até quantos dias à frente o cliente pode marcar e link fixo da sala (Meet, Zoom, Teams). Lista todas as reuniões marcadas com a pessoa, de todas as empresas, com Entrar, Realizada e Cancelar (com motivo, o cliente é avisado).
- **Profissionais** (antigo Jurídico e contábil): a empresa escolhe o consultor, o contador ou o advogado, vê a semana com os horários livres, escolhe o horário, escreve o assunto e marca. Sem conflito: um horário marcado some para todas as empresas, e o profissional nunca fica com duas reuniões ao mesmo tempo, mesmo atendendo mais de um serviço. A empresa pode cancelar; o profissional é avisado no sino.
- Escolher o contador ou o advogado na primeira reunião já vincula ele à empresa (relatórios e histórico continuam como antes). Na consultoria, a reunião conta nas consultorias incluídas no plano.
- **Equipe BOUT · Consultores**: cadastrar consultor pela conta BOUT dele (e-mail), especialidade e apresentação; ativar ou desativar. Desativado some da lista de escolha.
- Botão de reuniões do topo mostra também a consultoria e leva direto para marcar.
## [0.39.0] · 03/12/2026 · Meu Dia com Tarefas e anotações na Agenda; Documentos com scanner e arquivo por data; Ideias com IA no Marketing
### Adicionado
- **Meu Dia · anotação rápida com dia e hora**: escreva "ligar para o João amanhã 14h" e o sistema entende a data e a hora (hoje, amanhã, dia da semana, 15/12, 14h, 14:30). Vira lembrete no sino na hora marcada e, se quiser, **bloqueia o horário na Agenda** (BOUT Schedule). Remarcar ou apagar libera o horário.
- **Meu Dia · Minha agenda de hoje**: atendimentos da pessoa e anotações com horário, em ordem.
- **Tarefas dentro do Meu Dia** (aba Tarefas). Saiu do menu lateral quando o Meu Dia está ativo; links antigos abrem a aba nova.
- **Documentos · Escanear**: tire foto (ou envie PDF) e a BOUT IA lê título, categoria, data, vencimento, emitente, número, valor e resumo; a pessoa confere e guarda. 1 crédito da BOUT IA por leitura que deu certo; erro não gasta. Foto é reduzida no navegador para caber em 3 MB.
- **Documentos · Arquivo (sala de arquivo virtual)**: cada arquivo tem a data do documento; filtros por período (este mês, mês passado, este ano, datas), categoria e busca (nome, emitente, nº, resumo); total de valores; editar dados; **relatório do período** para imprimir/salvar em PDF.
- **Marketing · Ideias com IA**: a BOUT IA lê o CRM dos últimos 90 dias (o que mais vende, origens dos clientes, motivos de perda, etapas paradas) e cria ideias e **roteiros de vídeo** com gancho, cenas e legenda, com foco, canal e formato opcionais. Cada ideia vai para o calendário como roteiro em um clique. Só dados agregados vão para a IA, sem nome, telefone ou e-mail de cliente. 1 crédito por geração.
- **Configurações › Integrações**: conexões diretas com Mercado Livre, Shopee e Amazon (autorização no site do serviço), WhatsApp e a lista do que vem depois (Instagram/Facebook, iFood, 99Food).
### Alterado
- **Marca própria** mais fácil de entender: "Vale a pena para você?" com base nas páginas públicas que a empresa usa, lista do que já está pronto e 3 passos (tirar a BOUT do que o cliente vê, marca nos PDFs, domínio próprio opcional), com prévias.
- Créditos da BOUT IA contam também os usos fora do chat (leitura de documento e ideias do Marketing).
## [0.38.0] · 03/12/2026 · Jurídico e contábil com profissional parceiro; Automações em Configurações
### Alterado
- **Jurídico e contábil**: o advogado ou o contador parceiro atende fora do BOUT. Dentro do BOUT ficam só a **agenda de reuniões** (com o link que o profissional envia, como Google Meet, Zoom ou Teams) e os **relatórios** (resumo e link do arquivo).
- **Botão no topo** (pasta, ao lado da pesquisa): mostra a próxima reunião com "Entrar na reunião" e o último relatório. Só aparece com o serviço ativo; com só um ativo, mostra só ele. Saiu do menu lateral.
- **Consultor BOUT vincula o profissional** a cada empresa (Meus clientes (parceiro) › Vincular). Advogados e contadores continuam cadastrados em BOUT Legal · Profissionais e BOUT Accounting · Contadores.
- **Área do profissional**: lista as empresas que ele atende, marca/remarca/cancela reuniões, envia o link e os relatórios. A empresa recebe aviso no sino.
- **Início**: os cards Jurídico e Contábil mostram o profissional, a próxima reunião e o último relatório; aviso de "reunião hoje/agora".
- As telas antigas de solicitações, propostas, guias e mensagens ficam só para a equipe BOUT (dados preservados).
- **Automações** viraram configuração do app: ficam em Configurações › Automações, sempre ligadas em todos os planos, e saíram do menu lateral.
## [0.37.0] · 03/12/2026 · Consultoria só no painel BOUT e BOUT TV no topo
### Alterado
- **Consultoria sai do menu da empresa**: agenda, diagnóstico, metas, entregas e mensagens ficam só no painel BOUT (consultor). A empresa não vê mais a aba nem o atalho "Pedir reunião com o consultor".
- **Início com as prioridades da consultoria**: o primeiro card do Início mostra o que o consultor definiu para a empresa (prazo e atraso), com "Começar" e "Feito" para quem gerencia, e a próxima reunião. O card fica fixo no topo.
- **BOUT TV**: Cursos (Academy) e Lives saem do menu e viram um botão de TV no topo, à esquerda da pesquisa. Abre um painel com a live no ar ou a próxima, "Continuar de onde parou" e os atalhos para cursos e gravações. Ponto vermelho no botão quando há live no ar.
## [0.36.0] · 03/12/2026 · Amazon direto do BOUT
### Adicionado
- **Conectar a conta de vendedor da Amazon** (Selling Partner API oficial, app da BOUT): cada empresa autoriza a própria conta da Amazon Brasil; a mesma conta não conecta em duas empresas. Desconectar a qualquer momento.
- **Pedidos da Amazon** a cada hora e no botão "Sincronizar agora": a enviar, enviado e cancelado, com frete cobrado, desconto, baixa no estoque e comissão/tarifas reais do financeiro da Amazon depois do envio (antes disso, a comissão do canal). Pedido ainda sem pagamento confirmado entra quando a Amazon liberar. Até 25 pedidos novos por rodada (limite da Amazon); o resto vem na seguinte.
- **Importar anúncios** da conta: liga pelo SKU do vendedor, cria no estoque os produtos que faltam e guarda o link do produto.
- **Vender na Amazon**: busca no catálogo da Amazon pelo código de barras ou pelo nome e envia a oferta (preço, condição e saldo do estoque). Produto que ainda não existe na Amazon é cadastrado uma vez no Seller Central e depois importado.
- **Atualizar na Amazon** (preço; pausar = estoque zero) e **estoque automático**. Anúncios com estoque na Amazon (FBA) recebem só o preço e o estoque automático se desliga neles.
### Observação
- A Amazon não oferece API de perguntas de compradores; os dados do comprador também não vêm (proteção de dados da Amazon).
## [0.35.0] · 03/12/2026 · Shopee direto do BOUT
### Adicionado
- **Conectar a loja da Shopee** (Open Platform oficial, app parceiro da BOUT): cada empresa autoriza a própria loja; a mesma loja não conecta em duas empresas. Desconectar a qualquer momento.
- **Pedidos da Shopee** a cada hora e no botão "Sincronizar agora": status mapeado (aguardando pagamento, a enviar, enviado, entregue, cancelado, devolvido), baixa no estoque, comissão e taxas reais do repasse quando a Shopee já calculou (senão, a comissão do canal). Pedido "em cancelamento" espera a Shopee decidir.
- **Importar anúncios** da loja: liga pelo SKU, cria no estoque os produtos que faltam e marca os anúncios com variações (preço e estoque desses continuam ajustados na Shopee).
- **Publicar na Shopee**: categoria sugerida pela Shopee, peso, marca, descrição e de 1 a 9 fotos; sai com as formas de envio ativas da loja e a quantidade é o saldo do estoque.
- **Atualizar na Shopee** (preço, ativo/pausado e estoque) e **estoque automático** por anúncio, igual ao Mercado Livre.
- Migration `038_commerce_shopee` (origem "shopee"/"amazon" nos pedidos, com a tabela recriada sem perder itens, e `ext_variations` nos anúncios).
### Observação
- Perguntas de compradores da Shopee não entram: a API de chat da Shopee é restrita a parceiros aprovados.
## [0.34.0] · 03/12/2026 · Mercado Livre direto do BOUT
### Adicionado
- **Importar anúncios** da conta do Mercado Livre: liga cada anúncio ao produto do estoque pelo SKU e, se pedido, cria no estoque os produtos que faltam (sem saldo e sem custo, para completar). Importar de novo atualiza título, preço e situação, sem duplicar.
- **Publicar no Mercado Livre** a partir do anúncio do BOUT: categoria sugerida pelo próprio ML, tipo (Clássico ou Premium), condição, marca, modelo, código de barras, descrição e de 1 a 6 fotos (reduzidas no navegador). A quantidade anunciada é o saldo do estoque.
- **Atualizar no Mercado Livre**: envia preço, situação (ativo/pausado) e estoque do anúncio.
- **Estoque automático** por anúncio: a cada sincronização (e no botão "Enviar estoque") o saldo do BOUT Stock vai para o ML, só quando mudou. Desligado nos anúncios importados; ligado nos publicados pelo BOUT.
- **Perguntas dos compradores**: lista as perguntas sem resposta e responde direto do BOUT.
- Migration `037_commerce_ml` (link, situação no canal, estoque automático e último envio em `cm_listings`).
### Corrigido
- Recusas do Mercado Livre (inclusive na sincronização) agora chegam ao usuário com a mensagem do ML, e não como erro interno.
## [0.33.0] · 03/12/2026 · CEP com endereço automático
### Adicionado
- Cadastro de clientes com endereço completo: CEP, rua, número, complemento, bairro, cidade e UF. Migration `036_customer_address`.
- Digitou o CEP, o endereço se preenche sozinho (rua, bairro, cidade e UF) e o cursor vai para o número. Consulta real ao ViaCEP, com a BrasilAPI de reserva, pela rota `GET /cep/:cep` (precisa de login; resultado guardado em cache por 24 h). Se o CEP não existir ou o serviço cair, o aviso pede para preencher à mão (nada é inventado).
- Vale para todo lugar que usa o cadastro de clientes: Clientes, tutores do BOUT Pet, pacientes do BOUT Health e o atalho "Cadastrar cliente".
- BOUT Restaurant: campo CEP no pedido de entrega, que monta o endereço e seleciona o "nº" para digitar o número.
- BOUT Documents: novas variáveis `{{cliente.endereco}}` e `{{cliente.cep}}`.
- Lista de clientes mostra cidade/UF e bairro.
## [0.32.0] · 03/12/2026 · White Label
### Adicionado
- Módulo **White Label** (`#/marca`, "Marca própria", plano ENTERPRISE). Migration `035_white_label`; permissão `white_label.manage` (dono e administrador).
- Remove "Powered by BOUT" das páginas públicas (agendamento, portal do paciente, anamnese, orçamento, cardápio, petshop, acompanhamento do pet e página da empresa), do menu do app e dos PDFs de relatórios e documentos.
- Rodapé próprio nas páginas públicas (texto, e-mail e telefone de atendimento), com prévia; relatórios e documentos em PDF com a logo e o rodapé da empresa.
- Domínio próprio: pedido registrado e listado no Painel BOUT para ativação manual (nada é ativado automaticamente).
- Sem o módulo ativo (ou com mensalidade em atraso), a identificação BOUT volta sozinha; a configuração fica guardada.
### Alterado
- Painel BOUT: o botão **Plano** agora funciona também para empresas com assinatura recorrente no Asaas. O acesso muda na hora; a mensalidade no cartão nunca sobe pelo painel (sem cobrança extra sem aceite da empresa) e só baixa quando o novo plano mensal é mais barato.
- Aparência e identidade: texto atualizado sobre onde a identidade aparece.

## [0.31.0] · 03/12/2026 · BOUT Commerce
### Adicionado
- Módulo **BOUT Commerce** (`#/vendas-online`, plano GROWTH, depende do BOUT Stock). Migration `034_commerce`; permissões `commerce.view` (gestor, comercial, estoquista, marketing), `commerce.manage` (gestor, estoquista) e `commerce.settings` (dono e administrador).
- Canais de venda (Mercado Livre, Shopee, Amazon, TikTok Shop, loja própria, outro) com comissão, tarifa fixa por unidade, impostos e prazo de repasse.
- Anúncios ligados aos produtos do estoque com preço, frete, embalagem e publicidade por venda, e lucro/margem por anúncio.
- Pedidos com comissão, tarifas, fretes, impostos, embalagem, publicidade e custo médio do produto: lucro e margem reais por venda. Expedição (transportadora e rastreio), entrega, cancelamento e devolução com motivo e volta ao estoque.
- Baixa no estoque ao pagar (sem saldo, o pedido manual é recusado; nos importados/sincronizados a baixa fica pendente com aviso e botão) e repasse líquido a receber no BOUT Finance (cancelado sozinho se o pedido for cancelado antes do recebimento).
- Importação de pedidos por planilha CSV (modelo para baixar), sem duplicar; lançar repasses no Financeiro é opcional.
- Calculadora de preço (preço sugerido para a margem desejada e ponto de equilíbrio) e relatórios: faturamento, lucro, margem, custos por tipo, por canal, cancelamentos/devoluções e ranking de produtos (exporta CSV).
- Mercado Livre: conexão oficial da conta do vendedor (OAuth), tokens criptografados, sincronização de pedidos a cada hora e sob demanda, uma conta por empresa. Só funciona depois que a BOUT configurar `ML_CLIENT_ID` e `ML_CLIENT_SECRET`; até lá a tela avisa e nada é simulado.
- Card "Vendas online" no Início, recomendações (pedidos para enviar, sem baixa no estoque), ação rápida "Lançar pedido online" e ferramenta `vendas_online` na BOUT IA.
### Alterado
- Início: com número ímpar de cards grandes, o último ocupa a largura toda; cards pequenos que sobram completam a linha (sem buracos).

## [0.30.0] · 03/12/2026 · BOUT Live
### Adicionado
- Módulo **BOUT Live** (`#/live`, plano GROWTH). Migration `033_live`; permissão `live.view` (todas as funções).
- Agenda da equipe BOUT em `#/live-bout`: agendar (data, duração, apresentador, plano mínimo), colar o link da transmissão do YouTube ou Vimeo, **Iniciar ao vivo**, encerrar, cancelar e publicar a gravação.
- "Ao vivo" (indicador vermelho no menu, no Início e na página) só depois do início manual com link de transmissão; uma live esquecida aberta expira sozinha (início + duração + 2 h). Nada é simulado pelo horário.
- Avisos no sino para quem tem acesso (módulo ativo, plano suficiente e `live.view`): live agendada, ao vivo agora, cancelada e gravação disponível.
- Transmissão e gravação incorporadas no app; plano menor vê a live bloqueada, sem o link. Histórico do que cada pessoa assistiu (ao vivo ou gravação).
- Card "Lives BOUT" no Início, recomendação quando há live no ar e ferramenta `lives` na BOUT IA.

## [0.29.0] · 03/12/2026 · BOUT Academy
### Adicionado
- Módulo **BOUT Academy** (`#/academia`, plano START). Migration `032_academy`; permissões `academy.view` (todas as funções) e `academy.manage` (dono, administrador e gestor).
- Catálogo da BOUT mantido pela equipe BOUT em `#/academia-bout` (categorias marketing, vendas, gestão, finanças, e-commerce, liderança, IA e produtividade), com plano mínimo por curso: quem tem plano menor vê o curso bloqueado, sem acesso às aulas e materiais. Nenhum curso de exemplo: só aparece o que for publicado.
- Treinamentos internos criados pela empresa (só a equipe dela vê).
- Videoaulas do YouTube ou do Vimeo incorporadas (link convertido no servidor; só esses provedores liberados no CSP `frame-src`), aulas em texto, ordem das aulas, materiais complementares de até 3 MB, rascunho e publicação.
- Trilhas, filtros por categoria, busca e favoritos; progresso por aula, "continuar de onde parou", histórico, avaliações (nota e comentário, depois de fazer uma aula) e acompanhamento da equipe para gestores.
- Card "Cursos" no Início e ferramenta `cursos` na BOUT IA. Novo `server/embed.js` (também será usado pelo BOUT Live).

## [0.28.0] · 03/12/2026 · BOUT Website
### Adicionado
- Módulo **BOUT Website** (`#/site`, plano GROWTH). Migration `031_website`; permissões `website.view` e `website.manage` (gestor e marketing editam; comercial vê).
- Página pública da empresa sem programação em `/site/<endereço>` (pode aparecer no Google): logo, nome e cor da identidade, chamada, descrição, serviços, catálogo de produtos com foto e preço, horários, endereço com mapa, telefone, e-mail, Instagram, botão flutuante de WhatsApp com mensagem pronta, formulário de contato, pedido de orçamento (inclusive por item) e botão para a página de agendamento do BOUT Schedule.
- Rascunho separado da versão publicada: salvar, **ver a prévia** (`?previa=1`, só logado) e publicar; tirar do ar a qualquer momento.
- Contatos recebidos com verificação anti-robô, armadilha para robôs e limite de envios. O visitante escolhe se autoriza contato comercial (LGPD): só com a autorização (e a opção ligada) vira negociação no CRM; sem ela, fica para responder o pedido. Aviso no sino para donos, gestores e comercial.
- Endereço da página único entre empresas (nomes reservados bloqueados). Domínio próprio pode ser anotado para o suporte futuro (ainda não é ativado).
- Card "Página da empresa" no Início, recomendações (contatos novos, alterações não publicadas) e ferramenta `pagina_da_empresa` na BOUT IA.

## [0.27.0] · 03/12/2026 · BOUT Accounting
### Adicionado
- Módulo **BOUT Accounting** (`#/contabil`, plano ENTERPRISE, depende do BOUT Documents). Migration `030_accounting`; permissões `accounting.view` e `accounting.manage` (gestor vê; perfil Financeiro vê e envia).
- Duas formas de ter contador: **Conectar o meu contador** (convite pelo e-mail da conta BOUT de um contador da rede; ele aceita) e **Contratar pela rede BOUT** (pedido com regime e funcionários → equipe BOUT encaminha → proposta com honorário mensal → aceite explícito). O BOUT não cobra: o honorário é pago direto ao contador.
- Central com o contador: documentos da empresa e documentos fiscais por competência, relatórios do contador, **guias** com vencimento e valor (marcar como paga ou **lançar em Contas a pagar** do BOUT Finance), **calendário de obrigações** (mensais se renovam ao serem cumpridas), **solicitações** com resposta, **mensagens privadas** e histórico.
- Arquivos e mensagens criptografados; o contador só vê o que foi trocado no vínculo dele. Encerrar o vínculo é simples (empresa ou contador), e a empresa mantém tudo.
- Área do contador (`#/contabil-pro`): clientes, convites, pedidos de proposta; equipe BOUT encaminha pedidos e cadastra contadores (conta BOUT + CRC/UF).
- Card "Contabilidade" no Início, recomendações (proposta, guias vencidas, obrigações em 7 dias), ação rápida e ferramenta `contabilidade` na BOUT IA (só contagens).

## [0.26.0] · 03/12/2026 · BOUT Legal
### Adicionado
- Módulo **BOUT Legal** (`#/juridico`, plano ENTERPRISE, depende do BOUT Documents). Migration `029_legal`; permissões `legal.view` e `legal.manage` (só dono e administrador por padrão, por ser assunto sigiloso).
- Solicitação jurídica com título, área, urgência, resumo para encaminhamento e detalhes sigilosos; número sequencial por empresa.
- Rede de profissionais habilitados: a equipe BOUT cadastra advogados (conta BOUT + OAB/UF + áreas) e encaminha cada solicitação (`#/juridico-pro`, aba Encaminhar). A equipe BOUT vê só título, área, urgência, resumo e status.
- Área do profissional (`#/juridico-pro`): casos encaminhados, proposta com escopo, honorários, condições e validade; andamento (em andamento, aguardando a empresa, encerrado).
- Contratação só com aceite explícito da empresa; o BOUT não faz cobrança (honorários combinados direto com o profissional).
- Acompanhamento: prazos e reuniões (com link https), comunicação privada, arquivos de até 3 MB, documentos do BOUT Documents vinculados e histórico completo de cada caso.
- Sigilo: detalhes, mensagens e arquivos criptografados (AES-256-GCM, chave derivada da `APP_KEY`, novo `server/seal.js`).
- Aviso em todas as telas: o BOUT Legal é ferramenta de organização e comunicação, não presta serviço jurídico nem substitui advogado.
- Card "Jurídico" no Início, recomendações (proposta para decidir, prazos em 3 dias), ação rápida e ferramenta `juridico` na BOUT IA (só contagens, sem conteúdo sigiloso).

## [0.25.0] · 03/12/2026 · BOUT Inbox
### Adicionado
- Módulo **BOUT Inbox** (`#/atendimento`, plano GROWTH). Migration `028_inbox`; permissões `inbox.view`, `inbox.reply` e `inbox.manage` (gestor tem as três; comercial e recepção respondem; marketing vê).
- Central de atendimento: conversas com responsável, transferência e "Assumir", status (aguardando resposta, aguardando cliente, resolvida), etiquetas, respostas rápidas, anotações internas (o cliente não vê), histórico do contato e vínculo com o cadastro de clientes (automático pelo telefone ou e-mail).
- **WhatsApp Business oficial** (Cloud API da Meta): a empresa conecta o próprio número colando a identificação do número, o token permanente e a chave secreta do app; o BOUT confere com a Meta antes de salvar e guarda as chaves criptografadas (nunca voltam para a tela). Webhook público `/api/public/inbox/whatsapp` (verificação com `WA_VERIFY_TOKEN`, assinatura conferida com a chave secreta de cada canal, sem duplicar reenvios), envio real de texto, status enviada/entregue/lida/falhou e respeito à janela de 24 h do WhatsApp (fora dela o envio é bloqueado com explicação; mensagens de modelo ainda não disponíveis).
- Atendimentos por telefone, presencial ou e-mail são **registrados** na mesma central; a tela deixa claro que nada é enviado ao cliente.
- Distribuição das conversas novas: manual ou rodízio entre os atendentes escolhidos; aviso no sino para o responsável (ou gestores).
- Indicadores: aguardando resposta, aguardando cliente, sem responsável, resolvidas hoje; no período: conversas, resolvidas, tempo médio de primeira resposta e de resolução, mensagens, por atendente, por origem e por etiqueta.
- Card "Atendimento" no Início, recomendação de conversas sem responsável, ação rápida "Registrar atendimento" e ferramenta `atendimento` na BOUT IA (sem o texto das mensagens).
### Pendente
- E-mail e outros canais (Instagram, Messenger): integração futura. Mensagens de modelo do WhatsApp (para escrever depois de 24 h) ainda não implementadas.

## [0.24.1] · 03/12/2026 · Início sem espaços vazios
### Alterado
- Cartões do Início se encaixam sem buracos: os cartões grandes ocupam duas linhas e os indicadores pequenos preenchem os espaços ao lado (grade densa), mantendo o visual BOUT.

## [0.24.0] · 03/12/2026 · BOUT Automations
### Adicionado
- Módulo **BOUT Automations** (`#/automacoes`, plano GROWTH). Migration `027_automations`; permissões `automations.view` e `automations.manage` (gestor; dono e administrador têm tudo).
- Automações prontas (gatilho → criar tarefa ou avisar no sino): novo lead no CRM, follow-up vencido, estoque baixo (sugestão de compra), agendamento próximo (horas antes), pacote de sessões acabando, contrato perto do vencimento (dias antes), recebimento atrasado e meta de faturamento atingida.
- Para quem: responsável pelo item (vendedor, profissional, quem criou), donos/administradores/gestores ou uma pessoa específica; prioridade e prazo da tarefa.
- Ativar, desativar, editar, arquivar e **Executar agora**; roda sozinho a cada hora (rotina `automations`).
- **Sem duplicidade** (cada item gera uma ação uma vez por regra; o que já existia antes da regra de novo lead não dispara), **histórico de execução**, erros registrados e **reprocessamento** (até 5 tentativas).
- Lista das integrações que já são automáticas nos módulos (venda baixa estoque, pagamento atualiza o financeiro etc.).

## [0.23.0] · 03/12/2026 · BOUT Reports
### Adicionado
- Módulo **BOUT Reports** (`#/relatorios`, plano ESSENTIAL). Migration `026_reports`; permissões `reports.view` (gestor, financeiro, comercial e marketing) e `reports.manage` (gestor).
- Relatórios calculados na hora com os dados dos módulos ativos (cada um exige o módulo e a permissão de origem):
  - **Financeiro**: receitas e despesas por categoria, entradas e saídas por conta, contas a pagar e a receber por vencimento;
  - **Comercial**: vendas por vendedor (CRM), negócios por origem, vendas no balcão por vendedor (PDV);
  - **Operacional**: ordens de serviço por responsável, tarefas por pessoa;
  - **Marketing**: resultados por campanha;
  - **Por unidade** (resultado financeiro e atendimentos) e **por profissional** (atendimentos, faltas e receita da Agenda).
- **Comparação de períodos** (período anterior de mesmo tamanho) com variação por linha e no total.
- **Relatórios personalizados**: salvar relatório, período, comparação e colunas, para a equipe ou só para si.
- **Exportação PDF** (impressão) e **Excel (.xlsx)** gerado no navegador, sem dependências.

## [0.22.0] · 03/12/2026 · BOUT Finance: caixas e bancos, contas a pagar e a receber
### Adicionado
- **Caixas e bancos** (aba nova): saldo de cada conta (banco, caixa, carteira) e de todas juntas; movimentações realizadas com saldo inicial, entradas, saídas, saldo final e saldo linha a linha; visões Movimentações, Entradas, Saídas e **Conciliação** (marcar "Conferido" com o extrato; conferência manual, sem importar extrato do banco); busca, período e categoria; transferências entre contas na lista; **Novo lançamento** de caixa (entrada/saída já realizada, com data, competência, categoria, histórico, cliente ou fornecedor, forma de pagamento e nº documento).
- **Contas a pagar** e **Contas a receber** (abas separadas, no lugar de "Lançamentos"): colunas vencimento, fornecedor/cliente, histórico, categoria, forma de pagamento, valor e situação; filtros por situação, categoria, forma de pagamento, período e busca; importar planilha e exportar CSV continuam.
- Formulário da conta no modelo do mercado: fornecedor/cliente, valor, vencimento, emissão, competência e histórico; aba **Pagamento** (forma de pagamento, conta financeira, categoria, nº documento, vendedor e nº no banco nas contas a receber, centro de custo, juros mensal e multa) com quadro vencimento original · valor original · juros · multa · valor total; aba **Ocorrência** (única, parcelada ou mensal); aba **Anexos** (boleto, nota fiscal PDF/XML, comprovante, até 3 MB); botão **Salvar e dar baixa**.
- Juros e multa são **informativos**: aparecem quando a conta passa do vencimento; o valor lançado e os saldos não mudam sozinhos.
- Migration `025_finance_details` (colunas em `fin_entries` e tabela `fin_attachments`).

## [0.21.0] · 03/12/2026 · BOUT Documents
### Adicionado
- Módulo **BOUT Documents** (`#/documentos`, plano ESSENTIAL, categoria Gestão). Migration `024_documents`; permissões `documents.view` (gestor, comercial, financeiro, recepção e marketing), `documents.manage` (gestor, comercial e financeiro) e `documents.restricted` (dono e administrador).
- **Documentos numerados**: contratos, propostas, orçamentos, comprovantes e documentos da empresa, com cliente, valor e prazo (validade, vencimento ou renovação); situação rascunho → enviado → assinado ou cancelado.
- **Controle de versões**: cada alteração do texto cria uma versão nova, com autor, data e "o que mudou"; as versões antigas não mudam e podem ser abertas e exportadas. Assinado ou cancelado não muda mais (dá para duplicar).
- **Modelos reutilizáveis** com variáveis (`{{cliente.nome}}`, `{{cliente.documento}}`, `{{empresa.cnpj}}`, `{{documento.valor}}`, `{{documento.prazo}}`, `{{data.hoje}}`…). O que não estiver cadastrado vira uma linha em branco para preencher; nada é inventado.
- **Restritos**: só quem criou e quem tem `documents.restricted` veem.
- **Arquivos** (PDF, fotos, Word, Excel e texto, até 3 MB) soltos ou ligados ao documento, com categoria e vencimento.
- **Exportação em PDF** pelo navegador, com cabeçalho da empresa e campos de assinatura em contratos e propostas.
- **Assinatura eletrônica**: integração futura, ainda não conectada. A tela avisa e a assinatura é registrada à mão (quem assinou, como e quando).
- Card "Documentos" no Início (rascunhos, aguardando assinatura, vencidos e prazos dos próximos 30 dias), recomendação de prazo vencido, ação rápida "Novo documento" e ferramenta `documentos` na BOUT IA (sem o texto dos documentos).

## [0.20.0] · 02/12/2026 · BOUT Consulting
### Adicionado
- Módulo **BOUT Consulting** (`#/consultoria`, incluso desde o BOUT START, categoria Serviços). Migration `023_consulting`; permissões `consulting.view` (gestor, comercial, financeiro e marketing) e `consulting.manage` (gestor; dono e administrador têm tudo).
- **Agenda de consultoria** separada da agenda da empresa: a empresa pede reunião online ou presencial (assunto e sugestão de datas) dentro do que o plano inclui (START 1 por mês, ESSENTIAL 2 por mês, GROWTH 1 por semana, ENTERPRISE conforme contrato). Acabou o incluído: a tela orienta a falar com o consultor; nada é cobrado à parte. Cancelamento visível para a empresa.
- **Consultor BOUT** (equipe BOUT, em `#/consultoria-bout`): agenda dos consultores com pedidos e próximas reuniões de todas as empresas, empresas atendidas (uso do plano, pedidos, mensagens novas, ações atrasadas) e a central de cada empresa. Agenda, remarca, informa o link (só `https://`, nenhuma videochamada é criada automaticamente) ou o endereço, registra realizada/ausência e a **ata**.
- **Diagnóstico empresarial**: nota de 0 a 10 por área com comentário, resumo, forças, fraquezas, oportunidades, ameaças e recomendações; rascunho só a BOUT vê; publicado não muda.
- **Planejamento estratégico** (missão, visão, valores, prioridades) e **metas** com indicador, valor inicial, atual e meta, progresso e atraso.
- **Planos de ação** (o quê, por quê, como, quem, quando, quanto), ligados a meta e reunião; a empresa transforma a ação em **tarefa** no módulo Tarefas.
- **Entregas** do consultor (link do arquivo e/ou conteúdo) com confirmação de recebimento; **mensagens** entre a empresa e a equipe BOUT com aviso de não lidas; **relatório** do período (para imprimir) e **histórico**.
- Card "Consultoria BOUT" no Início, recomendações (mensagens novas, ações atrasadas), ação rápida "Pedir reunião com o consultor" e ferramenta `consultoria` na BOUT IA (sem texto de atas e mensagens).

## [0.19.1] · 02/12/2026 · BOUT Barber na visão do barbeiro
### Alterado
- **Visão do barbeiro**: o barbeiro logado (usuário ligado ao profissional na Agenda) abre em "Meus atendimentos": vê os horários dele, quem está aguardando (dele ou sem barbeiro definido) e quem está atendendo agora; "Iniciar atendimento" já usa ele mesmo; "Todos os barbeiros" mostra a barbearia inteira.
- Textos do ponto de vista de quem atende: "Novo atendimento", "Cliente chegou", "Aguardando", "Atendendo agora", "Finalizar e receber".
- O barbeiro pode cadastrar rapidamente (nome e WhatsApp) quem chega sem horário.
### Removido
- **Gorjeta** na barbearia (comanda, comissões e indicadores), a pedido do proprietário.

## [0.19.0] · 02/12/2026 · BOUT Barber
### Adicionado
- Módulo **BOUT Barber** (`#/barbearia`, plano GROWTH, categoria Segmentos). Migration `022_barber`; permissões `barber.view`, `barber.operate` (recepção e profissional), `barber.settings` e `barber.finance` (gestor; financeiro com `barber.finance`).
- **Fila do dia**: cliente que chega sem horário (busca ou cadastro rápido com WhatsApp), agendamentos da Agenda com botão "Chegou" (uma vez só) e "Confirmar" pelo WhatsApp, posição na fila, "Atender" escolhendo o barbeiro (aviso se ele já está atendendo).
- **Comanda**: serviços da Agenda e produtos do BOUT Stock, desconto, gorjeta (vai inteira para o barbeiro) e **pagamento dividido** (a soma precisa bater com o total); recebimento lançado no BOUT Finance (cartão fica a receber: débito D+1, crédito D+30), baixa no estoque e agendamento marcado como realizado.
- **Comissões** por barbeiro (serviços e produtos); pagamento de comissões + gorjetas lançado como despesa paga no Finance, sem pagar duas vezes.
- **Clube de assinatura**: planos com mensalidade, usos por mês e serviços inclusos; o serviço do clube sai sem custo na comanda até o limite do mês; "Gerar cobranças do mês" cria as contas a receber no Finance (uma por assinatura e mês, nada é debitado automaticamente); cancelamento com um clique.
- **Clientes sumidos** (30, 45, 60 ou 90 dias) com mensagem pronta no WhatsApp; **indicadores** (faturamento, atendimentos, ticket médio, espera média na fila, gorjetas, descontos, clube, ranking por barbeiro e mais vendidos); card "Barbearia hoje" no Início; ferramenta na BOUT IA; segmento **Barbearia** no onboarding; ícone de tesoura.
### Alterado
- `render.yaml`: `ALLOW_SIGNUP` = `1` (cadastro de empresas aberto, como pedido). Também alterado no painel do Render.
### Testes
- `tests/barber.test.js` (4 testes). Total: 96 testes passando.

## [0.18.0] · 02/12/2026 · BOUT Health · Prontuário (anamnese e histórico de atendimento)
### Adicionado
- **Prontuário do paciente** no BOUT Health (botão "Abrir prontuário" na ficha do paciente), para estética, clínicas e área da saúde. Migration `021_health_clinical`.
- **Anamnese**: 6 modelos prontos (geral, estética, fisioterapia, odontologia, psicologia, nutrição) e aba **Anamnese** para criar e editar modelos (texto, resposta longa, sim/não com detalhe, escolha, número, obrigatória). Cada preenchimento vira uma nova versão; editar o modelo não muda o que já foi preenchido.
- **Anamnese por link** (`/anamnese/<código>`): o paciente responde pelo celular antes da consulta, autoriza o uso dos dados e assina digitando o nome. Link de uso único, vale 7 dias, pode ser cancelado; enviado pelo WhatsApp. A recepção pode enviar, mas não vê as respostas.
- **Histórico de atendimento** dentro do prontuário: registro por sessão ou avulso (queixa, procedimento, evolução, orientações), rascunho só do autor, **assinatura** com nome e registro no conselho; assinado não pode ser alterado nem apagado, só recebe **adendo**; aviso se o conteúdo não conferir com a assinatura. Sessões realizadas sem registro aparecem para registrar.
- **Fotos antes/depois** ligadas ao atendimento, com legenda.
- **Consentimento do paciente (LGPD)** obrigatório antes de anamnese, registros e fotos (presencial ou pelo link), com revogação.
- **Imprimir prontuário** (anamneses e registros assinados, com aviso de documento confidencial).
### Segurança
- Conteúdo clínico **criptografado** no banco (AES-256-GCM); nenhum texto clínico fica aberto nos arquivos do banco (testado).
- Permissões novas: `health.clinical` (profissional: só pacientes que atendeu ou que estão agendados com ele) e `health.clinical_all` (gestor). Proprietário e administrador veem tudo; recepção e financeiro não veem o prontuário.
- **Cada leitura** do prontuário, impressão e foto aberta é gravada na auditoria (sem o conteúdo). A BOUT IA e o painel da plataforma não acessam o prontuário. O histórico administrativo da ficha não lista ações clínicas.
### Testes
- `tests/health-clinical.test.js` (7 testes): permissões, modelos, acesso só de quem atendeu, consentimento, versões, assinatura imutável e adendo, fotos, link de uso único, auditoria, criptografia no banco e isolamento. Total: 92 testes passando.

## [0.17.0] · 02/12/2026 · BOUT Marketing
### Adicionado
- Módulo **BOUT Marketing** (`#/marketing`) liberado (plano GROWTH, como já estava no catálogo). Migration `020_marketing`; permissões `marketing.view`, `marketing.manage` e `marketing.spend` (função Marketing e gestor) e `marketing.approve` (gestor).
- **Calendário editorial** em etapas (ideia → roteiro → em aprovação → aprovado → agendado → publicado) e em mês, com canal, formato, data, responsável, campanha, **roteiro** e **legenda**; atrasadas destacadas.
- **Aprovação de publicações**: só quem tem `marketing.approve` aprova; "Pedir ajustes" exige comentário; conteúdo alterado depois de aprovado volta para aprovação; publicado guarda o link (só http/https) e não muda mais.
- **Campanhas** por canal, objetivo, situação, período, orçamento e planejamento.
- **Investimento em publicidade** lançado pela empresa (só datas passadas), opcionalmente como despesa no BOUT Finance; **resultados informados** (impressões, cliques, leads, vendas, receita) sempre com a fonte do número.
- **Leads e vendas do CRM** ligados à campanha (novo campo "Campanha" no negócio; editar sem o campo mantém a campanha).
- **Indicadores só com dados reais**: investimento, leads, CPL, vendas, CAC, receita, ROAS, ROI, conversão e CTR por campanha, canal e período; **LTV** médio por cliente a partir dos recebimentos do Finance e LTV ÷ CAC. Sem dado, o indicador fica vazio.
- **Planejamento estratégico** (objetivos, público, mensagem, canais, orçamento e metas de leads, CPL e ROAS) comparado com o realizado no relatório; relatório para imprimir.
- **Integrações**: Meta, Google Ads, TikTok Ads e LinkedIn listadas como "Não conectado" (sem simulação).
- Card "Marketing" no Início, recomendações (aprovações pendentes e publicações atrasadas) e consulta `marketing` na BOUT IA.
### Corrigido
- Relatórios e indicadores de CRM, Estoque, OS, People, Início e BOUT IA agrupavam por data UTC: entre 21h e 24h (Brasília) registros do dia caíam no dia seguinte. Agora usam a data de Brasília.

## [0.16.1] · 02/12/2026 · "Criar conta" na tela de login
### Alterado
- Cadastro público de empresas **aberto por padrão**: a tela de login mostra "Ainda não tem conta? Criar conta da empresa" (com captcha). Para fechar, `ALLOW_SIGNUP=0`.

## [0.16.0] · 02/12/2026 · BOUT Pet: fotos, acompanhamento pelo tutor e agendamento online
### Adicionado
- **Foto do pet** na ficha, na lista e nos cartões do quadro do dia (comprimida no navegador).
- **Fotos do atendimento** (até 8, pela câmera do celular), retiráveis (arquivadas).
- **Link de acompanhamento** `/acompanhar-pet/<código>` para o tutor: situação passo a passo (atualiza sozinha), serviço, horário e as fotos quando o pet fica pronto; sem telefone nem dados internos. Botões "Enviar link" e "Avisar tutor" (com o link das fotos) pelo WhatsApp.
- **Agendamento online** `/petshop/<endereço>`: o tutor escolhe serviço, dia e horário livre (expediente por dia da semana, intervalo, atendimentos ao mesmo tempo e antecedência mínima configuráveis) e informa nome, WhatsApp e pet. Tutor reconhecido pelo telefone e pet pelo nome (nada é revelado ao visitante); se não existir, é cadastrado. Entra no quadro com a marca "Online". Link e QR Code na aba "Agendamento online".
- Migration `019_pet_online`.

## [0.15.0] · 02/12/2026 · BOUT Restaurant: cardápio digital por QR, fotos e pedido pela mesa
### Adicionado
- **Fotos dos pratos** no cardápio (comprimidas no navegador, JPG/PNG/WEBP até ~330 KB), servidas por `/api/public/cardapio-foto/<id>` com cache; aparecem no cardápio, no lançamento de pedidos e no cardápio digital.
- **Cardápio digital** `/cardapio/<código>`: link geral e um QR Code por mesa, com fotos, categorias, adicionais e preços; itens em falta somem sozinhos.
- **Pela mesa (QR)**: chamar o garçom (a mesa aparece como "Chamando" no salão até alguém marcar "Atendido"), ver a conta parcial e, se o dono ativar, **fazer o pedido pelo celular**: cai na comanda da mesa (abre se não houver) e na cozinha, marcado como "pedido pelo QR". Preços sempre do servidor, limite de pedidos por aparelho e por mesa, pagamento continua com a equipe.
- **QR Codes para imprimir** (geral + uma por mesa), gerados sem dependências (`public/js/qr.js`), e "Gerar novo QR" por mesa para invalidar um QR copiado.
- Migration `018_restaurant_qr`.

## [0.14.0] · 02/12/2026 · BOUT Health (clínicas, administrativo)
### Adicionado
- Módulo **BOUT Health** (`#/saude`) liberado, plano ENTERPRISE (como já estava no catálogo). Migration `017_health`; permissões `health.view` e `health.manage` (recepção, profissional, gestor) e `health.finance` (gestor, financeiro).
- **Pacientes** (cadastro administrativo ligado ao cliente): nascimento, convênio, carteirinha, contato de emergência e observações administrativas; histórico administrativo pela auditoria.
- **Profissionais** vindos da agenda (BOUT Schedule) com especialidade, registro no conselho e percentual de repasse.
- **A registrar**: agendamentos dos últimos 14 dias sem registro; "Realizada" ou "Faltou" (uma vez só por agendamento, garantido no banco) e a agenda é atualizada. Sessão avulsa sem agendamento. Retorno automático em N dias.
- **Pacotes de sessões** (usadas e restantes, validade, cancelamento) com venda no financeiro; sessão de pacote vale o preço proporcional e não é cobrada de novo.
- **Pagamentos** no BOUT Finance (recebido ou a receber); **estorno** de sessão com motivo (devolve a sessão do pacote; bloqueado se já cobrada ou com repasse pago).
- **Retornos** pendentes, agendados e realizados, com atraso destacado e WhatsApp.
- **Repasses** por profissional (percentual × valor das sessões realizadas), pagos em lote como despesa no financeiro, uma vez só.
- **Indicadores**: taxa de ocupação (horas agendadas ÷ expediente, descontando bloqueios, férias e feriados), taxa de ausência, sessões, faltas, receita e repasse por profissional e total.
- **Portal do paciente** `/paciente/<código>` (sem login): próximos agendamentos, sessões restantes, retornos e pagamentos em aberto. Link individual mostrado uma vez, revogável, desativado ao arquivar o paciente.
- Card "Clínica" no Início, recomendações (atendimentos sem registro e retornos atrasados) e consulta `clinica` na BOUT IA **só com números agregados, sem nomes de pacientes**.
### Segurança e limites
- Nenhum dado clínico é guardado (prontuário, evolução, exames e documentos clínicos ficam para fase futura com validação jurídica, profissional, técnica e de segurança). A equipe BOUT não tem acesso automático a informações clínicas porque elas não existem no sistema.

## [0.13.0] · 02/12/2026 · BOUT Restaurant (restaurantes, bares e lanchonetes)
### Adicionado
- Módulo **BOUT Restaurant** (`#/restaurante`), plano GROWTH, categoria Segmentos. Migration `016_restaurant`; permissões `restaurant.view`, `restaurant.order` (garçom: recepção, profissional, gestor), `restaurant.kitchen` (profissional, gestor), `restaurant.close` (caixa: recepção, gestor) e `restaurant.settings` (gestor). Novo modelo de segmento **Restaurante, bar ou lanchonete**.
- **Cardápio** com categorias, itens (preço, vai ou não para a cozinha, em falta), adicionais com preço e arquivamento.
- **Salão**: mapa de mesas (livre/ocupada, total parcial, tempo aberto, itens prontos), uma comanda aberta por mesa (garantido no banco), troca de mesa, pessoas e valor por pessoa. **Balcão** e **delivery próprio** com endereço, taxa de entrega e situação (recebido, em preparo, saiu, entregue). Atualiza sozinho a cada 15 s.
- **Cozinha**: quadro Novos → Preparando → Prontos com tempo de espera, adicionais e observações; o garçom marca como servido.
- **Conta**: taxa de serviço (padrão configurável, só nas mesas), desconto e cancelamento de itens com motivo (caixa), totais sempre calculados pelo servidor, **pagamento dividido** (dinheiro, Pix, crédito, débito, vale-refeição) com troco só em dinheiro, aviso de itens ainda em preparo, **recebimento no BOUT Finance** (uma vez só) e **comprovante não fiscal** para imprimir. Cancelamento da comanda com motivo.
- **Fechamentos do dia**: faturamento, comandas, ticket médio, por forma de pagamento, mais vendidos e lista de encerradas.
- Card "Restaurante hoje" no Início, ação rápida "Nova comanda" e consulta `restaurante` na BOUT IA (faturamento só para quem fecha conta).
### Limitações
- NFC-e/cupom fiscal e integração com iFood não estão incluídos (dependem de integração externa real).

## [0.12.0] · 02/12/2026 · BOUT Pet (petshops)
### Adicionado
- Módulo **BOUT Pet** (`#/pet`), plano GROWTH, categoria Segmentos. Migration `015_pet`; permissões `pet.view` e `pet.manage` (gestor, recepção, profissional) e `pet.settings` (gestor: serviços, pacotes e cobrança). Novo modelo de segmento **Petshop** no onboarding.
- **Pets ligados ao tutor** (cliente): espécie, raça, porte, sexo, nascimento (idade), peso, castração, pelagem, alergias, temperamento; outros pets do mesmo tutor; botão de WhatsApp do tutor.
- **Serviços** (banho, tosa, banho e tosa, consulta, creche, hotel) com preço e duração.
- **Atendimentos do dia** em quadro: agendado → chegou → em atendimento → pronto → entregue (sem pular etapas), cancelado e não veio (reagendáveis); alergias e temperamento no cartão; leva e traz; "Avisar tutor" pelo WhatsApp quando fica pronto.
- **Pacotes** com sessões usadas e restantes (cada entrega consome uma sessão; encerra sozinho), validade e cancelamento; venda do pacote pode ir ao financeiro.
- **Cobrança no BOUT Finance** ao entregar (recebido ou a receber, uma vez só).
- **Carteira de vacinas, vermífugos, antipulgas e exames** com próxima dose; aba de lembretes (vencidas e próximas 30 dias, só a última aplicação de cada uma) com aviso pelo WhatsApp e registro de quando foi avisado.
- Card "Pet hoje" no Início, recomendação de doses vencidas, ação rápida "Novo atendimento pet" e consulta `pets` na BOUT IA.
### Alterado
- `syncCatalog`: módulos e permissões novos de uma versão passam a entrar nos planos e funções padrão das empresas já existentes (antes só bancos novos recebiam).

## [0.11.0] · 02/12/2026 · BOUT People
### Adicionado
- Módulo **BOUT People** (`#/pessoas`), plano GROWTH. Migration `014_people`; permissões `people.view`, `people.manage` (gestor) e `people.pay` (financeiro).
- **Colaboradores** com cargo, gestor direto, situação (ativo, férias, afastado, desligado), vínculo, admissão, jornada, disponibilidade, horas por semana, comissão padrão e ligação opcional a um usuário do sistema.
- **Cargos** com área, funções e responsabilidades. **Organograma** pelo gestor direto (sem ciclos; ao arquivar alguém, a equipe dele sobe para o gestor acima).
- **Metas individuais e coletivas** (quantidade, valor ou percentual) com progresso.
- **Comissões, repasses e bônus**: valor calculado pela base × percentual; o pagamento vira despesa paga no BOUT Finance (uma vez só); cancelamento.
- **Reuniões individuais**, **feedbacks** e **treinamentos** com validade (vencidos geram recomendação no Início).
- **Desempenho** dos últimos 90 dias: tarefas entregues, no prazo, abertas e atrasadas, histórico de entregas, vendas no PDV e OS entregues (quando esses módulos estão ativos) e metas.
- Card "Equipe" no Início, ação rápida "Cadastrar colaborador" e consulta `equipe` na BOUT IA.

## [0.10.0] · 02/12/2026 · BOUT Projects
### Adicionado
- Módulo **BOUT Projects** (`#/projetos`), plano START. Migration `013_projects` (novas colunas em `tasks`: projeto, tarefa principal, posição, início e recorrência); permissões `projects.view` e `projects.manage` (gestor, comercial, profissional, marketing).
- **Projetos** com cliente, responsável, situação, início, prazo, cor e progresso (concluídas, total e atrasadas); arquivamento.
- **Kanban** por projeto (A fazer, Em andamento, Concluído) com arrastar e soltar e ordem salva; o responsável pode mover a própria tarefa.
- **Subtarefas**, **dependências** (bloqueiam a conclusão, inclusive pela tela de Tarefas, e recusam ciclos), **checklist**, **comentários** (avisam o responsável), **arquivos** (até 3 MB) e **histórico imutável**.
- **Tarefas recorrentes** (diária, semanal, mensal, com data limite): ao concluir, a próxima é criada uma vez só, com checklist zerado e fim de mês ajustado.
- **Calendário** de prazos por mês. As tarefas de projeto aparecem em Tarefas e no Meu Dia. Card no Início, recomendação de tarefas atrasadas, ação rápida "Novo projeto" e consulta `projetos` na BOUT IA.

## [0.9.0] · 02/12/2026 · BOUT Operations (ordens de serviço)
### Adicionado
- Módulo **BOUT Operations** (`#/os`), plano GROWTH. Migration `012_operations`; permissões `operations.view`, `operations.manage` (recepção, profissional, gestor) e `operations.close` (gestor: cancelar, entregar, cobrar e relatório).
- **OS numerada** com cliente, equipamento/veículo/local, problema relatado, diagnóstico, responsável, prazo, validade do orçamento e observações internas.
- **Orçamento** com serviços e produtos (produto do BOUT Stock traz preço e custo médio), desconto, total, custo e margem; **custos internos** (terceiros, deslocamento).
- **Aprovação do cliente** por link público `/os/<código>` (sem login, nome + aceite, registra IP no histórico) ou registro interno ("aprovou por telefone"); recusa com motivo; botão de WhatsApp com o link. Alterar o orçamento depois de aprovado volta para orçamento e invalida o link antigo.
- **Execução**: iniciar, checklist (conclusão com item pendente pede confirmação e fica no histórico), concluir **baixa os produtos no estoque**, entregar pode gerar **conta a receber no Finance** (uma vez só); cancelar devolve os produtos ao estoque.
- **Fotos e anexos** (até 3 MB, fotos reduzidas no navegador; fotos marcadas aparecem no link do cliente), **histórico imutável**, impressão da OS (sem valor fiscal), arquivamento.
- **Relatório**: entregues, faturamento, custo, margem, ticket médio, tempo médio, taxa de aprovação e por responsável. Card no Início, recomendações (prazo vencido, aguardando aprovação), ação rápida "Nova ordem de serviço" e consulta `ordens_servico` na BOUT IA.

## [0.8.0] · 02/12/2026 · BOUT PDV
### Adicionado
- Módulo **BOUT PDV** (`#/pdv`). Migration `011_pdv`; permissões `pdv.sell` (vendedor, recepção) e `pdv.manage` (gestor).
- **Caixa**: abertura com fundo de troco, suprimento, sangria e fechamento com conferência (esperado × contado e diferença); um caixa aberto por operador e unidade.
- **Venda**: leitor de código de barras ou busca por nome/SKU, quantidades fracionadas, desconto (acima do limite exige e-mail e senha de um gestor), cliente e vendedor, várias formas de pagamento na mesma venda, troco só em dinheiro, atalho F2.
- **Integrações internas na mesma transação**: baixa no estoque e recebimento no financeiro (dinheiro/Pix recebidos na hora; débito e crédito a receber no prazo configurado).
- **Vendas**: lista por dia, comprovante **não fiscal** para impressão, cancelamento com motivo (volta estoque e cancela o financeiro), troca e devolução parcial.
- **Relatórios**: vendido, ticket médio, descontos, devoluções, por forma de pagamento, por vendedor com comissão e produtos mais vendidos.
- Rotas `/pdv/products` e `/pdv/lookup` para o vendedor buscar produtos sem acesso ao módulo de estoque (sem expor custo). Ação rápida "Nova venda (PDV)". BOUT IA: consulta `vendas_pdv`.

## [0.7.0] · 02/12/2026 · BOUT Stock (Estoque)
### Adicionado
- Módulo **BOUT Stock** (`#/estoque`), plano GROWTH. Migration `010_stock`; permissões `stock.view`, `stock.manage` e `stock.purchase` (função Estoquista recebe as três).
- **Produtos** com SKU e código de barras únicos, unidade de medida (UN, KG, L, CX…), preço, custo médio, estoque mínimo, categoria e fornecedor; busca pelo leitor de código de barras.
- Saldo por **unidade** com **disponível, reservado, mínimo e a receber**; reservas manuais.
- **Movimentações** (entrada, saída, perda, devolução, ajuste) com **histórico imutável no banco** e saldo resultante; saída sem saldo é barrada; custo médio recalculado nas entradas.
- **Pedidos de compra**: fornecedor, itens, frete, previsão; recebimento com frete rateado no custo e **conta a pagar no Finance** (uma vez só).
- **Inventário** por unidade com contagem e ajustes automáticos ao fechar; **transferências** entre unidades.
- **Relatórios**: valor em estoque, **curva ABC**, **giro** e cobertura em dias, **sugestões de reposição** que viram pedidos de compra por fornecedor. Exportar CSV.
- Dashboard: card "Estoque abaixo do mínimo" e recomendação. BOUT IA: consulta `estoque`. Ação rápida "Cadastrar produto".

## [0.6.0] · 02/12/2026 · BOUT CRM
### Adicionado
- Módulo **BOUT CRM** (`#/crm`), disponível em todos os planos. Migration `009_crm`; permissões `crm.view` (próprias), `crm.view_all`, `crm.manage` e `crm.settings`.
- **Funil Kanban** com arrastar entre etapas; funil padrão com as etapas Novo lead, Contato, Qualificação, Reunião, Proposta, Negociação, Venda realizada e Venda perdida; funis e etapas personalizados (chance de fechar por etapa).
- **Negociações** de lead (nome, empresa, WhatsApp, e-mail) ou cliente cadastrado, com valor, origem, responsável, previsão de fechamento e comissão.
- **Histórico de contatos** (anotação, ligação, WhatsApp, e-mail, reunião) e **follow-ups** com destaque dos vencidos (no quadro, na aba Follow-ups e no Início).
- **Propostas, orçamentos e contratos** com itens, desconto, validade e condições; numeração por empresa; impressão/PDF com a identidade da empresa; proposta aceita define o valor da negociação.
- **Venda realizada**: o lead vira cliente e, se quiser, a conta a receber vai para o BOUT Finance (uma vez só). **Venda perdida** exige motivo.
- **Relatórios**: vendas, conversão, ticket médio, ciclo, funil em aberto (e ponderado), motivos de perda, por origem e por vendedor com comissão e meta. **Metas** da equipe e por vendedor. Exportar CSV.
- Dashboard: cards Vendas, Taxa de conversão, Meta do mês e Follow-ups. BOUT IA: consulta `crm`. Ação rápida "Nova negociação".

## [0.5.0] · 02/12/2026 · BOUT Schedule (Agenda)
### Adicionado
- Módulo **BOUT Schedule** (`#/agenda`), disponível a partir do plano ESSENTIAL. Migration `008_schedule`; permissões `schedule.view` (própria agenda), `schedule.view_all`, `schedule.manage` e `schedule.settings`.
- Agenda em **dia, semana, mês e lista** (lista é o padrão no celular), por profissional, com linha do "agora", bloqueios hachurados e clique no horário vazio para agendar.
- **Agendamentos**: serviço (duração e preço automáticos), cliente existente ou novo (sem duplicar: reconhece por e-mail ou telefone), sala, equipamento, observações, **recorrência** semanal/quinzenal/mensal (tudo ou nada), horários livres sugeridos, encaixe fora do expediente só com confirmação.
- **Situações**: confirmar, atendido, falta, cancelar (com motivo; série inteira opcional), reativar, **remarcar** (volta a aguardar confirmação) e histórico de alterações; botão para pedir confirmação no WhatsApp com mensagem pronta.
- **Conflitos impedidos no banco** (gatilhos) para profissional, sala e equipamento, inclusive gravações simultâneas.
- **Configurar**: profissionais (com acesso de colaborador e cor), salas, equipamentos, serviços, horário da empresa e por profissional (vários intervalos por dia), bloqueios, férias e feriados.
- **Lista de espera** com "Agendar" que já marca a pessoa como agendada.
- **Cobrança no BOUT Finance** a partir do atendimento (uma vez só por agendamento).
- **Página pública de agendamento** `/agendar/<endereço>`: serviço → profissional → dia → horário → nome e WhatsApp, com captcha, cores da empresa, antecedência mínima, prazo máximo e link para o cliente cancelar. A equipe recebe aviso no app.
- Dashboard: card "Próximos agendamentos" (atendidos, faltas e cancelados no período). BOUT IA: consulta `agenda`. Ação rápida "Novo agendamento".

## [0.4.0] · 02/12/2026 · BOUT Finance
### Adicionado
- Módulo **BOUT Finance** (`#/financeiro`), disponível a partir do plano ESSENTIAL. Migration `007_finance`; permissões `finance.view` e `finance.manage` (funções Financeiro e Gestor recebem as suas).
- **Resumo do mês**: receitas e despesas previstas × realizadas, resultado, saldo nas contas, vencidos, próximos vencimentos, maiores despesas e metas mensais (faturamento e limite de despesas).
- **Lançamentos**: a pagar e a receber, com categoria, conta, centro de custo, cliente, documento e competência; pagar/receber, desfazer, cancelar (fica no histórico) e restaurar; parcelar (centavos que sobram vão na 1ª parcela) ou repetir todo mês; filtros, busca, exportar CSV e **importar planilha CSV** sem duplicar.
- **Fluxo de caixa** por dia ou por mês: realizado até hoje e projetado pelo que está em aberto, com saldo acumulado e alerta de saldo negativo.
- **DRE gerencial** por competência ou caixa: receita, custos variáveis, margem de contribuição, despesas fixas, resultado e ponto de equilíbrio.
- **Contas e categorias**: contas bancárias, caixa, cartões e carteiras com saldo; transferências entre contas; categorias fixas/variáveis; centros de custo. Estrutura padrão criada no primeiro uso.
- Dashboard: cards Faturamento, Lucro líquido, Margem, Contas a pagar, Contas a receber e Fluxo de caixa com dados reais; recomendações de contas vencidas.
- BOUT IA: nova consulta `financeiro` (resumo do mês, saldos, vencidos e DRE).
- Ações rápidas: Lançar despesa e Lançar receita.

## [0.3.2] · 02/12/2026 · Acesso pausado enquanto houver mensalidade em atraso
### Adicionado
- Com mensalidade em atraso (assinatura `past_due`), os **módulos ficam pausados** para toda a empresa até o pagamento ser confirmado. Assim que o Asaas confirma (webhook ou conciliação), o acesso volta na hora. Sem prazo de tolerância e sem cobrança extra.
- Plano e pagamentos, configurações e o cancelamento continuam sempre acessíveis.
- Faixa no topo para todos os membros: quem gerencia o plano vê **Pagar agora**; os demais são orientados a falar com o responsável. Quem gerencia o plano entra direto em Plano e pagamentos.
### Alterado
- Textos dos avisos de atraso e de pagamento confirmado explicam a pausa e a liberação.

## [0.3.1] · 02/12/2026 · Plano anual, só cartão e aviso de 10 dias
### Adicionado
- **Plano anual com 10% de desconto** em todos os planos (Asaas `YEARLY`), na assinatura, na página pública e em Plano e pagamentos. Migration `006_annual_card`.
- **Aviso 10 dias antes** do fim de cada período (rotina `renewal-notice`): notificação no app e e-mail (quando configurado) só informando a data e a renovação automática.
- **Cartão recusado**: o webhook `PAYMENT_CREDIT_CARD_CAPTURE_REFUSED` gera aviso e o botão **Atualizar cartão** em Plano e pagamentos.
### Alterado
- Assinaturas novas **somente no cartão de crédito**, com cobrança automática (Pix e boleto saem da assinatura). Cobranças únicas continuam com Pix, boleto ou cartão.
- Troca de plano em assinatura anual (ou de mensal para anual) é feita com a equipe BOUT, para não cobrar a mais nem a menos.
- MRR do Painel BOUT considera o anual dividido por 12.

## [0.3.0] · 02/12/2026 · BOUT IA
### Adicionado
- Módulo **BOUT IA** (`intelligence`), em todos os planos, com créditos mensais: START 30, ESSENTIAL 100, GROWTH 300 perguntas; ENTERPRISE sob medida (Painel BOUT › Créditos IA). Migration `005_ai`.
- A IA responde com os dados reais da empresa por meio de ferramentas executadas no servidor com as permissões de quem pergunta: resumo da empresa, clientes, tarefas, Meu Dia e calculadora exata (`server/ai.js`).
- Página `#/ia` com conversas, sugestões e contador de créditos; botão da BOUT IA na barra superior. Permissão `ai.use`.
- 1 pergunta respondida = 1 crédito; erro não consome crédito; créditos renovam no dia 1 (horário de Brasília).
- Variáveis `ANTHROPIC_API_KEY` e `AI_MODEL` (padrão `claude-haiku-5-5`).

## [0.2.4] · 02/12/2026 · Cobrança automática no cartão
### Adicionado
- Na assinatura, a empresa escolhe **Cartão de crédito automático** (Asaas `CREDIT_CARD`: o cartão é informado uma vez na página do Asaas e as mensalidades seguintes são cobradas sozinhas) ou **Pix, boleto ou cartão a cada mês** (`UNDEFINED`). Migration `004_card_auto`.
- Trocar a forma de cobrança de uma assinatura ativa (`PUT /billing/payment-mode`), sem gerar cobrança extra.
- O BOUT Business continua sem receber nem guardar dados de cartão.

## [0.2.3] · 02/12/2026 · Arquivar empresa e trocar e-mail
### Adicionado
- Painel BOUT: **Arquivar** e **Restaurar** empresa (migration `003_company_archive`). A empresa sai das listas, dos números e do acesso dos membros; nenhum dado é apagado. Bloqueado se houver assinatura recorrente ativa ou cobrança em aberto no Asaas.
- Configurações › Senha e segurança: **trocar o e-mail de acesso** (pede a senha atual; o e-mail volta a ficar não confirmado).
### Alterado
- Se a empresa ativa da sessão deixa de existir para a pessoa, o app abre a próxima empresa disponível em vez da tela "sem empresa".

## [0.2.2] · 02/12/2026 · Primeiro acesso sem APP_KEY, com captcha
### Alterado
- O primeiro acesso e o cadastro de empresa não pedem mais a `APP_KEY`. No lugar, há uma verificação simples (conta matemática em imagem, com botão para gerar outra), feita pelo próprio servidor, sem serviço externo.
### Adicionado
- `server/captcha.js` e rota `GET /api/auth/captcha` (desafio assinado, expira em 10 min, uso único). Variável `CAPTCHA=off` só para testes.

## [0.2.1] · 01/12/2026 · Novo nome: BOUT Business
### Alterado
- O aplicativo passa a se chamar **BOUT Business** (antes BOUT ONE) em login, página pública, menus, e-mails, PWA e documentação. Nomes internos (arquivo do banco `bout-one.db`, cookie de sessão) foram mantidos para não perder dados nem desconectar ninguém.

## [0.2.0] · 01/12/2026 · Google, pagamentos e automações
### Adicionado
- Página pública em `/` renderizada no servidor (SEO, dados estruturados, FAQ, planos do banco), `robots.txt`, `sitemap.xml`, `GOOGLE_SITE_VERIFICATION`, botão de contato por `CONTACT_WHATSAPP`/`CONTACT_EMAIL`.
- Pagamentos Asaas: assinatura mensal e cobrança única (migration `002_billing`), Configurações › Plano e pagamentos, webhook `/api/billing/webhook`.
- Painel BOUT para administradores da plataforma.
- Rotinas automáticas (`server/jobs.js`), backup diário verificado, `/healthz`, deploy automático no `render.yaml`.
- Permissão `billing.manage`.
- 7 testes novos (`tests/billing.test.js`).
### Alterado
- O app passou para `/entrar`. Convites e e-mails apontam para `/entrar#...`; links antigos são encaminhados.
- `scripts/backup.js` usa `server/backup.js`.

## [0.1.0] · 01/12/2026 · BOUT ONE etapa 1 (fundação)
### Adicionado
- Banco principal SQLite com migration `001_core` (multiempresa, funções, permissões, módulos, planos, temas, clientes, tarefas, notificações, auditoria).
- API v1 com autorização no servidor (plano + módulo + permissão + registro).
- Autenticação: cadastro de empresa, "manter conectado", MFA TOTP, recuperação de senha e verificação por e-mail (com provedor), convites, troca de empresa, troca de senha.
- App interno novo: shell com menu lateral, favoritos, organização do menu, busca universal, notificações, ações rápidas, seletor de empresa, central de ajuda e barra inferior no celular.
- Onboarding inteligente, Aparência e identidade (BOUT Studio), central de módulos, dashboard personalizável, Meu Dia, Clientes, Tarefas, configurações (empresa, unidades, equipe, funções, segurança, registro de alterações).
- Testes de integração (`npm test`) e backup verificado (`npm run backup`).
- Documentação: PROJECT_SPEC, ARCHITECTURE, DESIGN_SYSTEM, DATABASE, ROADMAP, PROGRESS, CLAUDE.md, README, .env.example.

### Alterado
- O app interno do BOUT Gestão v7 foi substituído. A tela de login mantém o layout da v7 (textos ajustados para BOUT ONE).
- Arquivos públicos movidos para `public/`. O servidor agora exige Node 22.13+.
- `/api/status`, `/api/orders` e conexões das integrações passam a exigir administrador da plataforma ou `APP_KEY`.

### Preservado
- Integrações com marketplaces e WhatsApp da v7 (`server.js`, `data/db.json`).
- Contas e senhas da v7 (migradas automaticamente).
- `legacy/index-v7.html` e `legacy/README-v7.md` para consulta.
