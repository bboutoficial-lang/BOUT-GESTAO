-- White Label: marca própria nas páginas públicas, relatórios e documentos (sem "Powered by BOUT" quando contratado).
-- Logo, nome e cores continuam em company_branding (Aparência); aqui ficam só as opções da marca própria.
CREATE TABLE wl_settings (
  company_id TEXT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  hide_bout INTEGER NOT NULL DEFAULT 0 CHECK (hide_bout IN (0,1)),
  footer_text TEXT CHECK (footer_text IS NULL OR length(footer_text) <= 120),
  support_email TEXT CHECK (support_email IS NULL OR length(support_email) <= 160),
  support_phone TEXT CHECK (support_phone IS NULL OR length(support_phone) <= 30),
  report_logo INTEGER NOT NULL DEFAULT 1 CHECK (report_logo IN (0,1)),
  report_footer TEXT CHECK (report_footer IS NULL OR length(report_footer) <= 160),
  custom_domain TEXT CHECK (custom_domain IS NULL OR length(custom_domain) <= 120),
  domain_requested_at TEXT,
  updated_by TEXT REFERENCES users(id),
  updated_at TEXT NOT NULL
);
