'use strict';
// Adaptador do gateway Asaas (API v3). Só HTTP nativo; nenhum dado de cartão passa pelo BOUT Business:
// o pagador escolhe Pix, boleto ou cartão na página de pagamento do próprio Asaas (invoiceUrl).
// Docs: https://docs.asaas.com

const BASES = { sandbox: 'https://api-sandbox.asaas.com/v3', production: 'https://api.asaas.com/v3' };
const base = () => (process.env.ASAAS_BASE_URL || BASES[process.env.ASAAS_ENV === 'production' ? 'production' : 'sandbox']).replace(/\/$/, '');
const configured = () => !!process.env.ASAAS_API_KEY;
const environment = () => (process.env.ASAAS_ENV === 'production' ? 'production' : 'sandbox');

class GatewayError extends Error {}

async function call(method, path, body) {
  if (!configured()) throw new GatewayError('Pagamentos não configurados neste servidor');
  let r;
  try {
    r = await fetch(base() + path, {
      method,
      headers: { access_token: process.env.ASAAS_API_KEY, 'content-type': 'application/json', accept: 'application/json', 'user-agent': 'BOUT Business' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) { throw new GatewayError('Não foi possível falar com o Asaas agora. Tente de novo em instantes.'); }
  const txt = await r.text();
  let data = {}; try { data = txt ? JSON.parse(txt) : {}; } catch (_) {}
  if (!r.ok) {
    const msg = (data.errors && data.errors.map(e => e.description).join('; ')) || `Asaas respondeu ${r.status}`;
    console.error('[asaas]', method, path, r.status, msg);
    throw new GatewayError(msg);
  }
  return data;
}

const reais = cents => Math.round(cents) / 100;

module.exports = {
  name: 'asaas', configured, environment, GatewayError,
  createCustomer: p => call('POST', '/customers', { name: p.legal_name, cpfCnpj: p.cpf_cnpj, email: p.email, mobilePhone: p.phone || undefined, externalReference: p.company_id }),
  updateCustomer: (id, p) => call('PUT', `/customers/${id}`, { name: p.legal_name, cpfCnpj: p.cpf_cnpj, email: p.email, mobilePhone: p.phone || undefined }),
  // Assinatura mensal: o pagador escolhe a forma de pagamento (UNDEFINED) em cada fatura
  createSubscription: ({ customer, cents, dueDate, description, ref }) => call('POST', '/subscriptions', { customer, billingType: 'UNDEFINED', value: reais(cents), nextDueDate: dueDate, cycle: 'MONTHLY', description, externalReference: ref }),
  updateSubscription: (id, { cents, description }) => call('PUT', `/subscriptions/${id}`, { value: reais(cents), description, updatePendingPayments: true }),
  cancelSubscription: id => call('DELETE', `/subscriptions/${id}`),
  subscriptionPayments: id => call('GET', `/subscriptions/${id}/payments`),
  // Cobrança única
  createPayment: ({ customer, cents, dueDate, description, ref }) => call('POST', '/payments', { customer, billingType: 'UNDEFINED', value: reais(cents), dueDate, description, externalReference: ref }),
  getPayment: id => call('GET', `/payments/${id}`),
};
