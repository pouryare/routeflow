-- Up Migration
-- rf: expand-only
SET lock_timeout = '5s';
ALTER TABLE organizations ADD COLUMN discount_policy jsonb;
ALTER TABLE order_discounts ADD COLUMN pricing_snapshot text;
CREATE TRIGGER audit_organizations_discount_policy
  AFTER UPDATE ON organizations FOR EACH ROW
  WHEN (OLD.discount_policy IS DISTINCT FROM NEW.discount_policy)
  EXECUTE FUNCTION rf_audit('discount_policy');

-- Down Migration
DROP TRIGGER audit_organizations_discount_policy ON organizations;
ALTER TABLE order_discounts DROP COLUMN pricing_snapshot;
ALTER TABLE organizations DROP COLUMN discount_policy;
