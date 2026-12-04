'use strict';
// Funcionário IA no WhatsApp: configuração, atendimento com ferramentas (marca horário e resolve), passa para a equipe,
// pessoa assume, follow-up, modelos da Meta, lembretes e cobranças pela rotina sem repetir, teste simulado,
// falha da IA sem gastar crédito e isolamento. WhatsApp (Graph API) e Anthropic são servidores falsos locais.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const { startServer, client } = require('./helpers');

const TOKEN = 'EAAG' + 'x'.repeat(40), SECRET = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6', WABA = '998877665';
const G = { sent: [], tpls: [], status: {} }, AI = { calls: [], svc: null, day: null };
let S, GS, AS, own, other, SVC, RES;

function listen(handler) { return new Promise(res => { const s = http.createServer(handler); s.listen(0, () => res(s)); s.unref(); }); }
const body = req => new Promise(r => { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => r(b)); });
async function graph(req, r) {
  const b = await body(req); r.setHeader('content-type', 'application/json');
  if (req.headers.authorization !== 'Bearer ' + TOKEN) { r.statusCode = 401; return r.end(JSON.stringify({ error: { message: 'Invalid OAuth access token' } })); }
  if (req.method === 'GET' && /^\/1234567890\?/.test(req.url)) return r.end(JSON.stringify({ verified_name: 'Studio Teste', display_phone_number: '+55 11 99999-0000' }));
  if (req.method === 'POST' && req.url === '/1234567890/messages') { G.sent.push(JSON.parse(b)); return r.end(JSON.stringify({ messages: [{ id: 'wamid.OUT' + G.sent.length }] })); }
  if (req.method === 'POST' && req.url === `/${WABA}/subscribed_apps`) { G.subs = (G.subs || 0) + 1; return r.end(JSON.stringify({ success: true })); }
  if (req.method === 'POST' && req.url === `/${WABA}/message_templates`) { G.tpls.push(JSON.parse(b)); return r.end(JSON.stringify({ id: 'tp' + G.tpls.length, status: 'PENDING' })); }
  if (req.method === 'GET' && req.url.startsWith(`/${WABA}/message_templates?`)) return r.end(JSON.stringify({ data: G.tpls.map(t => ({ name: t.name, language: t.language, status: G.status[t.name] || 'PENDING' })) }));
  r.statusCode = 404; r.end(JSON.stringify({ error: { message: 'not found' } }));
}
// IA falsa com roteiro pelo texto do cliente e pelo número de rodadas de ferramenta
async function anthropic(req, r) {
  const b = JSON.parse(await body(req)); AI.calls.push(b);
  const json = (code, o) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
  let i = b.messages.length - 1; while (i >= 0 && !(b.messages[i].role === 'user' && typeof b.messages[i].content === 'string')) i--;
  const text = i >= 0 ? b.messages[i].content : '', rounds = b.messages.slice(i + 1).filter(m => m.role === 'user').length;
  const usage = { input_tokens: 300, output_tokens: 40 };
  const tool = (name, input) => json(200, { stop_reason: 'tool_use', usage, content: [{ type: 'tool_use', id: 'tu' + AI.calls.length, name, input }] });
  const say = t => json(200, { stop_reason: 'end_turn', usage, content: [{ type: 'text', text: t }] });
  if (/falha/.test(text)) return json(500, { error: { message: 'overloaded' } });
  if (/devagar/.test(text)) { await new Promise(x => setTimeout(x, 900)); return say('Respondendo a primeira.'); }
  if (/remarcar/i.test(text)) {
    if (rounds === 0) return tool('meus_agendamentos', {});
    if (rounds === 1) { const ag = JSON.parse(b.messages[b.messages.length - 1].content[0].content).agendamentos; return tool('remarcar_agendamento', { agendamento_id: ag[0].id, data: AI.day, hora: '11:00' }); }
    if (rounds === 2) { AI.resched = JSON.parse(b.messages[b.messages.length - 1].content[0].content); return say('Remarcado para as 11:00!'); }
  }
  if (/marcar/i.test(text)) return rounds === 0 ? tool('marcar_horario', { servico_id: AI.svc, data: AI.day, hora: '10:00', nome_cliente: 'Ana Souza' })
    : rounds === 1 ? tool('encerrar_atendimento', { resumo: `Corte em ${AI.day} às 10:00, R$ 50,00` }) : say('Prontinho, Ana! Seu horário está marcado.');
  if (/pessoa/i.test(text)) return rounds === 0 ? tool('passar_para_equipe', { motivo: 'Cliente pediu uma pessoa' }) : say('Vou chamar alguém da equipe para te ajudar.');
  if (/menu/i.test(text)) return rounds === 0 ? tool('mostrar_opcoes', { pergunta: 'Como posso te ajudar?', opcoes: ['Agendar apresentação', 'Planos e preços', 'Falar com uma pessoa'] }) : say('Olá! Sou a Bia, assistente virtual.');
  if (/texto junto/i.test(text)) return rounds === 0 ? json(200, { stop_reason: 'tool_use', usage, content: [{ type: 'text', text: 'Temos 3 planos.' }, { type: 'tool_use', id: 'tu' + AI.calls.length, name: 'mostrar_opcoes', input: { pergunta: 'Qual quer ver?', opcoes: ['Start', 'Growth'] } }] }) : say('');
  if (/só opções/i.test(text)) return rounds === 0 ? tool('mostrar_opcoes', { pergunta: 'Como posso te ajudar?', opcoes: ['Agendar', 'Preços'] }) : say('');
  if (/horários\?/i.test(text)) return rounds === 0 ? tool('mostrar_opcoes', { pergunta: 'Qual fica melhor?', opcoes: ['Sex 04/12 às 08:30', 'Sex 04/12 às 09:00', 'Sex 04/12 às 09:30', 'Seg 07/12 às 10:00', 'Apresentação completa do sistema com a equipe'] }) : say('Tenho estes horários livres.');
  if (/pensar/i.test(text)) return rounds === 0 ? tool('agendar_retorno', { dias: 2, assunto: 'o corte' }) : say('Combinado! Te chamo em dois dias.');
  return say('Olá! Sou a Bia, assistente virtual.');
}
const hook = async (from, id, text, name) => {
  const msg = typeof text === 'string' ? { type: 'text', text: { body: text } } : text;
  const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: '1234567890' },
    contacts: [{ wa_id: from, profile: { name } }], messages: [{ from, id, timestamp: String(Math.floor(Date.now() / 1000)), ...msg }] } }] }] });
  const r = await fetch(S.base + '/api/public/inbox/whatsapp', { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=' + crypto.createHmac('sha256', SECRET).update(raw).digest('hex') }, body: raw });
  assert.equal(r.status, 200);
};
async function waitFor(fn, ms = 10000) { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('tempo esgotado'); await new Promise(r => setTimeout(r, 100)); } }
const convOf = async phone => { const r = (await own.get('/inbox/conversations?status=all&q=' + phone)).data.rows; return r[0] ? (await own.get('/inbox/conversations/' + r[0].id)).data : null; };
const aiMsgs = d => d.messages.filter(m => m.by_ai);
const textsTo = phone => G.sent.filter(m => m.to === phone);
const localDay = n => new Date(Date.now() - 3 * 36e5 + n * 864e5).toISOString().slice(0, 10);

