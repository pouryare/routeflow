-- Up Migration
-- rf: expand-only
-- squawk-ignore-file ban-drop-column
SET lock_timeout = '5s';
SET statement_timeout = '30s';
ALTER TABLE organizations ADD COLUMN historical_entry_policy jsonb;
CREATE TRIGGER audit_organizations_historical_entry_policy
  AFTER UPDATE ON organizations FOR EACH ROW
  WHEN (OLD.historical_entry_policy IS DISTINCT FROM NEW.historical_entry_policy)
  EXECUTE FUNCTION rf_audit('historical_entry_policy');

-- Down Migration
DROP TRIGGER audit_organizations_historical_entry_policy ON organizations;
ALTER TABLE organizations DROP COLUMN historical_entry_policy;
