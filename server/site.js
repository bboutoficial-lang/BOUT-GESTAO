'use strict';
// Página pública do BOUT Business (renderizada no servidor para o Google), robots.txt e sitemap.xml.
// O aplicativo fica em /entrar e não é indexado.
const D = require('./db');
const C = require('./catalog');
const { SECURITY_HEADERS } = require('./http');
const annualCents = c => Math.round(c * 12 * 0.9); // mesmo cálculo de server/billing.js (10% de desconto no anual)

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const origin = req => (process.env.PUBLIC_URL || `http://${req.headers.host}`).replace(/\/$/, '');
const MARK = '<svg viewBox="140 250 960 720" fill="currentColor" aria-hidden="true"><path d="M202 360H858C960 360 1045 410 1045 485C1045 535 1005 578 955 602C1015 618 1058 660 1058 712C1058 795 970 853 858 853H378L500 730H833C852 730 866 716 866 701C866 686 852 672 833 672H543L663 548H833C852 548 866 534 866 517C866 500 852 485 833 485H340Z"/><path d="M406 550H604L379 771H186Z"/></svg>';

const FAQ = [
  ['O que é o BOUT Business?', 'É o sistema de gestão empresarial da BOUT Marketing & Consulting. Reúne indicadores, clientes, tarefas e equipe em um só lugar e é entregue junto com consultoria e conteúdo educativo, no modelo Software with a Service (SWaS).'],
  ['Para quais empresas ele serve?', 'Para empresas de serviços, comércio e saúde: clínicas, fisioterapia, odontologia, estética, academias, lojas, oficinas, e-commerces, agências, consultorias e escritórios. Cada empresa ativa apenas os módulos que usa.'],
  ['Posso usar as cores e o logo da minha empresa?', 'Sim. O proprietário escolhe um tema pronto ou cria o próprio, envia logo e ícone e define o nome comercial. O sistema confere o contraste das cores para manter tudo legível.'],
  ['Funciona no celular?', 'Sim. O BOUT Business funciona no navegador do computador, do tablet e do celular, e pode ser instalado como aplicativo na tela inicial.'],
  ['Os dados da minha empresa ficam separados?', 'Sim. Cada empresa tem um ambiente próprio, e o acesso é verificado no servidor em cada operação. As senhas são guardadas criptografadas e há verificação em duas etapas.'],
  ['Como funciona o pagamento?', 'Os planos podem ser mensais ou anuais (com 10% de desconto) e são pagos no cartão de crédito, com renovação automática. Você recebe um aviso 10 dias antes de cada renovação e pode cancelar quando quiser. O cartão é informado em página segura do gateway; o BOUT Business não guarda dados de cartão. Serviços avulsos, como implantação, podem ser cobrados uma única vez.'],
];