before(async () => {
  GS = await listen(graph); AS = await listen(anthropic);
  S = await startServer({ ALLOW_SIGNUP: '1', DEFAULT_PLAN: 'growth', WA_GRAPH_URL: `http://localhost:${GS.address().port}`, WA_VERIFY_TOKEN: 'v',
    ANTHROPIC_API_KEY: 'chave-ia-teste', ANTHROPIC_BASE_URL: `http://localhost:${AS.address().port}`, AGENT_DELAY_MS: '0' });
  own = client(S.base); await own.post('/api/auth/signup', { name: 'Dona', email: 'dona@ag.com', password: 'SenhaSegura123', companyName: 'Studio AG', remember: true });
  other = client(S.base); await other.post('/api/auth/signup', { name: 'Outro', email: 'outro@ag.com', password: 'SenhaSegura123', companyName: 'Outra AG', remember: true });
  for (const k of ['inbox', 'schedule', 'finance']) assert.equal((await own.post(`/modules/${k}/toggle`, { enabled: true, withDependencies: true })).status, 200, k);
  await other.post('/modules/inbox/toggle', { enabled: true, withDependencies: true });
  assert.equal((await own.post('/inbox/channels', { name: 'Studio', phone_number_id: '1234567890', waba_id: WABA, access_token: TOKEN, app_secret: SECRET })).status, 200);
  assert.equal(G.subs, 1, 'liga o recebimento de mensagens da conta (subscribed_apps)');
  RES = (await own.get('/schedule/setup')).data.resources.find(r => r.kind === 'professional').id;
  SVC = (await own.post('/schedule/services', { name: 'Corte', duration_min: 30, price_cents: 5000 })).data.id;
  let d = 1; while (new Date(localDay(d) + 'T12:00:00Z').getUTCDay() === 0) d++;
  AI.svc = SVC; AI.day = localDay(d);
});
after(() => { S && S.stop(); GS && GS.close(); AS && AS.close(); });

