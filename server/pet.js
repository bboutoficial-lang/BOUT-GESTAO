'use strict';
// BOUT Pet: pets por tutor (cliente), serviços, atendimentos do dia (banho, tosa, consulta, creche, hotel) com fluxo
// agendado → chegou → em atendimento → pronto → entregue, carteira de vacinas/vermífugos/antipulgas com próximas doses
// e lembrete pelo WhatsApp, pacotes de sessões e cobrança no BOUT Finance (uma vez só por atendimento/pacote).
const D = require('./db');
const { fail, readJson, ipOf, V } = require('./http');
const { can, need } = require('./access');
const audit = require('./audit');

const TZ = -3 * 36e5;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const nowLocal = () => new Date(Date.now() + TZ).toISOString().slice(0, 16);
const LOG = (ctx, req, action, entity, id, changes) => audit.log({ companyId: ctx.company.id, userId: ctx.user.id, action, entity, entityId: id, changes, ip: ipOf(req) });
const qs = req => new URL(req.url, 'http://x').searchParams;
const int = (v, name, { min = 0, max = 1e12, def = null } = {}) => { if (v === undefined || v === null || v === '') return def; const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) fail(400, `${name} inválido`); return n; };
const dt = (v, name) => { const s = String(v || '').slice(0, 16); if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s) || Number.isNaN(Date.parse(s + ':00Z'))) fail(400, `${name} inválida`); return s; };

const SPECIES = { dog: 'Cachorro', cat: 'Gato', bird: 'Ave', rodent: 'Roedor', reptile: 'Réptil', other: 'Outro' };
const SIZES = { mini: 'Mini', small: 'Pequeno', medium: 'Médio', large: 'Grande', giant: 'Gigante' };
const KINDS = { bath: 'Banho', grooming: 'Tosa', bath_grooming: 'Banho e tosa', vet: 'Consulta', daycare: 'Creche', hotel: 'Hotel', other: 'Outro' };
const HEALTH = { vaccine: 'Vacina', dewormer: 'Vermífugo', antiflea: 'Antipulgas', exam: 'Exame', other: 'Outro' };
const STATUS = { scheduled: 'Agendado', checked_in: 'Chegou', in_progress: 'Em atendimento', ready: 'Pronto', delivered: 'Entregue', canceled: 'Cancelado', no_show: 'Não veio' };
// transições permitidas
const NEXT = { scheduled: ['checked_in', 'canceled', 'no_show'], checked_in: ['in_progress', 'canceled'], in_progress: ['ready'], ready: ['delivered', 'in_progress'], delivered: [], canceled: ['scheduled'], no_show: ['scheduled'] };

const getPet = (ctx, id) => { const p = D.get('SELECT * FROM pet_pets WHERE id=? AND company_id=?', id, ctx.company.id); if (!p) fail(404, 'Pet não encontrado'); return p; };
const getVisit = (ctx, id) => { const v = D.get('SELECT * FROM pet_visits WHERE id=? AND company_id=?', id, ctx.company.id); if (!v) fail(404, 'Atendimento não encontrado'); return v; };
const ageOf = b => { if (!b) return null; const [y, m] = b.split('-').map(Number), [ty, tm] = today().split('-').map(Number); const months = (ty - y) * 12 + (tm - m); return months < 0 ? null : months; };

function readPet(ctx, b) {
  const o = { customer_id: b.customer_id, name: V.str(b.name, { name: 'Nome do pet', required: true, max: 80 }), species: V.oneOf(b.species, Object.keys(SPECIES), 'Espécie', 'dog'),
    breed: V.str(b.breed, { name: 'Raça', max: 80 }), size: b.size ? V.oneOf(b.size, Object.keys(SIZES), 'Porte') : null, sex: b.sex ? V.oneOf(b.sex, ['m', 'f'], 'Sexo') : null,
    birth_date: V.date(b.birth_date, 'Nascimento'), weight_g: int(b.weight_g, 'Peso', { min: 1, max: 200000 }), coat: V.str(b.coat, { name: 'Pelagem', max: 80 }),
    neutered: V.bool(b.neutered), allergies: V.str(b.allergies, { name: 'Alergias', max: 1000 }), temperament: V.str(b.temperament, { name: 'Temperamento', max: 500 }), notes: V.str(b.notes, { name: 'Observações', max: 4000 }) };
  if (!o.customer_id || !D.get('SELECT 1 FROM customers WHERE id=? AND company_id=? AND archived_at IS NULL', o.customer_id, ctx.company.id)) fail(400, 'Escolha o tutor (cliente)');
  if (o.birth_date && o.birth_date > today()) fail(400, 'O nascimento não pode ser no futuro');
  return o;
}
const PCOLS = ['customer_id', 'name', 'species', 'breed', 'size', 'sex', 'birth_date', 'weight_g', 'coat', 'neutered', 'allergies', 'temperament', 'notes'];

