-- rf: expand-only
-- squawk-ignore-file ban-drop-column
-- Up Migration
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';
ALTER TABLE users ADD COLUMN additional_group_ids bigint[] NOT NULL DEFAULT '{}';

CREATE OR REPLACE TRIGGER audit_users_update AFTER UPDATE ON users FOR EACH ROW WHEN (OLD.username IS DISTINCT FROM NEW.username OR OLD.role IS DISTINCT FROM NEW.role OR OLD.active IS DISTINCT FROM NEW.active OR OLD.group_id IS DISTINCT FROM NEW.group_id OR OLD.additional_group_ids IS DISTINCT FROM NEW.additional_group_ids OR OLD.must_change_password IS DISTINCT FROM NEW.must_change_password OR OLD.phone IS DISTINCT FROM NEW.phone) EXECUTE FUNCTION rf_audit('username', 'role', 'active', 'group_id', 'additional_group_ids', 'must_change_password', 'phone');
CREATE OR REPLACE TRIGGER audit_users_row AFTER INSERT OR DELETE ON users FOR EACH ROW EXECUTE FUNCTION rf_audit('username', 'role', 'active', 'group_id', 'additional_group_ids', 'must_change_password', 'phone');

-- Down Migration
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '15s';
CREATE OR REPLACE TRIGGER audit_users_update AFTER UPDATE ON users FOR EACH ROW WHEN (OLD.username IS DISTINCT FROM NEW.username OR OLD.role IS DISTINCT FROM NEW.role OR OLD.active IS DISTINCT FROM NEW.active OR OLD.group_id IS DISTINCT FROM NEW.group_id OR OLD.must_change_password IS DISTINCT FROM NEW.must_change_password OR OLD.phone IS DISTINCT FROM NEW.phone) EXECUTE FUNCTION rf_audit('username', 'role', 'active', 'group_id', 'must_change_password', 'phone');
CREATE OR REPLACE TRIGGER audit_users_row AFTER INSERT OR DELETE ON users FOR EACH ROW EXECUTE FUNCTION rf_audit('username', 'role', 'active', 'group_id', 'must_change_password', 'phone');
ALTER TABLE users DROP COLUMN additional_group_ids;