test('configurar: validações, exige WhatsApp conectado e guarda o WhatsApp do dono', async () => {
  const g = (await own.get('/agent')).data;
  assert.equal(g.settings.enabled, 0); assert.equal(g.configured, true); assert.equal(g.channel.waba, true); assert.equal(g.templates.length, 4);
  assert.equal((await own.put('/agent/settings', { charge_reminders: true })).status, 400, 'lembrar pagamento exige "como pagar"');
  assert.equal((await own.put('/agent/settings', { name: 'B' })).status, 400);
  assert.equal((await other.put('/agent/settings', { enabled: true })).status, 409, 'sem WhatsApp conectado');
  const r = await own.put('/agent/settings', { enabled: true, name: 'Bia', tone: 'friendly', knowledge: 'Endereço: Rua A, 100. Estacionamento grátis.', payment_info: 'Pix: 11999990000',
    owner_phone: '(11) 98888-0000', report_hour: 6, reminder_hours: 72, charge_reminders: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await own.get('/agent')).data.settings.owner_phone, '5511988880000');
});

test('cliente pede horário: a IA marca na agenda, manda o resumo, resolve e gasta 1 crédito', async () => {
  const before = (await own.get('/agent')).data.credits.used;
  await hook('5511977776666', 'wamid.A1', 'Oi, quero marcar um corte', 'Ana');
  const d = await waitFor(async () => { const x = await convOf('5511977776666'); return x && x.conversation.status === 'resolved' && x; });
  const out = aiMsgs(d).map(m => m.body);
  assert.ok(out.some(t => t.includes('Prontinho')), 'resposta enviada'); assert.ok(out.some(t => t.includes('Resumo do atendimento')), 'resumo ao cliente');
  assert.ok(textsTo('5511977776666').length >= 2, 'saiu pelo WhatsApp');
  assert.ok(d.conversation.customer_id, 'conversa ligada ao cliente criado');
  const A = (await own.get('/agent')).data;
  assert.equal(A.today.booked, 1); assert.equal(A.credits.used, before + 1, '1 crédito pela conversa');
  const ap = (await own.get(`/schedule/appointments?from=${AI.day}&to=${AI.day}`)).data;
  assert.ok(JSON.stringify(ap).includes(`${AI.day}T10:00`), 'horário está na agenda');
  const sys = AI.calls[AI.calls.length - 1];
  assert.match(sys.system, /Bia/); assert.match(sys.system, /Rua A, 100/); assert.ok(sys.tools.some(t => t.name === 'marcar_horario'));
  assert.match(sys.system, /pedir a agenda[^\n]*não pergunte o dia/, 'pedido de agenda: já manda os próximos horários livres');
  assert.ok((await own.get('/notifications')).data.some(n => n.title.includes('funcionário IA')), 'profissional avisado');
});

test('memória: na mensagem seguinte a IA recebe a conversa anterior e o registro do horário que ela marcou', async () => {
  const n = AI.calls.length;
  await hook('5511977776666', 'wamid.A2', 'obrigada!', 'Ana');
  await waitFor(() => AI.calls.length > n);
  const sent = JSON.stringify(AI.calls[AI.calls.length - 1].messages);
  assert.ok(sent.includes('Conversa anterior com este cliente'), 'fim da conversa anterior');
  assert.ok(sent.includes('quero marcar um corte'), 'lembra o pedido');
  assert.ok(sent.includes('[Registro do sistema: horário marcado: Ana Souza'), 'sabe que marcou');
  assert.ok(sent.includes('obrigada!'));
  assert.match(AI.calls[AI.calls.length - 1].system, /Registro do sistema/);
  await waitFor(async () => { const x = await convOf('5511977776666'); return x && aiMsgs(x).length >= 1 && x; });
});

