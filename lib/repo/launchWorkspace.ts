import { cashOpenings, periodComparison } from "./launchPeriods";
import { randomUUID } from "node:crypto";
import { getDb } from "@/lib/db";
import { LaunchError, launchSetup, lockLaunchDraft } from "@/lib/repo/launchSetup";

type Choice = { id: string; label: string };
type OpeningSummary = { id: string; kind: string; value: number | null; label: string; note: string | null; corrected: number | null };

export async function launchWorkspace(org: number, user: number, owner: boolean) {
  const db = getDb();
  const setup = await launchSetup(org);
  if (!setup) return { setup: null };
  const access = [org, setup.id, owner, user] as const;
  const [customers, facilities, products, packaging, staff, entries, archive, assignments] = await Promise.all([
    db.prepare(`WITH t AS (SELECT ?::bigint AS org, ?::uuid AS setup, ?::boolean AS owner, ?::bigint AS actor)
      SELECT c.id::text AS id, c.business_name || ' · ' || c.customer_code AS label
      FROM customers c, t WHERE c.organization_id = t.org AND c.merged_into_id IS NULL
      AND (t.owner OR EXISTS (SELECT 1 FROM launch_assignments a WHERE a.organization_id = t.org
      AND a.setup_id = t.setup AND a.assignee_id = t.actor AND a.customer_id = c.id))
      ORDER BY c.business_name,c.id`).all(...access),
    db.prepare(`WITH t AS (SELECT ?::bigint AS org, ?::uuid AS setup, ?::boolean AS owner, ?::bigint AS actor)
      SELECT f.id::text AS id, f.name AS label FROM facilities f, t WHERE f.organization_id = t.org
      AND (t.owner OR EXISTS (SELECT 1 FROM launch_assignments a WHERE a.organization_id = t.org
      AND a.setup_id = t.setup AND a.assignee_id = t.actor AND a.facility_id = f.id))
      ORDER BY f.name,f.id`).all(...access),
    db.prepare("SELECT id::text AS id, name || ' · ' || base_unit AS label FROM products WHERE organization_id = ? AND active = 1 ORDER BY name,id").all(org),
    db.prepare(`SELECT k.id::text AS id,k.name AS label,k.product_id::text AS "productId" FROM packagings k
      JOIN products p ON p.id = k.product_id WHERE p.organization_id = ? AND p.active = 1 AND k.active = 1 ORDER BY p.name,k.name`).all(org),
    owner ? db.prepare("SELECT id::text AS id, display_name AS label FROM users WHERE organization_id = ? AND active = 1 ORDER BY display_name,id").all(org) : [],
    db.prepare(`WITH t AS (SELECT ?::bigint AS org, ?::uuid AS setup, ?::boolean AS owner, ?::bigint AS actor)
      SELECT e.id,e.kind,e.quantity::float8 AS value,e.note,
        COALESCE(c.business_name,concat_ws(' · ',f.name,p.name)) AS label,
        (SELECT x.after_qty::float8 FROM launch_opening_corrections x WHERE x.organization_id = t.org AND x.opening_id = e.id
          ORDER BY x.recorded_at DESC,x.id DESC LIMIT 1) AS corrected
      FROM launch_opening_entries e CROSS JOIN t
      LEFT JOIN customers c ON c.organization_id = e.organization_id AND c.id = e.customer_id
      LEFT JOIN facilities f ON f.organization_id = e.organization_id AND f.id = e.facility_id
      LEFT JOIN products p ON p.organization_id = e.organization_id AND p.id = e.product_id
      WHERE e.organization_id = t.org AND e.setup_id = t.setup
        AND (t.owner OR EXISTS (SELECT 1 FROM launch_assignments a WHERE a.organization_id = t.org
          AND a.setup_id = t.setup AND a.assignee_id = t.actor
          AND a.customer_id IS NOT DISTINCT FROM e.customer_id AND a.facility_id IS NOT DISTINCT FROM e.facility_id))
      ORDER BY label,e.kind LIMIT 2500`).all(...access),
    owner && setup.activatedAt ? db.prepare(`SELECT record_kind AS id,count(*)::int AS count FROM launch_archive_records
      WHERE organization_id = ? AND setup_id = ?::uuid GROUP BY record_kind ORDER BY record_kind`).all(org, setup.id) : [],
    owner && !setup.activatedAt ? db.prepare(`SELECT a.id,u.display_name AS assignee, COALESCE(c.business_name,f.name) AS label
      FROM launch_assignments a JOIN users u ON u.id = a.assignee_id AND u.organization_id = a.organization_id
      LEFT JOIN customers c ON c.id = a.customer_id AND c.organization_id = a.organization_id
      LEFT JOIN facilities f ON f.id = a.facility_id AND f.organization_id = a.organization_id
      WHERE a.organization_id = ? AND a.setup_id = ?::uuid ORDER BY label`).all(org,setup.id) : [],
  ]);
  return { setup, cash: owner && setup.activatedAt ? await cashOpenings(org) : [], extension: owner && setup.activatedAt ? await periodComparison(org,setup.id) : null, customers: customers as Choice[], facilities: facilities as Choice[], products: products as Choice[],
    packaging: packaging as (Choice & { productId: string })[], staff: staff as Choice[], entries: entries as OpeningSummary[],
    archive: archive as { id: string; count: number }[], assignments: assignments as { id: string; assignee: string; label: string }[] };
}

export async function assignLaunchEntry(org: number, setup: string, by: number, target: "customer" | "facility", id: number, assignee: number | null) {
  const db = getDb();
  await db.tx(async () => {
    await lockLaunchDraft(org,setup);
    const customer = target === "customer" ? id : null;
    const facility = target === "facility" ? id : null;
    if (assignee === null) {
      await db.prepare(`DELETE FROM launch_assignments WHERE organization_id = ? AND setup_id = ?::uuid
        AND customer_id IS NOT DISTINCT FROM ?::bigint AND facility_id IS NOT DISTINCT FROM ?::bigint`).run(org,setup,customer,facility);
      return;
    }
    const source = target === "customer" ? "customers" : "facilities";
    const row = await db.prepare(`
      INSERT INTO launch_assignments (id,organization_id,setup_id,customer_id,facility_id,assignee_id,assigned_by)
      SELECT ?::uuid,u.organization_id,?::uuid,?::bigint,?::bigint,u.id,?
      FROM users u JOIN ${source} t ON t.organization_id = u.organization_id AND t.id = ?
      WHERE u.organization_id = ? AND u.id = ? AND u.active = 1
      ON CONFLICT (organization_id,setup_id,customer_id,facility_id)
      DO UPDATE SET assignee_id = excluded.assignee_id,assigned_by = excluded.assigned_by
    `).run(randomUUID(),setup,customer,facility,by,id,org,assignee);
    if (!row.changes) throw new LaunchError("همکار یا پرونده پیدا نشد");
  });
}