// Lança receita no BOUT Finance (paga ou a receber) e devolve o id
function income(ctx, { amount, description, customer_id, document, paid, due, account_id }) {
  const cid = ctx.company.id, F = require('./finance'); F.ensureSetup(ctx);
  let acc = account_id && D.get('SELECT id FROM fin_accounts WHERE id=? AND company_id=? AND archived_at IS NULL', account_id, cid) ? account_id : null;
  if (!acc) acc = (D.get("SELECT id FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY kind='cash' DESC, created_at LIMIT 1", cid) || {}).id || null;
  const cat = D.get("SELECT id FROM fin_categories WHERE company_id=? AND kind='income' AND name='Prestação de serviços' AND archived_at IS NULL", cid);
  const id = D.uuid(), t = D.now();
  D.run(`INSERT INTO fin_entries (id, company_id, kind, description, amount_cents, due_date, competence_date, paid_date, account_id, category_id, customer_id, document, notes, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, cid, 'income', description.slice(0, 200), amount, due || today(), today(), paid ? today() : null, acc, cat ? cat.id : null, customer_id, document, 'Gerado pelo BOUT Pet', ctx.user.id, t, t);
  return id;
}

function visitRows(ctx, where, args) {
  return D.all(`SELECT v.*, p.name AS pet, p.species, p.breed, p.size, p.allergies, p.temperament, c.name AS tutor, c.phone AS tutor_phone, s.name AS service, s.kind AS service_kind, u.name AS professional,
      k.name AS package_name, k.total_sessions, k.used_sessions
    FROM pet_visits v JOIN pet_pets p ON p.id=v.pet_id JOIN customers c ON c.id=v.customer_id LEFT JOIN pet_services s ON s.id=v.service_id LEFT JOIN users u ON u.id=v.professional_user_id LEFT JOIN pet_packages k ON k.id=v.package_id
    WHERE v.company_id=? ${where} ORDER BY v.scheduled_at, v.number`, ctx.company.id, ...args).map(v => ({ ...v, status_label: STATUS[v.status], late: v.status === 'scheduled' && v.scheduled_at < nowLocal() }));
}
const healthRow = h => ({ ...h, kind_label: HEALTH[h.kind], overdue: !!(h.next_date && h.next_date < today()), due_soon: !!(h.next_date && h.next_date >= today() && h.next_date <= addDays(today(), 15)) });
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

function register(on) {
  on('GET', '/pet/setup', ctx => {
    need(ctx, 'pet.view'); const cid = ctx.company.id;
    return { today: today(), now: nowLocal(), species: SPECIES, sizes: SIZES, kinds: KINDS, health_kinds: HEALTH, statuses: STATUS, next: NEXT,
      services: D.all('SELECT * FROM pet_services WHERE company_id=? ORDER BY archived_at IS NOT NULL, name COLLATE NOCASE', cid),
      users: D.all("SELECT u.id, u.name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=? AND m.status='active' ORDER BY u.name COLLATE NOCASE", cid),
      accounts: ctx.modules.active.has('finance') ? D.all('SELECT id, name FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY name', cid) : [],
      can: { manage: can(ctx, 'pet.manage'), settings: can(ctx, 'pet.settings'), finance: ctx.modules.active.has('finance') } };
  });

  /* ----- serviços ----- */
  const readSvc = b => ({ name: V.str(b.name, { name: 'Serviço', required: true, max: 100 }), kind: V.oneOf(b.kind, Object.keys(KINDS), 'Tipo', 'bath'), price_cents: int(b.price_cents, 'Preço', { def: 0 }), duration_min: int(b.duration_min, 'Duração', { min: 5, max: 1440, def: 60 }) });
  on('POST', '/pet/services', async (ctx, req) => {
    need(ctx, 'pet.settings'); const o = readSvc(await readJson(req)), id = D.uuid(), t = D.now();
    try { D.run('INSERT INTO pet_services (id, company_id, name, kind, price_cents, duration_min, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', id, ctx.company.id, o.name, o.kind, o.price_cents, o.duration_min, t, t); }
    catch (e) { if (/UNIQUE/.test(e.message)) fail(409, 'Já existe um serviço com esse nome'); throw e; }
    LOG(ctx, req, 'create', 'pet_service', id, audit.diff(null, o)); return { id };
  });
  on('PUT', '/pet/services/:id', async (ctx, req, P) => {
    need(ctx, 'pet.settings'); const old = D.get('SELECT * FROM pet_services WHERE id=? AND company_id=?', P.id, ctx.company.id); if (!old) fail(404, 'Serviço não encontrado');
    const b = await readJson(req);
    if (b.archive !== undefined) { D.run('UPDATE pet_services SET archived_at=?, updated_at=? WHERE id=?', b.archive ? D.now() : null, D.now(), old.id); LOG(ctx, req, b.archive ? 'archive' : 'restore', 'pet_service', old.id); return { ok: true }; }
    const o = readSvc(b);
    try { D.run('UPDATE pet_services SET name=?, kind=?, price_cents=?, duration_min=?, updated_at=? WHERE id=?', o.name, o.kind, o.price_cents, o.duration_min, D.now(), old.id); }
    catch (e) { if (/UNIQUE/.test(e.message)) fail(409, 'Já existe um serviço com esse nome'); throw e; }
    LOG(ctx, req, 'update', 'pet_service', old.id, audit.diff(old, o)); return { ok: true };
  });

  /* ----- pets ----- */
  on('GET', '/pet/pets', (ctx, req) => {
    need(ctx, 'pet.view'); const q = qs(req), term = (q.get('q') || '').trim().slice(0, 80), a = [ctx.company.id];
    let where = 'p.company_id=? AND p.archived_at IS NULL';
    if (q.get('customer_id')) { where += ' AND p.customer_id=?'; a.push(q.get('customer_id')); }
    if (term) { where += ' AND (p.name LIKE ? OR c.name LIKE ? OR c.phone LIKE ? OR p.breed LIKE ?)'; a.push(...Array(4).fill(`%${term}%`)); }
    return { rows: D.all(`SELECT p.*, c.name AS tutor, c.phone AS tutor_phone,
        (SELECT max(scheduled_at) FROM pet_visits v WHERE v.pet_id=p.id AND v.status='delivered') AS last_visit,
        (SELECT min(next_date) FROM pet_health h WHERE h.pet_id=p.id AND h.archived_at IS NULL AND h.next_date IS NOT NULL) AS next_dose
      FROM pet_pets p JOIN customers c ON c.id=p.customer_id WHERE ${where} ORDER BY p.name COLLATE NOCASE LIMIT 500`, ...a).map(p => ({ ...p, age_months: ageOf(p.birth_date), species_label: SPECIES[p.species] })) };
  });
  on('GET', '/pet/pets/:id', (ctx, req, P) => {
    need(ctx, 'pet.view'); const p = getPet(ctx, P.id), cid = ctx.company.id;
    return { ...p, age_months: ageOf(p.birth_date), tutor: D.get('SELECT id, name, phone, email FROM customers WHERE id=?', p.customer_id),
      health: D.all('SELECT * FROM pet_health WHERE company_id=? AND pet_id=? AND archived_at IS NULL ORDER BY applied_date DESC', cid, p.id).map(healthRow),
      packages: D.all('SELECT k.*, s.name AS service FROM pet_packages k LEFT JOIN pet_services s ON s.id=k.service_id WHERE k.company_id=? AND k.pet_id=? ORDER BY k.status=\'active\' DESC, k.created_at DESC', cid, p.id),
      visits: D.all(`SELECT v.id, v.number, v.title, v.scheduled_at, v.status, v.price_cents, v.package_id, u.name AS professional FROM pet_visits v LEFT JOIN users u ON u.id=v.professional_user_id
        WHERE v.company_id=? AND v.pet_id=? ORDER BY v.scheduled_at DESC LIMIT 50`, cid, p.id).map(v => ({ ...v, status_label: STATUS[v.status] })),
      siblings: D.all('SELECT id, name FROM pet_pets WHERE company_id=? AND customer_id=? AND id<>? AND archived_at IS NULL ORDER BY name', cid, p.customer_id, p.id) };
  });
  on('POST', '/pet/pets', async (ctx, req) => {
    need(ctx, 'pet.manage'); const o = readPet(ctx, await readJson(req)), id = D.uuid(), t = D.now();
    D.run(`INSERT INTO pet_pets (id, company_id, ${PCOLS.join(',')}, created_at, updated_at) VALUES (?,?,${PCOLS.map(() => '?').join(',')},?,?)`, id, ctx.company.id, ...PCOLS.map(k => o[k]), t, t);
    LOG(ctx, req, 'create', 'pet_pet', id, audit.diff(null, o)); return { id };
  });
  on('PUT', '/pet/pets/:id', async (ctx, req, P) => {
    need(ctx, 'pet.manage'); const old = getPet(ctx, P.id), b = await readJson(req);
    if (b.archive !== undefined) { D.run('UPDATE pet_pets SET archived_at=?, updated_at=? WHERE id=?', b.archive ? D.now() : null, D.now(), old.id); LOG(ctx, req, b.archive ? 'archive' : 'restore', 'pet_pet', old.id); return { ok: true }; }
    const o = readPet(ctx, b);
    D.run(`UPDATE pet_pets SET ${PCOLS.map(k => k + '=?').join(',')}, updated_at=? WHERE id=?`, ...PCOLS.map(k => o[k]), D.now(), old.id);
    LOG(ctx, req, 'update', 'pet_pet', old.id, audit.diff(old, o)); return { ok: true };
  });

  /* ----- carteira de saúde ----- */
  const readHealth = b => {
    const o = { kind: V.oneOf(b.kind, Object.keys(HEALTH), 'Tipo', 'vaccine'), name: V.str(b.name, { name: 'Nome', required: true, max: 120 }), applied_date: V.date(b.applied_date, 'Aplicação') || today(),
      next_date: V.date(b.next_date, 'Próxima dose'), vet: V.str(b.vet, { name: 'Veterinário', max: 120 }), notes: V.str(b.notes, { name: 'Observações', max: 1000 }) };
    if (o.next_date && o.next_date <= o.applied_date) fail(400, 'A próxima dose precisa ser depois da aplicação'); return o;
  };
  on('POST', '/pet/pets/:id/health', async (ctx, req, P) => {
    need(ctx, 'pet.manage'); const p = getPet(ctx, P.id), o = readHealth(await readJson(req)), id = D.uuid(), cols = Object.keys(o);
    D.run(`INSERT INTO pet_health (id, company_id, pet_id, ${cols.join(',')}, created_by, created_at) VALUES (?,?,?,${cols.map(() => '?').join(',')},?,?)`, id, ctx.company.id, p.id, ...cols.map(k => o[k]), ctx.user.id, D.now());
    LOG(ctx, req, 'create', 'pet_health', id, audit.diff(null, o)); return { id };
  });
  on('POST', '/pet/health/:id/archive', (ctx, req, P) => {
    need(ctx, 'pet.manage'); const r = D.run('UPDATE pet_health SET archived_at=? WHERE id=? AND company_id=? AND archived_at IS NULL', D.now(), P.id, ctx.company.id); if (!r.changes) fail(404, 'Registro não encontrado');
    LOG(ctx, req, 'archive', 'pet_health', P.id); return { ok: true };
  });
  // Próximas doses e doses vencidas (para avisar o tutor)
  on('GET', '/pet/reminders', (ctx, req) => {
    need(ctx, 'pet.view'); const days = int(qs(req).get('days'), 'Dias', { min: 1, max: 120, def: 15 });
    const rows = D.all(`SELECT h.*, p.name AS pet, c.name AS tutor, c.phone AS tutor_phone FROM pet_health h JOIN pet_pets p ON p.id=h.pet_id JOIN customers c ON c.id=p.customer_id
      WHERE h.company_id=? AND h.archived_at IS NULL AND p.archived_at IS NULL AND h.next_date IS NOT NULL AND h.next_date <= ?
        AND NOT EXISTS (SELECT 1 FROM pet_health n WHERE n.pet_id=h.pet_id AND n.kind=h.kind AND n.name=h.name AND n.archived_at IS NULL AND n.applied_date > h.applied_date)
      ORDER BY h.next_date LIMIT 300`, ctx.company.id, addDays(today(), days)).map(healthRow);
    return { days, rows };
  });
  on('POST', '/pet/health/:id/reminded', (ctx, req, P) => {
    need(ctx, 'pet.manage'); const r = D.run('UPDATE pet_health SET reminded_at=? WHERE id=? AND company_id=?', D.now(), P.id, ctx.company.id); if (!r.changes) fail(404, 'Registro não encontrado');
    LOG(ctx, req, 'reminded', 'pet_health', P.id); return { ok: true };
  });

  /* ----- pacotes ----- */
  on('POST', '/pet/pets/:id/packages', async (ctx, req, P) => {
    need(ctx, 'pet.settings'); const p = getPet(ctx, P.id), b = await readJson(req);
    const o = { service_id: b.service_id || null, name: V.str(b.name, { name: 'Pacote', required: true, max: 120 }), total_sessions: int(b.total_sessions, 'Sessões', { min: 1, max: 365 }),
      price_cents: int(b.price_cents, 'Valor', { def: 0 }), valid_until: V.date(b.valid_until, 'Validade') };
    if (!o.total_sessions) fail(400, 'Informe o número de sessões');
    if (o.service_id && !D.get('SELECT 1 FROM pet_services WHERE id=? AND company_id=?', o.service_id, ctx.company.id)) fail(400, 'Serviço inválido');
    if (b.charge && !ctx.modules.active.has('finance')) fail(400, 'Ative o BOUT Finance para lançar a cobrança');
    if (b.charge && !o.price_cents) fail(400, 'Informe o valor do pacote para cobrar');
    const id = D.uuid();
    D.tx(() => {
      const fin = b.charge ? income(ctx, { amount: o.price_cents, description: `Pacote ${o.name} · ${p.name}`, customer_id: p.customer_id, document: 'Pacote pet', paid: !!b.paid, due: V.date(b.due_date, 'Vencimento'), account_id: b.account_id }) : null;
      D.run('INSERT INTO pet_packages (id, company_id, pet_id, service_id, name, total_sessions, price_cents, valid_until, fin_entry_id, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        id, ctx.company.id, p.id, o.service_id, o.name, o.total_sessions, o.price_cents, o.valid_until, fin, ctx.user.id, D.now());
    });
    LOG(ctx, req, 'create', 'pet_package', id, audit.diff(null, o)); return { id };
  });
  on('POST', '/pet/packages/:id/cancel', (ctx, req, P) => {
    need(ctx, 'pet.settings'); const r = D.run("UPDATE pet_packages SET status='canceled' WHERE id=? AND company_id=? AND status='active'", P.id, ctx.company.id); if (!r.changes) fail(409, 'Só pacotes ativos podem ser cancelados');
    LOG(ctx, req, 'cancel', 'pet_package', P.id); return { ok: true };
  });

  /* ----- atendimentos ----- */
  on('GET', '/pet/visits', (ctx, req) => {
    need(ctx, 'pet.view'); const q = qs(req), day = V.date(q.get('date'), 'Data') || today();
    return { date: day, rows: visitRows(ctx, 'AND substr(v.scheduled_at,1,10)=?', [day]) };
  });
  function readVisit(ctx, b) {
    const cid = ctx.company.id, p = getPet(ctx, b.pet_id);
    if (p.archived_at) fail(400, 'Este pet está arquivado');
    const svc = b.service_id ? D.get('SELECT * FROM pet_services WHERE id=? AND company_id=?', b.service_id, cid) : null; if (b.service_id && !svc) fail(400, 'Serviço inválido');
    const o = { pet_id: p.id, customer_id: p.customer_id, service_id: svc ? svc.id : null, title: V.str(b.title, { name: 'Descrição', max: 120 }) || (svc ? svc.name : null),
      scheduled_at: dt(b.scheduled_at, 'Data e hora'), professional_user_id: b.professional_user_id || null, price_cents: int(b.price_cents, 'Valor', { def: svc ? svc.price_cents : 0 }),
      package_id: b.package_id || null, pickup: V.bool(b.pickup) || 0, notes: V.str(b.notes, { name: 'Observações', max: 2000 }) };
    if (!o.title) fail(400, 'Escolha o serviço ou descreva o atendimento');
    if (o.professional_user_id && !D.get("SELECT 1 FROM memberships WHERE company_id=? AND user_id=? AND status='active'", cid, o.professional_user_id)) fail(400, 'Profissional inválido');
    if (o.package_id) {
      const k = D.get("SELECT * FROM pet_packages WHERE id=? AND company_id=? AND pet_id=?", o.package_id, cid, p.id);
      if (!k) fail(400, 'Pacote inválido para este pet'); if (k.status !== 'active') fail(409, 'Este pacote não está ativo');
      if (k.valid_until && k.valid_until < o.scheduled_at.slice(0, 10)) fail(409, 'Este pacote estará vencido nessa data');
    }
    return o;
  }
  const VCOLS = ['pet_id', 'customer_id', 'service_id', 'title', 'scheduled_at', 'professional_user_id', 'price_cents', 'package_id', 'pickup', 'notes'];
  on('POST', '/pet/visits', async (ctx, req) => {
    need(ctx, 'pet.manage'); const o = readVisit(ctx, await readJson(req)), id = D.uuid(), t = D.now();
    const number = D.tx(() => {
      const n = (D.get('SELECT max(number) n FROM pet_visits WHERE company_id=?', ctx.company.id).n || 0) + 1;
      D.run(`INSERT INTO pet_visits (id, company_id, number, ${VCOLS.join(',')}, created_by, created_at, updated_at) VALUES (?,?,?,${VCOLS.map(() => '?').join(',')},?,?,?)`, id, ctx.company.id, n, ...VCOLS.map(k => o[k]), ctx.user.id, t, t);
      return n;
    });
    LOG(ctx, req, 'create', 'pet_visit', id, audit.diff(null, o)); return { id, number };
  });
  on('PUT', '/pet/visits/:id', async (ctx, req, P) => {
    need(ctx, 'pet.manage'); const old = getVisit(ctx, P.id);
    if (['delivered', 'canceled', 'no_show'].includes(old.status)) fail(409, 'Atendimento encerrado não pode ser alterado');
    const o = readVisit(ctx, await readJson(req));
    D.run(`UPDATE pet_visits SET ${VCOLS.map(k => k + '=?').join(',')}, updated_at=? WHERE id=?`, ...VCOLS.map(k => o[k]), D.now(), old.id);
    LOG(ctx, req, 'update', 'pet_visit', old.id, audit.diff(old, o)); return { ok: true };
  });
  on('POST', '/pet/visits/:id/status', async (ctx, req, P) => {
    need(ctx, 'pet.manage'); const v = getVisit(ctx, P.id), b = await readJson(req), to = V.oneOf(b.status, Object.keys(STATUS), 'Situação');
    if (!NEXT[v.status].includes(to)) fail(409, `Não é possível passar de "${STATUS[v.status]}" para "${STATUS[to]}"`);
    let fin = null;
    D.tx(() => {
      if (to === 'delivered') {
        if (v.package_id) {
          const r = D.run("UPDATE pet_packages SET used_sessions=used_sessions+1, status=CASE WHEN used_sessions+1>=total_sessions THEN 'finished' ELSE status END WHERE id=? AND status='active' AND used_sessions<total_sessions", v.package_id);
          if (!r.changes) fail(409, 'O pacote deste atendimento não tem sessões disponíveis');
        } else if (b.charge) {
          need(ctx, 'pet.settings');
          if (!ctx.modules.active.has('finance')) fail(400, 'Ative o BOUT Finance para lançar a cobrança');
          if (!v.price_cents) fail(400, 'O atendimento está sem valor para cobrar');
          const pet = D.get('SELECT name FROM pet_pets WHERE id=?', v.pet_id).name;
          fin = income(ctx, { amount: v.price_cents, description: `${v.title} · ${pet} · nº ${v.number}`, customer_id: v.customer_id, document: `Pet ${v.number}`, paid: !!b.paid, due: V.date(b.due_date, 'Vencimento'), account_id: b.account_id });
        }
      }
      D.run('UPDATE pet_visits SET status=?, delivered_at=?, fin_entry_id=COALESCE(?, fin_entry_id), updated_at=? WHERE id=?', to, to === 'delivered' ? D.now() : null, fin, D.now(), v.id);
    });
    LOG(ctx, req, 'status_' + to, 'pet_visit', v.id, { status: [v.status, to] }); return { ok: true, fin_entry_id: fin };
  });
}

function summary(ctx) {
  const cid = ctx.company.id, t = today();
  const st = D.all("SELECT status, count(*) n FROM pet_visits WHERE company_id=? AND substr(scheduled_at,1,10)=? GROUP BY status", cid, t);
  return { pets: D.get('SELECT count(*) n FROM pet_pets WHERE company_id=? AND archived_at IS NULL', cid).n, today: Object.fromEntries(st.map(r => [r.status, r.n])),
    doses_overdue: D.get(`SELECT count(*) n FROM pet_health h JOIN pet_pets p ON p.id=h.pet_id WHERE h.company_id=? AND h.archived_at IS NULL AND p.archived_at IS NULL AND h.next_date < ?
      AND NOT EXISTS (SELECT 1 FROM pet_health n WHERE n.pet_id=h.pet_id AND n.kind=h.kind AND n.name=h.name AND n.archived_at IS NULL AND n.applied_date > h.applied_date)`, cid, t).n };
}
module.exports = { register, summary, today, STATUS, SPECIES, KINDS, HEALTH };