test('questionário: menu configurável, opções em botões/lista no WhatsApp e resposta tocada volta inteira', async () => {
  assert.equal((await own.put('/agent/settings', { menu: Array.from({ length: 11 }, (_, i) => 'Opção ' + i).join('\n') })).status, 400, 'até 10 opções');
  assert.equal((await own.put('/agent/settings', { menu: 'Só uma' })).status, 400, 'pelo menos 2');
  assert.equal((await own.put('/agent/settings', { menu: 'Agendar\nUma opção comprida demais aqui' })).status, 400, 'até 24 letras');
  assert.equal((await own.put('/agent/settings', { menu: 'Agendar apresentação\r\n\r\n  Planos e preços \nFalar com uma pessoa' })).status, 200);
  assert.equal((await own.get('/agent')).data.settings.menu, 'Agendar apresentação\nPlanos e preços\nFalar com uma pessoa');
  const P = '5511900007777';
  await hook(P, 'wamid.Q1', 'Oi, quero ver o menu', 'Caio');
  const btn = await waitFor(() => textsTo(P).find(m => m.type === 'interactive'));
  assert.equal(btn.interactive.type, 'button'); assert.deepEqual(btn.interactive.action.buttons.map(b => b.reply.title), ['Agendar apresentação', 'Planos e preços', 'Falar com uma pessoa']);
  assert.match(btn.interactive.body.text, /^Olá! Sou a Bia, assistente virtual\.\n\nComo posso te ajudar\?$/);
  const sys = AI.calls[AI.calls.length - 1];
  assert.match(sys.system, /Menu de atendimento: "Agendar apresentação", "Planos e preços", "Falar com uma pessoa"/); assert.match(sys.system, /questionário, um passo por vez/);
  assert.ok(sys.tools.some(t => t.name === 'mostrar_opcoes'));
  const d = await waitFor(async () => { const x = await convOf(P); return x && aiMsgs(x).length && x; });
  assert.match(aiMsgs(d)[0].body, /Como posso te ajudar\?\n1\. Agendar apresentação\n2\. Planos e preços\n3\. Falar com uma pessoa$/, 'histórico guarda as opções oferecidas');
  // Mais de 3 opções (ou longas): lista; título abreviado e texto inteiro na descrição
  const n = textsTo(P).length;
  await hook(P, 'wamid.Q2', 'Agendar apresentação, quais horários?', 'Caio');
  const list = await waitFor(() => textsTo(P).slice(n).find(m => m.type === 'interactive'));
  assert.equal(list.interactive.type, 'list'); assert.equal(list.interactive.action.button, 'Ver opções');
  const rows = list.interactive.action.sections[0].rows; assert.equal(rows.length, 5);
  assert.ok(rows.every(r => r.title.length <= 24)); assert.equal(rows[4].description, 'Apresentação completa do sistema com a equipe'); assert.ok(rows[4].title.endsWith('…'));
  // Cliente toca na opção: chega o texto inteiro para a IA
  const c = AI.calls.length;
  await hook(P, 'wamid.Q3', { type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'op5', title: rows[4].title, description: rows[4].description } } }, 'Caio');
  await waitFor(() => AI.calls.length > c);
  assert.ok(JSON.stringify(AI.calls[c].messages).includes('Apresentação completa do sistema com a equipe'));
  await hook(P, 'wamid.Q4', { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'op1', title: 'Planos e preços' } } }, 'Caio');
  await waitFor(async () => { const x = await convOf(P); return x && x.messages.some(m => m.direction === 'in' && m.body === 'Planos e preços') && x; });
  // Testar sem risco devolve as opções para tocar
  const t = await own.post('/agent/test', { messages: [{ role: 'user', content: 'me mostra o menu' }] });
  assert.equal(t.status, 200); assert.deepEqual(t.data.options, ['Agendar apresentação', 'Planos e preços', 'Falar com uma pessoa']); assert.match(t.data.reply, /Como posso te ajudar\?$/);
  // IA manda só as opções na primeira resposta: a apresentação entra antes; depois, não
  const t1 = await own.post('/agent/test', { messages: [{ role: 'user', content: 'só opções' }] });
  assert.equal(t1.data.reply, 'Olá! Sou Bia, da Studio AG.\n\nComo posso te ajudar?');
  const t2 = await own.post('/agent/test', { messages: [{ role: 'user', content: 'oi' }, { role: 'assistant', content: 'Olá!' }, { role: 'user', content: 'só opções' }] });
  assert.equal(t2.data.reply, 'Como posso te ajudar?');
  // Texto escrito junto com a ferramenta não se perde
  const t3 = await own.post('/agent/test', { messages: [{ role: 'user', content: 'oi' }, { role: 'assistant', content: 'Olá!' }, { role: 'user', content: 'texto junto' }] });
  assert.equal(t3.data.reply, 'Temos 3 planos.\n\nQual quer ver?'); assert.deepEqual(t3.data.options, ['Start', 'Growth']);
  await waitFor(async () => { const x = await convOf(P); return x && aiMsgs(x).length >= 3 && x; });
});

