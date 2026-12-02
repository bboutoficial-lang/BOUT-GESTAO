-- BOUT Restaurant: fotos no cardápio, cardápio digital por QR (geral e por mesa), pedido pelo QR da mesa (opcional)
-- e chamada de garçom.
ALTER TABLE rst_items ADD COLUMN photo_data TEXT;                  -- imagem (data URL JPG/PNG/WEBP, comprimida no navegador)
ALTER TABLE rst_settings ADD COLUMN menu_token TEXT;               -- link do cardápio geral (sem mesa)
ALTER TABLE rst_settings ADD COLUMN qr_orders INTEGER NOT NULL DEFAULT 0 CHECK (qr_orders IN (0,1));
ALTER TABLE rst_tables ADD COLUMN qr_token TEXT;                   -- código impresso no QR da mesa
ALTER TABLE rst_tables ADD COLUMN call_at TEXT;                    -- cliente chamou o garçom
ALTER TABLE rst_order_items ADD COLUMN source TEXT NOT NULL DEFAULT 'staff' CHECK (source IN ('staff','qr'));
CREATE UNIQUE INDEX rst_settings_menu_token ON rst_settings(menu_token) WHERE menu_token IS NOT NULL;
CREATE UNIQUE INDEX rst_tables_qr_token ON rst_tables(qr_token) WHERE qr_token IS NOT NULL;
