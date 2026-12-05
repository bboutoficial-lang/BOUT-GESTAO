-- Autopeças: o pedido de balcão entregue registra o dinheiro (recebido agora, a prazo ou sem cobrança) e o lançamento
-- no BOUT Finance. Antes a entrega só baixava o estoque e a venda não aparecia no financeiro.
ALTER TABLE ap_requests ADD COLUMN total_cents INTEGER CHECK (total_cents IS NULL OR total_cents >= 0);
ALTER TABLE ap_requests ADD COLUMN payment TEXT CHECK (payment IS NULL OR payment IN ('now','later','none'));
ALTER TABLE ap_requests ADD COLUMN payment_method TEXT CHECK (payment_method IS NULL OR payment_method IN ('pix','boleto','cash','credit_card','debit_card','transfer','check','other'));
ALTER TABLE ap_requests ADD COLUMN fin_entry_id TEXT;