test('tocou "Falar com uma pessoa" e depois outra opção: a IA volta a atender; com a equipe respondendo, não volta', async () => {
  const P = '5511966665555';
  await hook(P, 'wamid.R1', 'mostra o menu', 'Rita');
  await waitFor(() => textsTo(P).find(m => m.type === 'interactive'));
  await hook(P, 'wamid.R2', { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'op3', title: 'Falar com uma pessoa' } } }, 'Rita');
  let d = await waitFor(async () => { const x = await convOf(P); return x && x.conversation.ai_paused && x; });
  const n = aiMsgs(d).length;
  await hook(P, 'wamid.R3', { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'op2', title: 'Planos e preços' } } }, 'Rita');
  d = await waitFor(async () => { const x = await convOf(P); return x && aiMsgs(x).length > n && x; });
  assert.equal(d.conversation.ai_paused, 0, 'voltou a atender');
  assert.ok(d.messages.some(m => m.direction === 'event' && m.body.includes('voltou a atender')));
  // Escrever algo que não é opção, ou depois que a equipe respondeu: continua com a equipe
  await hook(P, 'wamid.R4', 'quero falar com uma pessoa', 'Rita');
  await waitFor(async () => { const x = await convOf(P); return x && x.conversation.ai_paused && x; });
  assert.equal((await own.post(`/inbox/conversations/${d.conversation.id}/messages`, { body: 'Oi Rita, aqui é a Dona.' })).status, 200);
  const m = aiMsgs((await convOf(P))).length;
  await hook(P, 'wamid.R5', { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'op2', title: 'Planos e preços' } } }, 'Rita');
  await new Promise(r => setTimeout(r, 600));
  const x = await convOf(P); assert.ok(x.conversation.ai_paused, 'equipe já respondeu: IA fica quieta'); assert.equal(aiMsgs(x).length, m);
});

test('mensagem que chega enquanto a IA pensa também é respondida', async () => {
  const P = '5511911110000';
  await hook(P, 'wamid.S1', 'devagar', 'Sara');
  await new Promise(r => setTimeout(r, 300));
  await hook(P, 'wamid.S2', 'e mais isso aqui', 'Sara');
  const d = await waitFor(async () => { const x = await convOf(P); return x && aiMsgs(x).length >= 2 && x; });
  assert.equal(aiMsgs(d).length, 2);
  assert.ok(AI.calls.some(c => JSON.stringify(c.messages).includes('e mais isso aqui')), 'a segunda mensagem chegou para a IA');
});

