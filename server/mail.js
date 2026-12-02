'use strict';
// Envio de e-mails transacionais. Só funciona com um provedor configurado (hoje: Resend, via HTTP).
// Sem configuração, nada é simulado: as rotas informam que o envio não está disponível.

const configured = () => !!(process.env.RESEND_API_KEY && process.env.MAIL_FROM);

async function sendMail({ to, subject, text }) {
  if (!configured()) return { sent: false, reason: 'not_configured' };
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: process.env.MAIL_FROM, to: [to], subject, text }),
  });
  if (!r.ok) { const body = await r.text().catch(() => ''); console.error('[mail] falha', r.status, body.slice(0, 200)); return { sent: false, reason: 'provider_error' }; }
  return { sent: true };
}

module.exports = { configured, sendMail };
