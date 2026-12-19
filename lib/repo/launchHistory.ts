import { getDb } from "@/lib/db";
import { tehranTodayIso } from "@/lib/jalali";
import type { HistoryEvidence } from "@/lib/launch/reconciliation";
import { LaunchError,launchSetup } from "@/lib/repo/launchSetup";

export async function stageLaunchEvidence(org:number,by:number,input:HistoryEvidence) {
  const setup = await launchSetup(org);
  if (!setup?.activatedAt || input.day >= tehranTodayIso(new Date(setup.cutoverAt))) {
    throw new LaunchError("مدرک باید مربوط به پیش از آغاز دوره باشد");
  }
  const db = getDb();
  return await db.tx(async () => {
    if (input.customer !== null && !await db.prepare(`
      SELECT id::text AS id FROM customers WHERE organization_id = ? AND id = ?
      UNION ALL SELECT record_key AS id FROM launch_archive_records
        WHERE organization_id = ? AND setup_id = ?::uuid AND record_kind = 'customers' AND record_key = ?::text
    `).get(org,input.customer,org,setup.id,input.customer)) throw new LaunchError("مشتری در شرکت پیدا نشد");
    if (input.facility !== null && !await db.prepare("SELECT id FROM facilities WHERE organization_id = ? AND id = ?").get(org,input.facility)) {
      throw new LaunchError("انبار در شرکت پیدا نشد");
    }
    if (input.product !== null && !await db.prepare("SELECT id FROM products WHERE organization_id = ? AND id = ?").get(org,input.product)) {
      throw new LaunchError("کالا در شرکت پیدا نشد");
    }
    await db.prepare(`
      INSERT INTO launch_history_evidence (id,organization_id,setup_id,business_day,kind,customer_id,facility_id,product_id,
        signed_qty,reference,evidence,submitted_by)
      VALUES (?::uuid,?,?::uuid,?::date,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING
    `).run(input.id,org,setup.id,input.day,input.kind,input.customer,input.facility,input.product,input.signed,input.reference,input.evidence,by);
    const row = await db.prepare(`
      SELECT id,status FROM launch_history_evidence WHERE organization_id = ? AND setup_id = ?::uuid AND id = ?::uuid
        AND submitted_by = ? AND business_day = ?::date AND kind = ?
        AND customer_id IS NOT DISTINCT FROM ?::bigint AND facility_id IS NOT DISTINCT FROM ?::bigint
        AND product_id IS NOT DISTINCT FROM ?::bigint AND signed_qty = ? AND reference = ? AND evidence = ?
    `).get(org,setup.id,input.id,by,input.day,input.kind,input.customer,input.facility,input.product,input.signed,input.reference,input.evidence);
    if (!row) throw new LaunchError("این مدرک قبلاً ثبت شده است");
    return row;
  });
}

export async function decideLaunchEvidence(org:number,by:number,id:string,status:"accepted"|"rejected",note:string) {
  const db = getDb();
  const result = await db.prepare(`
    UPDATE launch_history_evidence SET status = ?, reviewed_by = ?, reviewed_at = now(), decision_note = ?
    WHERE organization_id = ? AND id = ?::uuid AND status = 'pending'
  `).run(status,by,note,org,id);
  if (!result.changes && !await db.prepare(`SELECT id FROM launch_history_evidence
    WHERE organization_id = ? AND id = ?::uuid AND status = ? AND reviewed_by = ? AND decision_note = ?`).get(org,id,status,by,note)) {
    throw new LaunchError("مدرک در صف بررسی پیدا نشد");
  }
}

