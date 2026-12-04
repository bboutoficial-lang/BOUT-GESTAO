'use strict';
// Cursos-guia da BOUT Academy: "como usar o BOUT" para cada profissão. São conteúdo da BOUT (não dados de cliente):
// entram publicados no catálogo para todos os planos e são atualizados quando a versão do guia sobe. A equipe BOUT
// pode enviar o vídeo de cada aula em Painel BOUT › BOUT Academy (catálogo); o texto continua como apoio.
// profile: perfil da empresa que vê o curso em destaque ("Para o seu perfil"); nulo = para todos.

const L = (title, body, min = 5) => ({ title, body, min });
const GUIDES = [
  { key: 'guia-geral', version: 1, profile: null, title: 'Primeiros passos no BOUT Business', description: 'O essencial para começar: menu, perfil, equipe e permissões, agenda, clientes, financeiro e o Painel Hoje do seu segmento.',
    lessons: [
      L('Conhecendo o menu e o Painel Hoje', 'O menu à esquerda (no celular, em "Menu") mostra só os módulos ativos da sua empresa. Cada perfil profissional abre no seu Painel Hoje, com as pendências do dia: toque em qualquer pendência para abrir o registro.\n\nPasso a passo:\n1. Abra o menu e veja os módulos ativos.\n2. Em Módulos, ative ou desative o que sua empresa usa.\n3. Volte ao Início e confira o Painel Hoje do seu segmento.'),
      L('Perfil da empresa e trabalho solo ou em equipe', 'Em Configurações › Perfil você escolhe a profissão (Barbeiro, Esteticista, Psicólogo, Dentista…) e se trabalha sozinho ou em equipe. O perfil ajusta o menu, os nomes (ex.: "Pacientes", "Tutores") e as categorias do financeiro, mas nunca dá permissão: quem pode o quê é definido pela função de cada pessoa.'),
      L('Equipe, funções e permissões', 'Em Configurações › Equipe convide as pessoas e escolha a função: Proprietário, Gestor, Recepção, Profissional, Financeiro… Cada função tem permissões próprias, aplicadas no servidor: a recepção não abre prontuário, o financeiro só vê lançamentos.\n\nDica: ligue cada profissional à agenda (Agenda › Profissionais › usuário) para ele ver os próprios atendimentos.'),
      L('Agenda e clientes', 'Na Agenda crie profissionais, serviços (duração e preço) e horários. Agende em um toque, repita semanalmente, remarque arrastando ou editando. Cada agendamento fica no histórico do cliente em Clientes.'),
      L('Financeiro do dia a dia', 'No Financeiro lance contas a receber e a pagar, confirme recebimentos e acompanhe o caixa. Os módulos de segmento (Clínica, Barbearia, Estética, Pet…) lançam as cobranças aqui automaticamente, uma vez só por atendimento.'),
    ] },
  { key: 'guia-barbeiro', version: 1, profile: 'barbearia', title: 'BOUT para Barbeiros', description: 'Fila do dia, comandas, comissões, clube de assinatura e clientes que sumiram, no BOUT Barbearia.',
    lessons: [
      L('Fila de hoje', 'Barbearia › Fila de hoje é o seu Painel Hoje: quem está agendado, quem chegou e quem está na cadeira de cada barbeiro. Chame o próximo cliente pela fila; se dois barbeiros chamarem ao mesmo tempo, o sistema avisa quem chamou primeiro.'),
      L('Comandas: serviços e produtos', 'Abra a comanda do cliente, inclua serviços e produtos e feche no pagamento. O valor vai para o Financeiro e a comissão de cada barbeiro é calculada na hora.'),
      L('Clube de assinatura', 'Em Barbearia › Clube crie planos (ex.: cortes ilimitados no mês) e assine clientes. O benefício vale por ciclo: o sistema mostra o que já foi usado e o que ainda resta.'),
      L('Comissões e indicadores', 'Em Comissões veja quanto cada barbeiro tem a receber no período. Em Indicadores acompanhe atendimentos, ticket médio e ocupação. (Só para quem tem permissão de financeiro.)'),
      L('Clientes sumidos', 'A aba Clientes sumidos lista quem não volta há mais tempo que o normal. Toque no cliente para chamar no WhatsApp e reagendar.'),
    ] },
  { key: 'guia-esteticista', version: 1, profile: 'estetica', title: 'BOUT para Esteticistas', description: 'Avaliação, pacotes de sessões, agenda de salas e equipamentos e indicadores no BOUT Estética.',
    lessons: [
      L('Painel Hoje da estética', 'Estética › Hoje mostra os atendimentos do dia, pacotes perto do fim e pendências. Cada item abre o cliente ou o pacote correspondente.'),
      L('Avaliação do cliente', 'Em Avaliações registre a avaliação antes do procedimento (queixa, contraindicações, fotos). As fotos ficam protegidas e cada visualização é registrada.'),
      L('Pacotes de sessões', 'Em Pacotes venda um pacote (ex.: 10 sessões), cobre à vista ou parcelado e acompanhe as sessões usadas e restantes. Cada sessão realizada desconta uma vez só.'),
      L('Agenda de salas e equipamentos', 'Agenda de salas mostra cada sala e equipamento. Se a sala ou o equipamento estiver ocupado, o sistema sugere horários e alternativas livres.'),
      L('Importação e indicadores', 'Vindo de outro sistema? Use Importação para trazer clientes, pacotes e pagamentos, com conferência de cada item. Em Indicadores acompanhe receita, ocupação e retenção.'),
    ] },
  { key: 'guia-personal', version: 1, profile: 'personal', title: 'BOUT para Personal Trainers', description: 'Alunos, fichas de treino publicadas, link do aluno e execuções no BOUT Personal.',
    lessons: [
      L('Painel Hoje do personal', 'Personal › Hoje mostra os treinos previstos do dia e quem treinou. Toque no aluno para abrir a ficha.'),
      L('Alunos e fichas de treino', 'Em Alunos cadastre o aluno com o objetivo e monte a ficha (Treino A, B…) com exercícios, séries, repetições, carga e descanso. Publique a ficha: o aluno passa a ver a versão publicada.'),
      L('Link do aluno', 'Gere o link do aluno e envie pelo WhatsApp. Ele vê a ficha publicada, registra cada série e conclui o treino. Sem internet, a série fica guardada no celular e é enviada quando a conexão volta, sem duplicar.'),
      L('Execuções e indicadores', 'Em Execuções acompanhe o que cada aluno realmente fez (carga, repetições, observações). Em Indicadores veja frequência e evolução.'),
    ] },
  { key: 'guia-fisioterapeuta', version: 1, profile: 'fisioterapia', title: 'BOUT para Fisioterapeutas', description: 'Plano de sessões com objetivo funcional, evolução assinada, reavaliação, parcelas e importação do histórico na Clínica.',
    lessons: [
      L('Painel Hoje e indicador de reavaliação', 'Clínica › Hoje mostra as sessões do dia, as evoluções pendentes (sessão realizada sem registro) e as reavaliações vencidas. O indicador "Planos com reavaliação vencida" compara os planos com reavaliação atrasada com os planos ativos; sem plano ativo aparece "sem base no período".'),
      L('Venda do plano de sessões em parcelas', 'Na ficha do paciente (Clínica › Pacientes) o financeiro vende o pacote (ex.: 10 sessões) e escolhe as parcelas: um lançamento por mês, confirmado depois no Financeiro, sem acesso ao prontuário.'),
      L('Objetivo funcional e reavaliação', 'No prontuário, em "Plano de sessões", defina o objetivo funcional e o intervalo de reavaliação. Ao registrar uma avaliação ou reavaliação, a próxima data é recalculada sozinha.'),
      L('Registrar a evolução', 'Recepção marca a presença em "A registrar". No prontuário, registre a evolução da sessão (tipo Avaliação, Evolução ou Reavaliação) e assine. Assinado não muda: correções entram como adendo.'),
      L('Exportar e importar o histórico', 'No prontuário use "Exportar evolução" (arquivo com manifesto e contagens) e "Importar histórico" para trazer registros de outro sistema com autor original, ordem e anexos. Importar de novo não duplica.'),
    ] },
  { key: 'guia-psicologo', version: 1, profile: 'psicologia', title: 'BOUT para Psicólogos', description: 'Série semanal, presença, honorários e recibo, anotação restrita e PDF das sessões na Clínica.',
    lessons: [
      L('Série semanal na agenda', 'Na Agenda crie o horário fixo do paciente com repetição semanal. Para remarcar só uma semana, edite apenas aquele agendamento: as próximas semanas continuam iguais.'),
      L('Presença e honorários', 'A recepção registra presença ou falta em Clínica › A registrar. O financeiro lança os honorários da sessão na ficha do paciente (Sessões › Lançar honorários) ou acompanha tudo em Clínica › Honorários.'),
      L('Responsável financeiro e recibo', 'Na ficha do paciente informe o valor por sessão e o responsável financeiro (ex.: pais de paciente menor). Depois do pagamento confirmado, baixe o recibo em PDF em nome do responsável, sem nenhum conteúdo clínico. O relatório CSV traz valor e data, também sem conteúdo clínico.'),
      L('Anotação restrita', 'Ao registrar o atendimento, marque "Anotação restrita": só você lê. Ela não aparece para a visão geral do prontuário, na cobrança, no recibo nem nos lembretes.'),
      L('PDF das sessões e indicador de faltas', 'No prontuário use "PDF das sessões": escolha o intervalo e confira a prévia (número de sessões, páginas, primeira e última linha de cada sessão) antes de emitir. No Painel Hoje acompanhe "Faltas ÷ sessões previstas" e toque para ver as faltas.'),
    ] },
  { key: 'guia-dentista', version: 1, profile: 'odontologia', title: 'BOUT para Dentistas', description: 'Odontograma, plano de tratamento com orçamento versionado, aceite por item, agenda e exportação na Clínica.',
    lessons: [
      L('Odontograma', 'Clínica › Odontograma: escolha o paciente, toque no dente e marque as faces (oclusal, mesial, distal, vestibular, lingual) ou o dente inteiro, com a condição. Alterne entre dentição permanente e decídua.'),
      L('Plano de tratamento e orçamento', 'Em Planos de tratamento monte o plano a partir dos achados (procedimento e valor por dente/face). "Apresentar ao paciente" fixa a versão; mudar depois cria a versão seguinte e a anterior fica no histórico.'),
      L('Aceite por item e agenda', 'O paciente aprova item a item ("Registrar aceite", com o nome de quem aceitou). Só os itens aprovados podem ser agendados em "Agendar aprovados"; ao concluir, o procedimento fica ligado ao dente e o achado passa a tratado.'),
      L('Exportar e validar antes de migrar', 'No Odontograma use "Exportar" (odontograma, histórico, anexos, manifesto e contagens) e "Validar arquivo" para conferir paciente, contagens e anexos antes de migrar.'),
      L('Painel Hoje e indicador', 'O Painel Hoje mostra a cadeira do dia, aprovações pendentes e procedimentos em aberto. O indicador "Valor aprovado ÷ valor proposto" usa os orçamentos apresentados no período.'),
    ] },
  { key: 'guia-medico', version: 1, profile: 'clinica', title: 'BOUT para Médicos de consultório', description: 'Recepção com check-in e fila, atendimento com rascunho protegido, retorno, espera e importação de agenda na Clínica.',
    lessons: [
      L('Recepção: check-in e fila', 'Clínica › Recepção: toque em "Chegou" no paciente agendado (com a modalidade) ou registre uma chegada sem agendamento. A fila mostra a espera de cada um, sem conteúdo clínico.'),
      L('Abrir o atendimento', 'Em Clínica › Atendimentos (ou no Painel Hoje) toque em "Abrir atendimento": o início é registrado e o histórico do paciente aparece no topo.'),
      L('Rascunho protegido', 'O registro é salvo sozinho a cada alteração e mostra o horário do último salvamento. Se a internet cair, aparece "Sem conexão" e o sistema tenta de novo; recarregar a página recupera o rascunho. Se outra janela salvou depois, você escolhe qual texto continua.'),
      L('Concluir e marcar retorno', '"Concluir consulta" assina o registro, cria a sessão para cobrança e o retorno (em dias). Repetir o clique não duplica nada.'),
      L('Importar agenda e conferir por dia', 'Em Recepção › Importar agenda envie o arquivo (CSV ou JSON). A conferência por dia mostra o que veio no arquivo, o que entrou e o que está na agenda; corrija e tente de novo as linhas com erro.'),
    ] },
  { key: 'guia-nutricionista', version: 1, profile: 'nutricao', title: 'BOUT para Nutricionistas', description: 'Avaliações com medidas, plano alimentar versionado, PDF conferido, link do paciente e entrega na Clínica.',
    lessons: [
      L('Avaliação com medidas', 'Clínica › Avaliações: escolha o paciente e registre peso, altura, cintura e outras medidas com unidade e data. Cada medida guarda quem registrou.'),
      L('Plano alimentar e versões', 'Em Planos alimentares crie o plano por dia, com refeições, alimentos e porções (um por linha: alimento | porção) e substituições. Use "Completar a semana" e "Copiar dia" para ganhar tempo. O rascunho não aparece para o paciente.'),
      L('Conferir o PDF e liberar', '"Conferir PDF" procura cada dia, refeição, alimento e substituição no PDF gerado. "Liberar ao paciente" publica a versão: a anterior fica no histórico profissional.'),
      L('Link do paciente e entrega', 'O link do paciente mostra só a versão liberada e baixa o PDF. A entrega vai pelo WhatsApp conectado ou fica como envio manual; se falhar, "Tentar de novo" envia a mesma versão, sem publicar outra.'),
      L('Painel Hoje e retornos', 'O Painel Hoje mostra avaliações do dia, planos aguardando liberação, entregas pendentes e retornos. O indicador compara pacientes com retorno realizado e com retorno previsto.'),
    ] },
  { key: 'guia-veterinario', version: 1, profile: 'veterinaria', title: 'BOUT para Veterinários', description: 'Tutores e pets, check-in, prontuário animal com rascunho protegido, vacinas, retornos, exportação e link do tutor no BOUT Pet.',
    lessons: [
      L('Tutores e pets', 'Pet › Tutores e pets: cadastre o tutor e cada animal. Cada pet tem identidade e histórico próprios, mesmo com o mesmo tutor. Informe o identificador (microchip ou registro) no prontuário.'),
      L('Check-in e atendimento', 'O atendente agenda e marca "Chegou" em Pet › Atendimentos. No Painel Hoje o veterinário toca em "Atender" e abre o registro já ligado ao pet certo.'),
      L('Prontuário animal e rascunho', 'Pet › Prontuário animal mostra a linha do tempo do animal (consultas, peso, vacinas, anexos). O registro salva sozinho, avisa se a conexão cair e nunca mistura o texto de um animal com o de outro.'),
      L('Assinar, vacinas e retorno', 'Ao assinar, informe a vacina aplicada e a próxima dose: ela entra na carteira e gera o lembrete só daquele animal. Programe o retorno em dias e, se quiser, libere o documento ao tutor.'),
      L('Exportação e link do tutor', '"Exportar" gera o prontuário do animal com eventos, anexos e contagens. O "Link do tutor" mostra a carteira de vacinas e só os documentos liberados de cada pet.'),
    ] },
];
module.exports = { GUIDES };
