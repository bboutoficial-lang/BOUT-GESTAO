// Central de ajuda: atalhos e perguntas frequentes sobre o que já está disponível.
import { esc, icon } from '../ui.js';

const FAQ = [
  ['Como convido alguém da equipe?', 'Em Configurações › Equipe e convites, clique em Convidar, informe o e-mail e a função. Se o envio de e-mails não estiver configurado no servidor, copie o link gerado e envie para a pessoa. O convite vale por 7 dias.'],
  ['O que acontece quando desativo um módulo?', 'A aba, os atalhos e os indicadores do módulo somem para toda a empresa, mas nenhum dado é apagado. Ao reativar, tudo volta como estava. Módulos que dependem de outro precisam ser desativados antes.'],
  ['Por que não vejo algumas páginas?', 'O acesso depende de três coisas ao mesmo tempo: o plano contratado, o módulo estar ativo na empresa e a sua função (ou permissões individuais) liberar aquela ação.'],
  ['Como mudo as cores e o logo?', 'Em Configurações › Aparência e identidade. Escolha um tema pronto ou altere as cores; a prévia mostra o resultado antes de salvar. O sistema avisa quando o contraste fica difícil de ler.'],
  ['Trabalho em mais de uma empresa. Como troco?', 'Clique no nome da empresa no topo do menu lateral e escolha outra. Os dados de cada empresa ficam totalmente separados.'],
  ['Como protejo minha conta?', 'Ative a verificação em duas etapas em Senha e segurança. Ao entrar, além da senha, o sistema pede um código gerado no celular.'],
  ['Os números do dashboard são reais?', 'Sim. Todos os indicadores são calculados a partir do que foi cadastrado. Quando não há dados suficientes, ou o módulo responsável ainda não existe, o card mostra um estado vazio em vez de inventar valores.'],
];

export default async function render({ root }) {
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  root.innerHTML = `<div class="ph"><div><h2>Central de ajuda</h2><p>Atalhos e respostas sobre o BOUT Business.</p></div><a class="btn secondary" href="#/conheca-a-bout">${icon('info')}Conheça a BOUT</a></div>
    <div class="grid" style="grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);align-items:start" id="hg">
      <section class="card"><div class="card-h">${icon('help-circle')}<h3>Perguntas frequentes</h3></div>
        ${FAQ.map(([q, a]) => `<details style="border-bottom:1px solid var(--border);padding:12px 0"><summary style="cursor:pointer;font-weight:550">${esc(q)}</summary><p class="muted" style="margin-top:8px">${esc(a)}</p></details>`).join('')}</section>
      <div class="stack">
        <section class="card"><div class="card-h">${icon('zap')}<h3>Atalhos</h3></div>
          <div class="list"><div><span class="t1">Buscar e ir para qualquer página</span><kbd>${mac ? '⌘' : 'Ctrl'} K</kbd></div><div><span class="t1">Navegar nos resultados</span><kbd>↑ ↓</kbd></div><div><span class="t1">Abrir resultado</span><kbd>Enter</kbd></div><div><span class="t1">Fechar janelas</span><kbd>Esc</kbd></div></div></section>
        <section class="card"><div class="card-h">${icon('monitor')}<h3>Instalar como aplicativo</h3></div>
          <p class="hint">Computador (Chrome ou Edge): ícone de instalar na barra de endereço. Android: menu ⋮ › Instalar app. iPhone: Safari › Compartilhar › Adicionar à Tela de Início.</p></section>
        <section class="card"><div class="card-h">${icon('mail')}<h3>Suporte</h3></div>
          <p class="hint">A abertura de chamados pelo aplicativo chega com a Central de suporte. Enquanto isso, fale com o seu consultor BOUT.</p></section>
      </div></div>`;
  if (matchMedia('(max-width: 900px)').matches) root.querySelector('#hg').style.gridTemplateColumns = 'minmax(0,1fr)';
}