function home(req, res) {
  const O = origin(req);
  const plans = D.all('SELECT id, name, price_cents FROM plans WHERE active=1 ORDER BY sort');
  const benefits = D.all('SELECT plan_id, benefit FROM plan_benefits ORDER BY sort');
  const mods = D.all('SELECT key, name, description, status, category FROM modules ORDER BY sort');
  const ready = mods.filter(m => m.status === 'available'), soon = mods.filter(m => m.status !== 'available');
  const wa = String(process.env.CONTACT_WHATSAPP || '').replace(/\D/g, '');
  const mail = process.env.CONTACT_EMAIL || '';
  const contactHref = wa ? `https://wa.me/${wa}?text=${encodeURIComponent('Olá! Quero conhecer o BOUT Business.')}` : mail ? `mailto:${mail}?subject=${encodeURIComponent('Quero conhecer o BOUT Business')}` : null;
  const signup = process.env.ALLOW_SIGNUP === '1';
  const cta = contactHref ? { href: contactHref, t: 'Falar com a BOUT', ext: true } : signup ? { href: '/entrar', t: 'Criar conta' } : { href: '/entrar', t: 'Entrar' };
  const title = 'BOUT Business · Sistema de gestão empresarial com consultoria | BOUT';
  const desc = 'Sistema de gestão empresarial da BOUT: clientes, tarefas, equipe e indicadores em um só lugar, com consultoria, identidade visual da sua marca e app para celular.';
  const ld = [
    { '@context': 'https://schema.org', '@type': 'Organization', name: 'BOUT Marketing & Consulting', url: O + '/', logo: O + '/icon-512.png', ...(mail ? { email: mail } : {}) },
    { '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: 'BOUT Business', applicationCategory: 'BusinessApplication', operatingSystem: 'Web, Android, iOS, Windows, macOS', inLanguage: 'pt-BR', url: O + '/', description: desc,
      offers: plans.filter(p => p.price_cents != null).map(p => ({ '@type': 'Offer', name: p.name, price: (p.price_cents / 100).toFixed(2), priceCurrency: 'BRL', category: 'subscription' })) },
    { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: FAQ.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
  ];
  const html = `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(O)}/">
<meta name="robots" content="index,follow,max-image-preview:large">
${process.env.GOOGLE_SITE_VERIFICATION ? `<meta name="google-site-verification" content="${esc(process.env.GOOGLE_SITE_VERIFICATION)}">` : ''}
<meta property="og:type" content="website"><meta property="og:locale" content="pt_BR"><meta property="og:site_name" content="BOUT Business">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${esc(O)}/"><meta property="og:image" content="${esc(O)}/icon-512.png">
<meta name="twitter:card" content="summary"><meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${esc(desc)}">
<meta name="theme-color" content="#101010">
<link rel="icon" href="/icon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/icon-180.png"><link rel="manifest" href="/manifest.webmanifest">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/css/site.css">
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>
<script src="/js/site.js" defer></script>
</head><body>
<header class="nav"><div class="wrap"><a class="brand" href="/" aria-label="BOUT Business, início"><span class="mk">${MARK}</span>BOUT <small>Business</small></a>
<nav aria-label="Seções"><a href="#modulos">Módulos</a><a href="#planos">Planos</a><a href="#perguntas">Perguntas</a></nav>
<a class="btn ghost" href="/entrar">Entrar</a></div></header>
<main>
<section class="hero"><div class="bg" aria-hidden="true"><i class="o1"></i><i class="o2"></i><i class="o3"></i><div class="grid"></div></div>
 <div class="wrap hero-in">
  <div class="hero-txt"><p class="eyebrow">BOUT Marketing &amp; Consulting</p>
   <h1>Sistema de gestão empresarial <span class="shine">com consultoria</span>, em um só lugar.</h1>
   <p class="lead">Clientes, tarefas, equipe e indicadores da sua empresa no BOUT Business, com a identidade da sua marca e o acompanhamento de consultores da BOUT.</p>
   <div class="ctas"><a class="btn primary" href="${esc(cta.href)}"${cta.ext ? ' rel="noopener" target="_blank"' : ''}>${esc(cta.t)}</a><a class="btn ghost" href="#planos">Ver planos</a></div>
   <ul class="ticks"><li>Funciona no computador e no celular</li><li>Dados de cada empresa separados</li><li>Plano anual com 10% de desconto</li></ul></div>
  <figure class="mock" aria-label="Ilustração da tela inicial do BOUT Business">
   <div class="mock-sb"><span class="mk sm">${MARK}</span><i class="on"></i><i></i><i></i><i></i></div>
   <div class="mock-m"><b>Visão geral</b><div class="k"><span><small>Clientes ativos</small><strong>—</strong></span><span><small>Tarefas abertas</small><strong>—</strong></span></div>
   <div class="bars"><i style="height:38%"></i><i style="height:55%"></i><i style="height:42%"></i><i style="height:70%"></i><i style="height:60%"></i><i style="height:86%"></i><i style="height:74%"></i></div></div>
   <figcaption>Ilustração. No sistema, todos os números vêm dos dados da sua empresa.</figcaption></figure>
 </div></section>

<section class="sec" id="swas"><div class="wrap two">
 <div><p class="eyebrow">Software with a Service</p><h2>Mais que um software: gestão com acompanhamento.</h2></div>
 <div class="cols3"><article><h3>Software</h3><p>Um sistema modular que cresce com a empresa: você ativa só o que usa e mantém tudo no mesmo cadastro.</p></article>
 <article><h3>Consultoria</h3><p>Consultores da BOUT ajudam a organizar processos, metas e planos de ação, conforme o plano contratado.</p></article>
 <article><h3>Educação</h3><p>Videoaulas e conteúdos de gestão, vendas, marketing e finanças para a equipe evoluir junto.</p></article></div>
</div></section>

<section class="sec alt" id="modulos"><div class="wrap">
 <p class="eyebrow">Módulos</p><h2>Comece pelo essencial. Ative o resto quando precisar.</h2>
 <div class="mods">${ready.map(m => `<article class="mod"><span class="tag ok">Disponível</span><h3>${esc(m.name)}</h3><p>${esc(m.description)}</p></article>`).join('')}</div>
 <h3 class="soon-h">Em desenvolvimento</h3>
 <ul class="soon">${soon.map(m => `<li><b>${esc(m.name)}</b><span>${esc(m.description)}</span></li>`).join('')}</ul>
</div></section>

<section class="sec" id="segmentos"><div class="wrap two">
 <div><p class="eyebrow">Para quem é</p><h2>Feito para empresas de diferentes segmentos.</h2><p class="muted">No primeiro acesso, o BOUT Business pergunta como a sua empresa funciona e recomenda módulos e um visual para o seu segmento.</p></div>
 <ul class="chips">${C.SEGMENTS.filter(s => s.key !== 'outro').map(s => `<li>${esc(s.name)}</li>`).join('')}</ul>
</div></section>

<section class="sec alt" id="diferenciais"><div class="wrap">
 <p class="eyebrow">Por que BOUT Business</p><h2>Simples para a equipe. Seguro para a empresa.</h2>
 <div class="cols4">
  <article><h3>Sua marca</h3><p>Temas prontos ou cores próprias, logo e nome comercial, com verificação automática de contraste.</p></article>
  <article><h3>Várias empresas e unidades</h3><p>Troque de empresa em um clique, convide a equipe e defina o que cada função pode ver e fazer.</p></article>
  <article><h3>Segurança</h3><p>Senhas criptografadas, verificação em duas etapas, registro de alterações e dados separados por empresa.</p></article>
  <article><h3>App no celular</h3><p>Instale na tela inicial e use Meu Dia, clientes e tarefas de qualquer lugar.</p></article>
 </div></div></section>

<section class="sec" id="planos"><div class="wrap">
 <p class="eyebrow">Planos</p><h2>Planos mensais com consultoria incluída.</h2>
 <div class="plans">${plans.map((p, i) => `<article class="plan ${i === 1 ? 'hl' : ''}"><h3>${esc(p.name)}</h3><p class="price">${p.price_cents == null ? 'Sob consulta' : `${brl(p.price_cents)}<small>/mês</small>`}</p>${p.price_cents != null ? `<p class="annual">ou <b>${brl(annualCents(p.price_cents))}/ano</b> no plano anual · 10% de desconto</p>` : ''}
  <ul>${benefits.filter(b => b.plan_id === p.id).map(b => `<li>${esc(b.benefit)}</li>`).join('')}</ul></article>`).join('')}</div>
 <p class="muted small">Assinatura mensal ou anual (10% de desconto) no cartão de crédito, com renovação automática, aviso 10 dias antes e cancelamento quando quiser. Serviços avulsos, como implantação, marketing, jurídico e contábil, podem ser contratados à parte.</p>
</div></section>

<section class="sec alt" id="perguntas"><div class="wrap narrow">
 <p class="eyebrow">Perguntas frequentes</p><h2>Dúvidas comuns</h2>
 ${FAQ.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}
</div></section>

<section class="cta-end"><div class="wrap"><h2>Sua empresa. Suas necessidades. Seu sistema.</h2><div class="ctas"><a class="btn primary" href="${esc(cta.href)}"${cta.ext ? ' rel="noopener" target="_blank"' : ''}>${esc(cta.t)}</a><a class="btn ghost" href="/entrar">Já sou cliente</a></div></div></section>
</main>
<footer class="foot"><div class="wrap"><span class="brand sm"><span class="mk">${MARK}</span>BOUT <small>Business</small></span><span>© ${new Date().getFullYear()} BOUT Marketing &amp; Consulting</span>${mail ? `<a href="mailto:${esc(mail)}">${esc(mail)}</a>` : ''}<a href="/entrar">Entrar</a></div></footer>
</body></html>`;
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300', ...SECURITY_HEADERS,
    'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'" });
  res.end(html);
}

function robots(req, res) {
  const O = origin(req);
  res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' });
  res.end(`User-agent: *\nAllow: /\nDisallow: /entrar\nDisallow: /api/\n\nSitemap: ${O}/sitemap.xml\n`);
}

function sitemap(req, res) {
  const O = origin(req);
  res.writeHead(200, { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' });
  res.end(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${esc(O)}/</loc><changefreq>weekly</changefreq><priority>1.0</priority></url>\n</urlset>\n`);
}

module.exports = { home, robots, sitemap };