test('remarcar pelo WhatsApp: troca o horário da cliente numa operação só; dados do app e do site valem na hora', async () => {
  await hook('5511977776666', 'wamid.A3', 'quero remarcar meu horário', 'Ana');
  await waitFor(() => AI.resched);
  assert.equal(AI.resched.remarcado, true, JSON.stringify(AI.resched));
  const ap = (await own.get(`/schedule/appointments?from=${AI.day}&to=${AI.day}`)).data.appointments.map(a => a.starts_at);
  assert.ok(ap.includes(`${AI.day}T11:00`), 'novo horário na agenda'); assert.ok(!ap.includes(`${AI.day}T10:00`), 'horário antigo liberado');
  const sys = AI.calls.find(c => c.tools && c.tools.some(t => t.name === 'remarcar_agendamento'));
  assert.ok(sys, 'ferramenta de remarcar disponível'); assert.match(sys.system, /Para remarcar ou cancelar/);
  assert.match(sys.system, /Sou Bia, da Studio AG/);
  // O que muda no app vale na mensagem seguinte: página de agendamento, site e planos (empresa da equipe BOUT)
  assert.equal((await own.put('/schedule/settings', { public_enabled: true, slug: 'studio-ag-ia', title: 'Studio AG' })).status, 200);
  assert.equal((await own.post('/modules/website/toggle', { enabled: true, withDependencies: true })).status, 200);
  assert.equal((await own.put('/website', { draft: { title: 'Studio AG', about: 'Salão com estacionamento próprio.', services: [{ name: 'Escova', price_cents: 4500 }] } })).status, 200);
  assert.equal((await own.post('/website/publish', {})).status, 200);
  const k = AI.calls.length;
  assert.equal((await own.post('/agent/test', { messages: [{ role: 'user', content: 'oi' }] })).status, 200);
  const s2 = AI.calls[k].system;
  assert.match(s2, /Dados ao vivo do sistema/); assert.match(s2, /\/agendar\/studio-ag-ia/); assert.match(s2, /Escova \(R\$\s?45,00\)/); assert.match(s2, /estacionamento próprio/);
  assert.match(s2, /BOUT START: R\$\s?298,12 por mês/, 'planos do site da BOUT');
});

test('cliente pede uma pessoa: IA passa para a equipe, fica quieta e volta quando devolvem', async () => {
  await hook('5511955554444', 'wamid.B1', 'quero falar com uma pessoa', 'Bruno');
  let d = await waitFor(async () => { const x = await convOf('5511955554444'); return x && x.conversation.ai_paused === 1 && x; });
  assert.match(d.conversation.ai_note, /pessoa/); assert.equal(d.conversation.status, 'open');
  assert.ok((await own.get('/notifications')).data.some(n => n.title.includes('precisa de uma pessoa')));
  const n = aiMsgs(d).length;
  await hook('5511955554444', 'wamid.B2', 'alô?', 'Bruno');
  await new Promise(r => setTimeout(r, 600));
  d = await convOf('5511955554444'); assert.equal(aiMsgs(d).length, n, 'pausada não responde');
  assert.ok((await own.get('/notifications')).data.some(n2 => n2.title.includes('Nova mensagem de Bruno')), 'equipe avisada da mensagem');
  assert.equal((await other.put(`/inbox/conversations/${d.conversation.id}/ai`, { paused: false })).status, 404, 'isolamento');
  assert.equal((await own.put(`/inbox/conversations/${d.conversation.id}/ai`, { paused: false })).status, 200);
  await waitFor(async () => aiMsgs(await convOf('5511955554444')).length > n);
});

test('follow-up combinado e pessoa que responde pausa a IA', async () => {
  await hook('5511944443333', 'wamid.C1', 'vou pensar e te falo', 'Carla');
  let d = await waitFor(async () => { const x = await convOf('5511944443333'); return x && aiMsgs(x).length && x; });
  assert.ok(d.conversation.followup_at, 'retorno marcado'); assert.equal(d.conversation.followup_topic, 'o corte');
  assert.equal((await own.post(`/inbox/conversations/${d.conversation.id}/messages`, { kind: 'reply', body: 'Oi Carla, aqui é a Dona!' })).status, 200);
  d = await convOf('5511944443333');
  assert.equal(d.conversation.ai_paused, 1); assert.match(d.conversation.ai_note, /Dona assumiu/);
});

