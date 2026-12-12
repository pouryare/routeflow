-- Up Migration
-- rf: expand-only
-- squawk-ignore-file ban-drop-column
SET lock_timeout = '5s';
SET statement_timeout = '30s';
ALTER TABLE order_lines ADD COLUMN historical_batch_id bigint;
ALTER TABLE orders ADD COLUMN historical_tax_toman bigint;

-- Down Migration
ALTER TABLE orders DROP COLUMN historical_tax_toman;
ALTER TABLE order_lines DROP COLUMN historical_batch_id;
