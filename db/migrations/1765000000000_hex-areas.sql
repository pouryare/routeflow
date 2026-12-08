-- Up Migration
-- rf: expand-only
-- squawk-ignore-file ban-drop-table

SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Saved hexagonal areas on the coverage map: a manager paints H3 cells, names the
-- set, and reuses it. visibility is the sharing choice made at save time:
-- private = only the saver; shared = every manager in the organization.
-- group_id is the optional territory tag. Assigning customers to that group is a
-- separate, explicit, owner-only action in the API — never a side effect of saving.

CREATE TABLE hex_areas (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id bigint NOT NULL REFERENCES organizations(id),
  created_by bigint NOT NULL REFERENCES users(id),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  res bigint NOT NULL CHECK (res IN (7, 8)),
  visibility text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'shared')),
  group_id bigint REFERENCES groups(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE hex_area_cells (
  area_id bigint NOT NULL REFERENCES hex_areas(id) ON DELETE CASCADE,
  h3 text NOT NULL CHECK (length(h3) = 15),
  PRIMARY KEY (area_id, h3)
);

CREATE INDEX hex_areas_org_creator_idx ON hex_areas (organization_id, created_by);
CREATE INDEX hex_area_cells_h3_idx ON hex_area_cells (h3);

GRANT SELECT, INSERT, UPDATE, DELETE ON hex_areas TO routeflow_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON hex_area_cells TO routeflow_app;

-- Row-level security, same net as every other organization_id table
-- (1761500000000_row-level-security.sql): the app role sees only its
-- company's areas; hex_area_cells has no organization_id of its own and
-- is covered through hex_areas by the app's own WHERE clause.
ALTER TABLE hex_areas ENABLE ROW LEVEL SECURITY;
CREATE POLICY rf_company ON hex_areas USING (rf_scope_allows(organization_id)) WITH CHECK (rf_scope_allows(organization_id));
CREATE POLICY rf_shared ON hex_areas FOR SELECT USING (organization_id IS NULL);

-- Down Migration
DROP POLICY IF EXISTS rf_shared ON hex_areas;
DROP POLICY IF EXISTS rf_company ON hex_areas;
DROP TABLE IF EXISTS hex_area_cells;
DROP TABLE IF EXISTS hex_areas;