test('modelos da Meta e rotina: lembrete de horário e de pagamento uma vez só, por texto ou por modelo aprovado', async () => {
  const sub = await own.post('/agent/templates/submit'); assert.equal(sub.status, 200, JSON.stringify(sub.data));
  assert.deepEqual(G.tpls.map(t => t.name).sort(), ['bout_lembrete_horario', 'bout_lembrete_pagamento', 'bout_resumo_do_dia', 'bout_retorno_atendimento']);
  assert.ok(G.tpls.every(t => t.language === 'pt_BR' && t.components[0].example.body_text[0].length >= 2));
  assert.ok((await own.get('/agent')).data.templates.every(t => t.status === 'pending'));
  // Não está na Meta (envio que não chegou ou apagado lá): sai de "em análise" e volta a ser enviado
  G.tpls.splice(G.tpls.findIndex(t => t.name === 'bout_resumo_do_dia'), 1);
  assert.equal((await own.post('/agent/templates/sync')).status, 200);
  const rs = (await own.get('/agent')).data.templates.find(t => t.purpose === 'owner_report');
  assert.equal(rs.status, 'unknown'); assert.match(rs.reason, /Não encontrado/);
  assert.equal((await own.post('/agent/templates/submit')).status, 200);
  assert.equal(G.tpls.filter(t => t.name === 'bout_resumo_do_dia').length, 1, 'reenviado uma vez');
  assert.equal(G.tpls.length, 4, 'os que estão na Meta não são reenviados');
  assert.ok((await own.get('/agent')).data.templates.every(t => t.status === 'pending' && !t.reason));
  // sem modelo aprovado, quem não falou nas últimas 24 h não recebe nada
  const carla = (await own.post('/customers', { name: 'Marta Lima', phone: '(11) 93333-2222' })).data.id;
  assert.equal((await own.post('/schedule/appointments', { resource_id: RES, service_id: SVC, customer_id: carla, date: AI.day, time: '15:00', force: true })).status, 200);   // encaixe: no sábado 15:00 fica fora do expediente
  assert.equal((await own.post('/finance/entries', { kind: 'income', description: 'Mensalidade', amount_cents: 15000, due_date: localDay(0), customer_id: carla })).status, 200);
  assert.equal((await own.post('/admin/jobs/ai-agent/run')).data.ok, true);
  assert.equal(textsTo('5511933332222').length, 0, 'modelo ainda não aprovado');
  assert.ok(textsTo('5511977776666').some(m => m.type === 'text' && m.text.body.includes('Lembrete do seu horário')), 'janela aberta: lembrete por texto');
  for (const t of G.tpls) G.status[t.name] = 'APPROVED';
  assert.equal((await own.post('/agent/templates/sync')).status, 200);
  assert.ok((await own.get('/agent')).data.templates.every(t => t.status === 'approved'));
  assert.equal((await own.post('/admin/jobs/ai-agent/run')).data.ok, true);
  const m = textsTo('5511933332222');
  assert.ok(m.some(x => x.type === 'template' && x.template.name === 'bout_lembrete_horario' && x.template.components[0].parameters[0].text === 'Marta'), 'lembrete por modelo');
  const chg = m.find(x => x.type === 'template' && x.template.name === 'bout_lembrete_pagamento');
  assert.ok(chg, 'lembrete de pagamento'); assert.equal(chg.template.components[0].parameters[5].text, 'Pix: 11999990000');
  const n = G.sent.length;
  await own.post('/admin/jobs/ai-agent/run');
  assert.equal(G.sent.length, n, 'não repete');
  const conv = await convOf('5511933332222'); assert.ok(conv && aiMsgs(conv).length >= 2, 'mensagens registradas no Atendimento');
  if (Number(new Date(Date.now() - 3 * 36e5).toISOString().slice(11, 13)) >= 6) {
    assert.ok((await own.get('/notifications')).data.some(x => x.title === 'Resumo do dia do funcionário IA'));
    assert.ok(G.sent.some(x => x.to === '5511988880000' && x.template && x.template.name === 'bout_resumo_do_dia'), 'resumo no WhatsApp do dono');
  }
});

test('testar sem risco: nada é marcado; IA com falha passa para a equipe sem gastar crédito', async () => {
  const booked = (await own.get('/agent')).data.today.booked;
  const t = await own.post('/agent/test', { messages: [{ role: 'user', content: 'quero marcar um corte' }] });
  assert.equal(t.status, 200, JSON.stringify(t.data)); assert.match(t.data.reply, /Prontinho/); assert.ok(t.data.flags.summary);
  assert.equal((await own.get('/agent')).data.today.booked, booked, 'simulação não marca');
  const used = (await own.get('/agent')).data.credits.used;
  await hook('5511922221111', 'wamid.D1', 'teste de falha', 'Davi');
  const d = await waitFor(async () => { const x = await convOf('5511922221111'); return x && x.conversation.ai_paused === 1 && x; });
  assert.match(d.conversation.ai_note, /não conseguiu/);
  assert.equal((await own.get('/agent')).data.credits.used, used, 'erro não gasta crédito');
  assert.equal((await other.get('/agent')).data.today.convs, 0, 'isolamento');
});