export async function launchHistory(org:number,setup:string) {
  const db = getDb();
  const [records,comparison,customers,products] = await Promise.all([
    db.prepare(`
      SELECT e.id,e.kind,e.business_day::text AS day,e.signed_qty::float8 AS amount,e.reference,e.evidence,e.status,e.decision_note AS decision,
        COALESCE(c.business_name,a.record_data->>'business_name',concat_ws(' · ',f.name,p.name)) AS label
      FROM launch_history_evidence e
      LEFT JOIN customers c ON c.organization_id = e.organization_id AND c.id = e.customer_id
      LEFT JOIN launch_archive_records a ON a.organization_id = e.organization_id AND a.setup_id = e.setup_id
        AND a.record_kind = 'customers' AND a.record_key = e.customer_id::text
      LEFT JOIN facilities f ON f.organization_id = e.organization_id AND f.id = e.facility_id
      LEFT JOIN products p ON p.organization_id = e.organization_id AND p.id = e.product_id
      WHERE e.organization_id = ? AND e.setup_id = ?::uuid
      ORDER BY CASE WHEN e.status = 'pending' THEN 0 ELSE 1 END,e.business_day DESC,e.id LIMIT 250
    `).all(org,setup),
    db.prepare(`
      WITH target AS (SELECT ?::bigint AS org,?::uuid AS setup), totals AS (
        SELECT customer_id,facility_id,product_id,SUM(signed_qty)::float8 AS amount,COUNT(*)::int AS files
        FROM launch_history_evidence e,target WHERE e.organization_id = target.org AND e.setup_id = target.setup AND e.status = 'accepted'
        GROUP BY customer_id,facility_id,product_id
      )
      SELECT COALESCE(c.business_name,a.record_data->>'business_name',concat_ws(' · ',f.name,p.name)) AS label,
        t.amount,t.files,t.customer_id AS customer,t.facility_id AS facility,t.product_id AS product,
        COALESCE((SELECT x.after_qty FROM launch_opening_corrections x WHERE x.organization_id = target.org
          AND x.opening_id = o.id ORDER BY x.recorded_at DESC,x.id DESC LIMIT 1),
          CASE WHEN o.kind = 'credit' THEN -o.quantity ELSE o.quantity END)::float8 AS opening
      FROM totals t CROSS JOIN target
      LEFT JOIN customers c ON c.organization_id = target.org AND c.id = t.customer_id
      LEFT JOIN launch_archive_records a ON a.organization_id = target.org AND a.setup_id = target.setup
        AND a.record_kind = 'customers' AND a.record_key = t.customer_id::text
      LEFT JOIN facilities f ON f.organization_id = target.org AND f.id = t.facility_id
      LEFT JOIN products p ON p.organization_id = target.org AND p.id = t.product_id
      LEFT JOIN launch_opening_entries o ON o.organization_id = target.org AND o.setup_id = target.setup
        AND o.customer_id IS NOT DISTINCT FROM t.customer_id AND o.facility_id IS NOT DISTINCT FROM t.facility_id
        AND o.product_id IS NOT DISTINCT FROM t.product_id
      ORDER BY label LIMIT 500
    `).all(org,setup),
    db.prepare(`
      SELECT id::text AS id,business_name AS label FROM customers WHERE organization_id = ?
      UNION ALL SELECT a.record_key AS id,(a.record_data->>'business_name') || ' · بایگانی' AS label
        FROM launch_archive_records a WHERE a.organization_id = ? AND a.setup_id = ?::uuid AND a.record_kind = 'customers'
          AND NOT EXISTS (SELECT 1 FROM customers c WHERE c.organization_id = a.organization_id AND c.id::text = a.record_key)
      ORDER BY label,id
    `).all(org,org,setup),
    db.prepare(`SELECT id::text AS id,name || ' · ' || base_unit ||
      CASE WHEN active = 1 THEN '' ELSE ' · غیرفعال' END AS label
      FROM products WHERE organization_id = ? ORDER BY name,id`).all(org),
  ]);
  return {
    records:records as {id:string;kind:HistoryEvidence["kind"];day:string;amount:number;reference:string;evidence:string;status:string;decision:string | null;label:string}[],
    comparison:comparison as {label:string;amount:number;opening:number | null;files:number;customer:number | null;facility:number | null;product:number | null}[],
    customers:customers as {id:string;label:string}[],
    products:products as {id:string;label:string}[],
  };
}
