-- Up Migration
-- rf: expand-only
-- squawk-ignore-file ban-drop-column
SET lock_timeout = '5s';
SET statement_timeout = '30s';
ALTER TABLE orders ADD COLUMN historical_invoice_reference text;
ALTER TABLE deliveries ADD COLUMN historical_journal_id bigint;
ALTER TABLE deliveries ADD COLUMN historical_driver_user_id bigint;

-- Down Migration
ALTER TABLE deliveries DROP COLUMN historical_driver_user_id;
ALTER TABLE deliveries DROP COLUMN historical_journal_id;
ALTER TABLE orders DROP COLUMN historical_invoice_reference;
