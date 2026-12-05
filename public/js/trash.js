// Excluir de vez um item arquivado (ao lado de "Restaurar"). O servidor só exclui o que não tem histórico ligado;
// se tiver, o item continua arquivado e a mensagem diz onde ele é usado.
import { post } from './api.js';
import { esc, icon, toast, toastError, confirmDialog } from './ui.js';

// Botão pequeno (ícone) para linhas de lista: data-del="entidade|id|nome"
export const delBtn = (entity, id, name) => `<button class="icon-btn" type="button" data-del="${esc(entity)}|${esc(id)}|${esc(name || '')}" aria-label="Excluir ${esc(name || '')}" title="Excluir de vez" style="color:var(--destructive)">${icon('trash')}</button>`;
// Botão com texto para rodapés de detalhe
export const delBtnText = (entity, id, name) => `<button class="btn danger-ghost" type="button" data-del="${esc(entity)}|${esc(id)}|${esc(name || '')}">${icon('trash')}Excluir</button>`;

export async function deleteForever(entity, id, name) {
  const ok = await confirmDialog({ title: `Excluir ${name ? '"' + name + '"' : 'item'}?`, message: 'Sai de vez do sistema e não dá para desfazer. Se ele tiver histórico ligado (vendas, agendamentos, lançamentos), a exclusão é recusada e ele continua arquivado.', confirm: 'Excluir de vez', tone: 'danger' });
  if (!ok) return false;
  try { await post(`/trash/${entity}/${id}/delete`, {}); toast('Excluído', { tone: 'success' }); return true; }
  catch (x) { toastError(x); return false; }
}
// Liga todos os [data-del] dentro de el; after() roda depois de excluir. Pode ser chamado a cada desenho da tela:
// liga uma vez só e usa o after mais recente.
export function bindDelete(el, after) {
  el._delAfter = after; if (el._delBound) return; el._delBound = true;
  el.addEventListener('click', async e => {
    const b = e.target.closest('[data-del]'); if (!b || !el.contains(b)) return;
    e.preventDefault(); e.stopPropagation();
    const [entity, id, name] = b.dataset.del.split('|');
    if (await deleteForever(entity, id, name)) el._delAfter && el._delAfter();
  }, true);
}
// Ação em massa para listas no padrão (só nos arquivados)
export const bulkDelete = (entity, word = 'item') => ({ label: 'Excluir de vez', icon: 'trash', tone: 'danger', when: r => !!r.archived_at,
  confirm: n => `Excluir de vez ${n} ${word}${n === 1 ? '' : 's'} arquivado${n === 1 ? '' : 's'}? Não dá para desfazer. Os que têm histórico ligado continuam arquivados.`,
  run: async ids => { const r = await post(`/trash/${entity}/bulk-delete`, { ids }); return `${r.done} excluído${r.done === 1 ? '' : 's'}${r.skipped.length ? ` · ${r.skipped.length} continua${r.skipped.length === 1 ? '' : 'm'} arquivado${r.skipped.length === 1 ? '' : 's'} (${r.skipped[0].reason})` : ''}`; } });
