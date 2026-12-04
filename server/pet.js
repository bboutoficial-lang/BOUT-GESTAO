'use strict';
// BOUT Pet: pets por tutor (cliente), serviços, atendimentos do dia (banho, tosa, consulta, creche, hotel) com fluxo
// agendado → chegou → em atendimento → pronto → entregue, carteira de vacinas/vermífugos/antipulgas com próximas doses
// e lembrete pelo WhatsApp, pacotes de sessões e cobrança no BOUT Finance (uma vez só por atendimento/pacote).
const crypto = require('crypto');
const D = require('./db');
const { fail, readJson, ipOf, rateLimit, send, V } = require('./http');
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
    neutered: V.bool(b.neutered), allergies: V.str(b.allergies, { name: 'Alergias', max: 1000 }), temperament: V.str(b.temperament, { name: 'Temperamento', max: 500 }), notes: V.str(b.notes, { name: 'Observações', max: 4000 }), ...(b.photo !== undefined ? { photo: photo(b.photo) } : {}) };
  if (!o.customer_id || !D.get('SELECT 1 FROM customers WHERE id=? AND company_id=? AND archived_at IS NULL', o.customer_id, ctx.company.id)) fail(400, 'Escolha o tutor (cliente)');
  if (o.birth_date && o.birth_date > today()) fail(400, 'O nascimento não pode ser no futuro');
  return o;
}
const newToken = () => crypto.randomBytes(15).toString('base64url');
const IMG = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
function photo(v) {
  if (v === null || v === '') return null;
  if (typeof v !== 'string' || !IMG.test(v)) fail(400, 'A foto precisa ser JPG, PNG ou WEBP');
  if (v.length > 450000) fail(400, 'Foto muito grande (máximo de 330 KB)');
  return v;
}
const DEF_HOURS = { 1: [['08:00', '18:00']], 2: [['08:00', '18:00']], 3: [['08:00', '18:00']], 4: [['08:00', '18:00']], 5: [['08:00', '18:00']], 6: [['08:00', '13:00']] };
function petSettings(cid) {
  let s = D.get('SELECT * FROM pet_settings WHERE company_id=?', cid);
  if (!s) { D.run('INSERT OR IGNORE INTO pet_settings (company_id, updated_at) VALUES (?,?)', cid, D.now()); s = D.get('SELECT * FROM pet_settings WHERE company_id=?', cid); }
  let hours; try { hours = JSON.parse(s.hours); } catch (_) { hours = DEF_HOURS; }
  return { ...s, hours };
}
const toMin = hm => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
const hm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
// horários livres de um dia para um serviço (respeita expediente, antecedência e atendimentos simultâneos)
function freeSlots(cid, st, date, duration) {
  const wd = new Date(date + 'T12:00:00Z').getUTCDay(), iv = st.hours[wd] || [];
  const busy = D.all(`SELECT v.scheduled_at, COALESCE(s.duration_min, 60) dur FROM pet_visits v LEFT JOIN pet_services s ON s.id=v.service_id
    WHERE v.company_id=? AND substr(v.scheduled_at,1,10)=? AND v.status NOT IN ('canceled','no_show')`, cid, date).map(b => { const a = toMin(b.scheduled_at.slice(11)); return [a, a + b.dur]; });
  const minAt = new Date(Date.now() + TZ + st.min_notice_min * 6e4).toISOString().slice(0, 16), out = [];
  for (const [a, b] of iv) for (let t = toMin(a); t + duration <= toMin(b); t += st.slot_min) {
    if (`${date}T${hm(t)}` < minAt) continue;
    if (busy.filter(([x, y]) => x < t + duration && y > t).length < st.capacity) out.push(hm(t));
  }
  return out;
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
      k.name AS package_name, k.total_sessions, k.used_sessions, (p.photo_data IS NOT NULL) AS pet_has_photo, p.updated_at AS pet_updated_at,
      (SELECT count(*) FROM pet_visit_photos f WHERE f.visit_id=v.id AND f.archived_at IS NULL) AS photos
    FROM pet_visits v JOIN pet_pets p ON p.id=v.pet_id JOIN customers c ON c.id=v.customer_id LEFT JOIN pet_services s ON s.id=v.service_id LEFT JOIN users u ON u.id=v.professional_user_id LEFT JOIN pet_packages k ON k.id=v.package_id
    WHERE v.company_id=? ${where} ORDER BY v.scheduled_at, v.number`, ctx.company.id, ...args).map(v => ({ ...v, status_label: STATUS[v.status], late: v.status === 'scheduled' && v.scheduled_at < nowLocal(), track_url: v.track_token ? `${PUB()}/acompanhar-pet/${v.track_token}` : null }));
}
const PUB = () => (process.env.PUBLIC_URL || '').replace(/\/$/, '');

const healthRow = h => ({ ...h, kind_label: HEALTH[h.kind], overdue: !!(h.next_date && h.next_date < today()), due_soon: !!(h.next_date && h.next_date >= today() && h.next_date <= addDays(today(), 15)) });
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

function register(on) {
  on('GET', '/pet/setup', ctx => {
    need(ctx, 'pet.view'); const cid = ctx.company.id;
    return { today: today(), now: nowLocal(), species: SPECIES, sizes: SIZES, kinds: KINDS, health_kinds: HEALTH, statuses: STATUS, next: NEXT,
      services: D.all('SELECT * FROM pet_services WHERE company_id=? ORDER BY archived_at IS NOT NULL, name COLLATE NOCASE', cid),
      users: D.all("SELECT u.id, u.name FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.company_id=? AND m.status='active' ORDER BY u.name COLLATE NOCASE", cid),
      accounts: ctx.modules.active.has('finance') ? D.all('SELECT id, name FROM fin_accounts WHERE company_id=? AND archived_at IS NULL ORDER BY name', cid) : [],
      settings: petSettings(cid), booking_base: PUB() + '/petshop/',
      profile: (D.get('SELECT profile_key FROM company_profiles WHERE company_id=?', cid) || {}).profile_key || null,
      can: { manage: can(ctx, 'pet.manage'), settings: can(ctx, 'pet.settings'), clinical: can(ctx, 'pet.clinical'), finance: ctx.modules.active.has('finance') } };
  });
  on('PUT', '/pet/settings', async (ctx, req) => {
    need(ctx, 'pet.settings'); const cid = ctx.company.id, old = petSettings(cid), b = await readJson(req);
    const slug = b.slug === undefined ? old.slug : (V.str(b.slug, { name: 'Endereço', max: 40 }) || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || null;
    if (slug && slug.length < 3) fail(400, 'O endereço precisa ter pelo menos 3 letras');
    const hours = b.hours === undefined ? old.hours : b.hours;
    if (!hours || typeof hours !== 'object' || Array.isArray(hours)) fail(400, 'Horários inválidos');
    const clean = {};
    for (const [wd, list] of Object.entries(hours)) {
      if (!/^[0-6]$/.test(wd) || !Array.isArray(list) || list.length > 3) fail(400, 'Horários inválidos');
      const L = list.map(x => { if (!Array.isArray(x) || !/^\d{2}:\d{2}$/.test(x[0]) || !/^\d{2}:\d{2}$/.test(x[1]) || toMin(x[0]) >= toMin(x[1]) || toMin(x[1]) > 1440) fail(400, 'Horário inválido'); return [x[0], x[1]]; });
      if (L.length) clean[wd] = L;
    }
    const o = { online_enabled: b.online_enabled === undefined ? old.online_enabled : (V.bool(b.online_enabled) ? 1 : 0), slug,
      slot_min: int(b.slot_min, 'Intervalo', { min: 15, max: 120, def: old.slot_min }), capacity: int(b.capacity, 'Atendimentos simultâneos', { min: 1, max: 50, def: old.capacity }),
      min_notice_min: int(b.min_notice_min, 'Antecedência', { max: 10080, def: old.min_notice_min }), notice: b.notice === undefined ? old.notice : V.str(b.notice, { name: 'Aviso', max: 500 }), hours: JSON.stringify(clean) };
    if (![15, 20, 30, 45, 60, 90, 120].includes(o.slot_min)) fail(400, 'Intervalo inválido');
    if (o.online_enabled && !o.slug) fail(400, 'Defina o endereço do link de agendamento');
    if (o.slug && D.get('SELECT 1 FROM pet_settings WHERE slug=? AND company_id<>?', o.slug, cid)) fail(409, 'Este endereço já está em uso. Escolha outro.');
    D.run('UPDATE pet_settings SET online_enabled=?, slug=?, slot_min=?, capacity=?, min_notice_min=?, notice=?, hours=?, updated_at=? WHERE company_id=?', o.online_enabled, o.slug, o.slot_min, o.capacity, o.min_notice_min, o.notice, o.hours, D.now(), cid);
    LOG(ctx, req, 'update', 'pet_settings', cid, audit.diff({ ...old, hours: JSON.stringify(old.hours) }, o)); return { ok: true };
  });
  /* ----- fotos do atendimento e link de acompanhamento ----- */
  on('POST', '/pet/visits/:id/photos', async (ctx, req, P) => {
    need(ctx, 'pet.manage'); const v = getVisit(ctx, P.id), ph = photo((await readJson(req)).photo);
    if (!ph) fail(400, 'Envie a foto'); if (['canceled', 'no_show'].includes(v.status)) fail(409, 'Atendimento cancelado');
    if (D.get('SELECT count(*) n FROM pet_visit_photos WHERE visit_id=? AND archived_at IS NULL', v.id).n >= 8) fail(409, 'Máximo de 8 fotos por atendimento');
    const id = D.uuid(); D.run('INSERT INTO pet_visit_photos (id, company_id, visit_id, photo_data, created_by, created_at) VALUES (?,?,?,?,?,?)', id, ctx.company.id, v.id, ph, ctx.user.id, D.now());
    LOG(ctx, req, 'add_photo', 'pet_visit', v.id); return { id };
  });
  on('GET', '/pet/visits/:id/photos', (ctx, req, P) => {
    need(ctx, 'pet.view'); const v = getVisit(ctx, P.id);
    return { rows: D.all('SELECT id, created_at FROM pet_visit_photos WHERE visit_id=? AND archived_at IS NULL ORDER BY created_at', v.id).map(f => ({ ...f, url: `/api/public/pet-foto/${f.id}` })) };
  });
  on('POST', '/pet/visit-photos/:id/archive', (ctx, req, P) => {
    need(ctx, 'pet.manage'); const r = D.run('UPDATE pet_visit_photos SET archived_at=? WHERE id=? AND company_id=? AND archived_at IS NULL', D.now(), P.id, ctx.company.id); if (!r.changes) fail(404, 'Foto não encontrada');
    LOG(ctx, req, 'archive_photo', 'pet_visit_photo', P.id); return { ok: true };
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
    return { rows: D.all(`SELECT p.id, p.customer_id, p.name, p.species, p.breed, p.size, p.birth_date, p.allergies, p.updated_at, (p.photo_data IS NOT NULL) AS has_photo, c.name AS tutor, c.phone AS tutor_phone,
        (SELECT max(scheduled_at) FROM pet_visits v WHERE v.pet_id=p.id AND v.status='delivered') AS last_visit,
        (SELECT min(next_date) FROM pet_health h WHERE h.pet_id=p.id AND h.archived_at IS NULL AND h.next_date IS NOT NULL) AS next_dose
      FROM pet_pets p JOIN customers c ON c.id=p.customer_id WHERE ${where} ORDER BY p.name COLLATE NOCASE LIMIT 500`, ...a).map(p => ({ ...p, age_months: ageOf(p.birth_date), species_label: SPECIES[p.species] })) };
  });
  on('GET', '/pet/pets/:id', (ctx, req, P) => {
    need(ctx, 'pet.view'); const p = getPet(ctx, P.id), cid = ctx.company.id;
    return { ...p, photo_data: undefined, has_photo: !!p.photo_data, age_months: ageOf(p.birth_date), tutor: D.get('SELECT id, name, phone, email FROM customers WHERE id=?', p.customer_id),
      health: D.all('SELECT * FROM pet_health WHERE company_id=? AND pet_id=? AND archived_at IS NULL ORDER BY applied_date DESC', cid, p.id).map(healthRow),
      packages: D.all('SELECT k.*, s.name AS service FROM pet_packages k LEFT JOIN pet_services s ON s.id=k.service_id WHERE k.company_id=? AND k.pet_id=? ORDER BY k.status=\'active\' DESC, k.created_at DESC', cid, p.id),
      visits: D.all(`SELECT v.id, v.number, v.title, v.scheduled_at, v.status, v.price_cents, v.package_id, u.name AS professional FROM pet_visits v LEFT JOIN users u ON u.id=v.professional_user_id
        WHERE v.company_id=? AND v.pet_id=? ORDER BY v.scheduled_at DESC LIMIT 50`, cid, p.id).map(v => ({ ...v, status_label: STATUS[v.status] })),
      siblings: D.all('SELECT id, name FROM pet_pets WHERE company_id=? AND customer_id=? AND id<>? AND archived_at IS NULL ORDER BY name', cid, p.customer_id, p.id) };
  });
  on('POST', '/pet/pets', async (ctx, req) => {
    need(ctx, 'pet.manage'); const o = readPet(ctx, await readJson(req)), id = D.uuid(), t = D.now();
    D.run(`INSERT INTO pet_pets (id, company_id, ${PCOLS.join(',')}, created_at, updated_at) VALUES (?,?,${PCOLS.map(() => '?').join(',')},?,?)`, id, ctx.company.id, ...PCOLS.map(k => o[k]), t, t);
    if (o.photo !== undefined) D.run('UPDATE pet_pets SET photo_data=? WHERE id=?', o.photo, id);
    LOG(ctx, req, 'create', 'pet_pet', id, audit.diff(null, o)); return { id };
  });
  on('PUT', '/pet/pets/:id', async (ctx, req, P) => {
    need(ctx, 'pet.manage'); const old = getPet(ctx, P.id), b = await readJson(req);
    if (b.archive !== undefined) { D.run('UPDATE pet_pets SET archived_at=?, updated_at=? WHERE id=?', b.archive ? D.now() : null, D.now(), old.id); LOG(ctx, req, b.archive ? 'archive' : 'restore', 'pet_pet', old.id); return { ok: true }; }
    const o = readPet(ctx, b);
    D.run(`UPDATE pet_pets SET ${PCOLS.map(k => k + '=?').join(',')}, updated_at=? WHERE id=?`, ...PCOLS.map(k => o[k]), D.now(), old.id);
    if (o.photo !== undefined) D.run('UPDATE pet_pets SET photo_data=? WHERE id=?', o.photo, old.id);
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
    D.all('SELECT id FROM pet_visits WHERE company_id=? AND track_token IS NULL AND substr(scheduled_at,1,10)=?', ctx.company.id, day).forEach(v => D.run('UPDATE pet_visits SET track_token=? WHERE id=?', newToken(), v.id));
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
      D.run(`INSERT INTO pet_visits (id, company_id, number, ${VCOLS.join(',')}, track_token, created_by, created_at, updated_at) VALUES (?,?,?,${VCOLS.map(() => '?').join(',')},?,?,?,?)`, id, ctx.company.id, n, ...VCOLS.map(k => o[k]), newToken(), ctx.user.id, t, t);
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

/* ---------- páginas públicas: acompanhamento, fotos e agendamento online ---------- */
const petOn = cid => !!D.get("SELECT 1 FROM company_modules m JOIN companies c ON c.id=m.company_id WHERE m.company_id=? AND m.module_key='pet' AND m.enabled=1 AND c.archived_at IS NULL", cid);
function brandOf(cid) {
  const co = D.get('SELECT name FROM companies WHERE id=?', cid), br = D.get('SELECT b.display_name, b.logo_data, t.tokens_light FROM company_branding b LEFT JOIN themes t ON t.id=b.theme_id WHERE b.company_id=?', cid) || {};
  let primary = null; try { primary = JSON.parse(br.tokens_light || '{}').primary || null; } catch (_) {}
  return { footer: require('./whitelabel').footer(cid), company: br.display_name || co.name, logo: br.logo_data || null, primary };
}
function img(res, data) {
  const [, type, b64] = data.match(/^data:(image\/[a-z]+);base64,(.*)$/);
  res.writeHead(200, { 'content-type': type, 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' }); res.end(Buffer.from(b64, 'base64'));
}
async function publicApi(req, res, p) {
  const ip = ipOf(req);
  try {
    let m = p.match(/^\/api\/public\/pet-foto\/([0-9a-f-]{36})$/);
    if (m) { rateLimit('pubpetimg:' + ip, 600, 15 * 6e4); const f = D.get('SELECT photo_data, company_id FROM pet_visit_photos WHERE id=? AND archived_at IS NULL', m[1]); if (!f || !petOn(f.company_id)) fail(404, 'Foto não encontrada'); return img(res, f.photo_data); }
    m = p.match(/^\/api\/public\/pet-avatar\/([0-9a-f-]{36})$/);
    if (m) { rateLimit('pubpetimg:' + ip, 600, 15 * 6e4); const f = D.get('SELECT photo_data, company_id FROM pet_pets WHERE id=? AND archived_at IS NULL', m[1]); if (!f || !f.photo_data || !petOn(f.company_id)) fail(404, 'Foto não encontrada'); return img(res, f.photo_data); }
    m = p.match(/^\/api\/public\/acompanhar-pet\/([A-Za-z0-9_-]{16,40})$/);
    if (m) {
      rateLimit('pubpettrack:' + ip, 200, 15 * 6e4);
      const v = D.get(`SELECT v.*, p.name AS pet, p.id AS pet_id, (p.photo_data IS NOT NULL) AS has_avatar, c.name AS tutor FROM pet_visits v JOIN pet_pets p ON p.id=v.pet_id JOIN customers c ON c.id=v.customer_id WHERE v.track_token=?`, m[1]);
      if (!v || !petOn(v.company_id)) fail(404, 'Link inválido. Peça um novo ao petshop.');
      return send(res, 200, { ...brandOf(v.company_id), pet: v.pet, tutor: String(v.tutor).split(' ')[0], service: v.title, scheduled_at: v.scheduled_at, status: v.status, status_label: STATUS[v.status], pickup: !!v.pickup,
        avatar: v.has_avatar ? `/api/public/pet-avatar/${v.pet_id}` : null, steps: ['scheduled', 'checked_in', 'in_progress', 'ready', 'delivered'].map(k => ({ key: k, label: STATUS[k] })),
        photos: ['ready', 'delivered'].includes(v.status) ? D.all('SELECT id FROM pet_visit_photos WHERE visit_id=? AND archived_at IS NULL ORDER BY created_at', v.id).map(f => `/api/public/pet-foto/${f.id}`) : [] });
    }
    m = p.match(/^\/api\/public\/petshop\/([a-z0-9-]{3,40})(\/horarios|\/agendar)?$/); if (!m) fail(404, 'Não encontrado');
    rateLimit('pubpetbook:' + ip, 200, 15 * 6e4);
    const st0 = D.get('SELECT company_id FROM pet_settings WHERE slug=? AND online_enabled=1', m[1]);
    if (!st0 || !petOn(st0.company_id)) fail(404, 'Agendamento online indisponível.');
    const cid = st0.company_id, st = petSettings(cid);
    const services = D.all("SELECT id, name, kind, price_cents, duration_min FROM pet_services WHERE company_id=? AND archived_at IS NULL ORDER BY name COLLATE NOCASE", cid);
    if (!m[2]) {
      const days = []; for (let i = 0; i < 21; i++) { const d = addDays(today(), i); if ((st.hours[new Date(d + 'T12:00:00Z').getUTCDay()] || []).length) days.push(d); }
      return send(res, 200, { ...brandOf(cid), notice: st.notice, species: SPECIES, sizes: SIZES, services: services.map(s => ({ ...s, kind_label: KINDS[s.kind] })), days });
    }
    const q = new URL(req.url, 'http://x').searchParams;
    if (m[2] === '/horarios') {
      const svc = services.find(s => s.id === q.get('servico')), date = V.date(q.get('data'), 'Data');
      if (!svc || !date || date < today() || date > addDays(today(), 60)) fail(400, 'Escolha o serviço e a data');
      return send(res, 200, { times: freeSlots(cid, st, date, svc.duration_min) });
    }
    if (req.method !== 'POST') fail(405, 'Método não permitido');
    rateLimit('pubpetbook2:' + ip, 8, 60 * 6e4);
    const b = await readJson(req, 8000), svc = services.find(s => s.id === b.service_id), date = V.date(b.date, 'Data');
    if (!svc) fail(400, 'Escolha o serviço');
    if (!date || !/^\d{2}:\d{2}$/.test(b.time || '')) fail(400, 'Escolha data e horário');
    const name = V.str(b.name, { name: 'Seu nome', required: true, max: 120 }), phone = String(b.phone || '').replace(/\D/g, '');
    if (phone.length < 10 || phone.length > 13) fail(400, 'Informe um WhatsApp válido com DDD');
    const petName = V.str(b.pet_name, { name: 'Nome do pet', required: true, max: 80 }), species = V.oneOf(b.species, Object.keys(SPECIES), 'Espécie', 'dog'), size = b.size ? V.oneOf(b.size, Object.keys(SIZES), 'Porte') : null;
    const notes = V.str(b.notes, { name: 'Observações', max: 500 });
    let out;
    D.tx(() => {
      if (!freeSlots(cid, st, date, svc.duration_min).includes(b.time)) fail(409, 'Este horário acabou de ser ocupado. Escolha outro.');
      // tutor pelo telefone (últimos dígitos) e pet pelo nome; cria se não existir. Nada é revelado ao visitante.
      const tail = phone.slice(-9), cust = D.all('SELECT id, phone FROM customers WHERE company_id=? AND archived_at IS NULL AND phone IS NOT NULL', cid).find(c => String(c.phone).replace(/\D/g, '').endsWith(tail));
      const t = D.now(); let custId = cust && cust.id;
      if (!custId) { custId = D.uuid(); D.run('INSERT INTO customers (id, company_id, name, phone, notes, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', custId, cid, name, phone, 'Cadastrado pelo agendamento online do pet', t, t); }
      let pet = D.get('SELECT id FROM pet_pets WHERE company_id=? AND customer_id=? AND archived_at IS NULL AND lower(name)=lower(?)', cid, custId, petName);
      if (!pet) { pet = { id: D.uuid() }; D.run('INSERT INTO pet_pets (id, company_id, customer_id, name, species, size, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', pet.id, cid, custId, petName, species, size, t, t); }
      const id = D.uuid(), token = newToken(), n = (D.get('SELECT max(number) n FROM pet_visits WHERE company_id=?', cid).n || 0) + 1;
      D.run("INSERT INTO pet_visits (id, company_id, number, pet_id, customer_id, service_id, title, scheduled_at, price_cents, pickup, notes, track_token, source, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'online',?,?)",
        id, cid, n, pet.id, custId, svc.id, svc.name, `${date}T${b.time}`, svc.price_cents, V.bool(b.pickup) ? 1 : 0, notes, token, t, t);
      audit.log({ companyId: cid, action: 'online_booking', entity: 'pet_visit', entityId: id, changes: { pet: petName, servico: svc.name, quando: `${date} ${b.time}` }, ip });
      out = { ok: true, number: n, track_url: `/acompanhar-pet/${token}` };
    });
    return send(res, 200, out);
  } catch (e) {
    if (e && e.status) return send(res, e.status, { erro: e.message });
    console.error('[pet public]', e); return send(res, 500, { erro: 'Erro interno' });
  }
}

function summary(ctx) {
  const cid = ctx.company.id, t = today();
  const st = D.all("SELECT status, count(*) n FROM pet_visits WHERE company_id=? AND substr(scheduled_at,1,10)=? GROUP BY status", cid, t);
  return { pets: D.get('SELECT count(*) n FROM pet_pets WHERE company_id=? AND archived_at IS NULL', cid).n, today: Object.fromEntries(st.map(r => [r.status, r.n])),
    doses_overdue: D.get(`SELECT count(*) n FROM pet_health h JOIN pet_pets p ON p.id=h.pet_id WHERE h.company_id=? AND h.archived_at IS NULL AND p.archived_at IS NULL AND h.next_date < ?
      AND NOT EXISTS (SELECT 1 FROM pet_health n WHERE n.pet_id=h.pet_id AND n.kind=h.kind AND n.name=h.name AND n.archived_at IS NULL AND n.applied_date > h.applied_date)`, cid, t).n };
}
module.exports = { register, publicApi, summary, today, STATUS, SPECIES, KINDS, HEALTH };
