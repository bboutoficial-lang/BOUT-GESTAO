// Busca de endereço pelo CEP: digitou os 8 números, o servidor consulta (ViaCEP/BrasilAPI) e o formulário é preenchido.
import { get } from './api.js';
import { toast } from './ui.js';

export const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
export const fmtCep = v => { const d = String(v ?? '').replace(/\D/g, '').slice(0, 8); return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d; };

// Liga a máscara e a busca a um campo de CEP. onFound recebe { zip, street, district, city, state }.
export function bindCep(input, onFound) {
  if (!input) return;
  let last = String(input.value || '').replace(/\D/g, ''), ctl;
  input.setAttribute('inputmode', 'numeric'); input.setAttribute('autocomplete', 'postal-code'); input.maxLength = 9;
  input.value = fmtCep(input.value);
  const run = async () => {
    const d = input.value.replace(/\D/g, '');
    if (d.length !== 8 || d === last) return;
    last = d; ctl && ctl.abort(); ctl = new AbortController();
    input.setAttribute('aria-busy', 'true');
    try { onFound(await get('/cep/' + d, { signal: ctl.signal })); }
    catch (e) { if (e.name !== 'AbortError') { last = ''; toast(e.status === 404 ? 'CEP não encontrado. Confira o número ou preencha o endereço à mão.' : e.message, { tone: 'error' }); } }
    finally { input.removeAttribute('aria-busy'); }
  };
  input.addEventListener('input', () => { const p = input.selectionStart === input.value.length; input.value = fmtCep(input.value); if (p) input.setSelectionRange(input.value.length, input.value.length); run(); });
  input.addEventListener('blur', run);
}

// Campos de endereço para formulários .form-grid (pares de duas colunas, sem buracos)
export const addressFields = (c = {}, ro = '', esc) => `
  <label class="field"><span>CEP</span><input class="input" name="zip" value="${esc(fmtCep(c.zip))}" placeholder="00000-000" ${ro}></label>
  <label class="field"><span>Número</span><input class="input" name="number" value="${esc(c.number)}" maxlength="20" ${ro}></label>
  <label class="field full"><span>Rua</span><input class="input" name="street" value="${esc(c.street)}" maxlength="160" autocomplete="address-line1" ${ro}></label>
  <label class="field"><span>Complemento</span><input class="input" name="complement" value="${esc(c.complement)}" maxlength="80" placeholder="Apto, bloco, sala" ${ro}></label>
  <label class="field"><span>Bairro</span><input class="input" name="district" value="${esc(c.district)}" maxlength="80" ${ro}></label>
  <label class="field"><span>Cidade</span><input class="input" name="city" value="${esc(c.city)}" maxlength="80" autocomplete="address-level2" ${ro}></label>
  <label class="field"><span>UF</span><select class="select" name="state" ${ro}><option value="">—</option>${UFS.map(u => `<option ${u === c.state ? 'selected' : ''}>${u}</option>`).join('')}</select></label>`;

// Preenche rua, bairro, cidade e UF e leva o cursor ao número
export function bindAddressForm(form) {
  bindCep(form.zip, a => {
    for (const k of ['street', 'district', 'city', 'state']) if (a[k] && form[k]) form[k].value = a[k];
    if (form.number) form.number.focus();
  });
}
