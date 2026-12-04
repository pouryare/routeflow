-- Up Migration
-- rf: expand-only
-- Formatting is separate from message text so existing messages and clients stay readable.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
ALTER TABLE chat_messages ADD COLUMN text_style text;
ALTER TABLE chat_messages ADD COLUMN format_ranges text;

-- Down Migration
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
-- squawk-ignore ban-drop-column
ALTER TABLE chat_messages DROP COLUMN text_style;
-- squawk-ignore ban-drop-column
ALTER TABLE chat_messages DROP COLUMN format_ranges;
