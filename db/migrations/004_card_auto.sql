-- Forma de cobrança da assinatura: 'manual' (Pix, boleto ou cartão a cada fatura) ou 'card_auto'
-- (cartão de crédito cobrado automaticamente todo mês pelo Asaas; o cartão é informado na página do Asaas e nunca passa pelo BOUT Business).
ALTER TABLE subscriptions ADD COLUMN payment_mode TEXT NOT NULL DEFAULT 'manual' CHECK (payment_mode IN ('manual','card_auto'));
