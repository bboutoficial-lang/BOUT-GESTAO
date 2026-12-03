-- BOUT Commerce · Mercado Livre direto do BOUT: anúncio publicado/importado (link e situação no canal),
-- envio automático do estoque (desligado por padrão nos importados) e último envio de preço/estoque.
ALTER TABLE cm_listings ADD COLUMN permalink TEXT CHECK (permalink IS NULL OR length(permalink) <= 300);
ALTER TABLE cm_listings ADD COLUMN ext_status TEXT CHECK (ext_status IS NULL OR length(ext_status) <= 30);
ALTER TABLE cm_listings ADD COLUMN sync_stock INTEGER NOT NULL DEFAULT 0 CHECK (sync_stock IN (0,1));
ALTER TABLE cm_listings ADD COLUMN pushed_qty INTEGER;
ALTER TABLE cm_listings ADD COLUMN last_push_at TEXT;
ALTER TABLE cm_listings ADD COLUMN last_push_error TEXT CHECK (last_push_error IS NULL OR length(last_push_error) <= 300);
CREATE INDEX cm_listings_ext ON cm_listings(company_id, channel_id, external_id);
