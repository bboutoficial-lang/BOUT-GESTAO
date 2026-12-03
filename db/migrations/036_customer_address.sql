-- Endereço completo do cliente com CEP (preenchido automaticamente pela busca de CEP). A coluna city já existia.
ALTER TABLE customers ADD COLUMN zip TEXT CHECK (zip IS NULL OR zip GLOB '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]');
ALTER TABLE customers ADD COLUMN street TEXT CHECK (street IS NULL OR length(street) <= 160);
ALTER TABLE customers ADD COLUMN number TEXT CHECK (number IS NULL OR length(number) <= 20);
ALTER TABLE customers ADD COLUMN complement TEXT CHECK (complement IS NULL OR length(complement) <= 80);
ALTER TABLE customers ADD COLUMN district TEXT CHECK (district IS NULL OR length(district) <= 80);
ALTER TABLE customers ADD COLUMN state TEXT CHECK (state IS NULL OR length(state) = 2);
