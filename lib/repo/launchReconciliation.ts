import { getDb } from "@/lib/db";
import { tehranTodayIso } from "@/lib/jalali";
import { type IssueState, type Metric, type Observation, weekStart } from "@/lib/launch/reconciliation";
import { LaunchError, launchSetup } from "@/lib/repo/launchSetup";

function businessDate(column: string) {
  return `CASE WHEN ${column} ~ '(Z|[+-][0-9]{2}:?[0-9]{2})$' AND pg_input_is_valid(${column},'timestamptz')
    THEN (${column}::timestamptz AT TIME ZONE 'Asia/Tehran')::date::text
    ELSE left(${column},10) END`;
}

export async function liveComparisonFigures(org: number, from: string, through: string) {
  return await getDb().prepare(`
    WITH t AS (SELECT ?::bigint AS org,?::text AS starts,?::text AS ends)
    SELECT
      (SELECT COALESCE(SUM(e.amount_toman),0)::float8
        FROM journals j JOIN ledger_entries e ON e.journal_id = j.id AND e.organization_id = j.organization_id
        JOIN accounts a ON a.id = e.account_id WHERE j.organization_id = t.org AND j.source_type = 'SALE'
          AND a.code = '1201' AND e.side = 'D' AND ${businessDate("j.posted_at")} BETWEEN t.starts AND t.ends
          AND NOT EXISTS (SELECT 1 FROM journals x WHERE x.organization_id = t.org AND x.reverses_journal_id = j.id)) AS sales,
      (SELECT COALESCE(SUM(p.amount_toman),0)::float8
        FROM payments p WHERE p.organization_id = t.org AND p.voided_at IS NULL
          AND p.method IN ('CASH','POS','CARD_TO_CARD') AND ${businessDate("p.received_at")} BETWEEN t.starts AND t.ends) AS receipts,
      (SELECT count(*)::int FROM delivery_stops d JOIN delivery_runs r ON r.id = d.run_id
        WHERE r.organization_id = t.org AND d.status = 'delivered' AND ${businessDate("d.delivered_at")} BETWEEN t.starts AND t.ends) AS deliveries
    FROM t
  `).get(org,from,through) as Record<Exclude<Metric,"stock">,number>;
}

async function stockAt(org: number, facility: number | null, product: number | null, at: string | null) {
  const row = await getDb().prepare(`
    WITH t AS (SELECT ?::bigint AS org,?::bigint AS facility,?::bigint AS product,?::timestamptz AS counted)
    SELECT COALESCE(SUM(m.base_qty),0)::numeric(20,6)::float8 AS qty
    FROM t JOIN facilities f ON f.organization_id = t.org AND f.id = t.facility
    JOIN products p ON p.organization_id = t.org AND p.id = t.product
    LEFT JOIN stock_movements m ON m.organization_id = t.org AND m.facility_id = t.facility AND m.product_id = t.product
    AND (CASE
      WHEN m.occurred_at ~ '(Z|[+-][0-9]{2}:?[0-9]{2})$' AND pg_input_is_valid(m.occurred_at,'timestamptz') THEN m.occurred_at::timestamptz
      WHEN pg_input_is_valid(m.occurred_at,'timestamp') THEN m.occurred_at::timestamp AT TIME ZONE 'Asia/Tehran'
      END) <= t.counted
    GROUP BY f.id,p.id
  `).get(org,facility,product,at) as { qty:number } | undefined;
  if (!row) throw new LaunchError("انبار یا کالا پیدا نشد");
  return row.qty;
}

export async function saveLaunchComparison(org: number,by: number,input: Observation,owner: boolean) {
  const setup = await launchSetup(org);
  if (!setup?.activatedAt) throw new LaunchError("دوره عملیاتی فعال نشده است");
  if (input.day < tehranTodayIso(new Date(setup.cutoverAt)) || input.day > tehranTodayIso()) {
    throw new LaunchError("تاریخ تطبیق باید در دوره فعال باشد");
  }
  const db = getDb();
  return await db.tx(async () => {
    if (!owner && (input.metric !== "stock" || !await db.prepare(`
      SELECT id FROM launch_assignments WHERE organization_id = ? AND setup_id = ?::uuid AND assignee_id = ? AND facility_id = ?
    `).get(org,setup.id,by,input.facility))) throw new LaunchError("این شمارش به شما واگذار نشده است");
    if (input.metric === "stock" && (!input.countedAt || new Date(input.countedAt) > new Date() ||
      tehranTodayIso(new Date(input.countedAt)) !== input.day)) throw new LaunchError("زمان شمارش با روز ثبت یکسان نیست");
    const from = input.period === "week" ? weekStart(input.day) : input.day;
    const expected = input.metric === "stock" ? await stockAt(org,input.facility,input.product,input.countedAt)
      : (await liveComparisonFigures(org,from,input.day))[input.metric];
    await db.prepare(`
      INSERT INTO launch_comparisons (id,organization_id,setup_id,business_day,metric,period,facility_id,product_id,
        counted_at,observed,expected,source,recorded_by,status)
      VALUES (?::uuid,?,?::uuid,?::date,?,?,?, ?,?::timestamptz,?,?,?,?,?)
      ON CONFLICT(id) DO NOTHING
    `).run(input.id,org,setup.id,input.day,input.metric,input.period,input.facility,input.product,input.countedAt,
      input.observed,expected,input.source,by,input.observed === expected ? "accepted" : "open");
    const saved = await db.prepare(`
      SELECT id,observed::float8 AS observed,expected::float8 AS expected,status
      FROM launch_comparisons WHERE id = ?::uuid AND organization_id = ? AND setup_id = ?::uuid
        AND recorded_by = ? AND business_day = ?::date AND metric = ? AND period = ?
        AND facility_id IS NOT DISTINCT FROM ?::bigint AND product_id IS NOT DISTINCT FROM ?::bigint
        AND counted_at IS NOT DISTINCT FROM ?::timestamptz AND observed = ? AND source = ?
    `).get(input.id,org,setup.id,by,input.day,input.metric,input.period,input.facility,input.product,input.countedAt,
      input.observed,input.source) as { id:string; observed:number; expected:number; status:IssueState } | undefined;
    if (!saved) throw new LaunchError("این شناسه برای ردیف دیگری استفاده شده است");
    return owner ? saved : { id:saved.id };
  });
}

export async function changeLaunchInvestigation(org: number,by: number,owner: boolean,input: {
  id:string; issue:string; status:IssueState; assignee?:number | null; note:string; evidence:string | null;
}) {
  const db = getDb();
  await db.tx(async () => {
    const row = await db.prepare(`
      SELECT assigned_to AS assignee,status FROM launch_comparisons WHERE organization_id = ? AND id = ?::uuid FOR UPDATE
    `).get(org,input.issue) as { assignee:number | null; status:IssueState } | undefined;
    if (!row || (!owner && row.assignee !== by)) throw new LaunchError("مغایرت پیدا نشد");
    if (!owner && (input.assignee !== undefined || !["investigating","waiting"].includes(input.status)
      || ["corrected","accepted"].includes(row.status))) throw new LaunchError("این تغییر به تأیید مالک نیاز دارد");
    const assignee = input.assignee === undefined ? row.assignee : input.assignee;
    if (assignee !== null && !await db.prepare("SELECT id FROM users WHERE id = ? AND organization_id = ? AND active = 1").get(assignee,org)) {
      throw new LaunchError("همکار مسئول پیدا نشد");
    }
    const write = await db.prepare(`
      INSERT INTO launch_investigation_events (id,organization_id,comparison_id,note,evidence,status,assignee,actor)
      VALUES (?::uuid,?,?::uuid,?,?,?,?,?) ON CONFLICT(id) DO NOTHING
    `).run(input.id,org,input.issue,input.note,input.evidence,input.status,assignee,by);
    if (!write.changes) {
      const prior = await db.prepare(`SELECT id FROM launch_investigation_events WHERE organization_id = ? AND id = ?::uuid
        AND comparison_id = ?::uuid AND actor = ? AND note = ? AND status = ?
        AND evidence IS NOT DISTINCT FROM ?::text AND assignee IS NOT DISTINCT FROM ?::bigint`)
        .get(org,input.id,input.issue,by,input.note,input.status,input.evidence,assignee);
      if (!prior) throw new LaunchError("این شناسه برای گزارش دیگری استفاده شده است");
      return;
    }
    await db.prepare("UPDATE launch_comparisons SET status = ?, assigned_to = ? WHERE organization_id = ? AND id = ?::uuid")
      .run(input.status,assignee,org,input.issue);
  });
}

export async function launchComparisonRows(org: number, assignee?: number) {
  return await getDb().prepare(`
    SELECT c.id,c.metric,c.period,c.business_day::text AS day,c.observed::float8 AS observed,c.expected::float8 AS expected,
      (c.observed-c.expected)::float8 AS difference,c.source,c.status,c.assigned_to::text AS assignee,
      concat_ws(' · ',f.name,p.name) AS label
    FROM launch_comparisons c
    LEFT JOIN facilities f ON f.organization_id = c.organization_id AND f.id = c.facility_id
    LEFT JOIN products p ON p.organization_id = c.organization_id AND p.id = c.product_id
    WHERE c.organization_id = ? AND (?::bigint IS NULL OR c.assigned_to = ?::bigint)
    ORDER BY CASE WHEN c.status IN ('accepted','corrected') THEN 1 ELSE 0 END,c.business_day DESC,c.recorded_at DESC,c.id
    LIMIT 120
  `).all(org,assignee ?? null,assignee ?? null) as {
    id:string;metric:Metric;period:"day"|"week";day:string;observed:number;expected:number;difference:number;
    source:string;status:IssueState;assignee:string | null;label:string;
  }[];
}

export async function launchInvestigationDetails(org: number,issue: string,assignee?: number) {
  const db = getDb();
  const row = await db.prepare(`
    SELECT metric,business_day::text AS day,(observed-expected)::float8 AS diff,facility_id AS facility,product_id AS product,counted_at AS at
    FROM launch_comparisons WHERE organization_id = ? AND id = ?::uuid AND (?::bigint IS NULL OR assigned_to = ?::bigint)
  `).get(org,issue,assignee ?? null,assignee ?? null) as { metric:Metric;day:string;diff:number;facility:number | null;product:number | null;at:Date | null } | undefined;
  if (!row) throw new LaunchError("مغایرت پیدا نشد");
  const history = await db.prepare(`
    SELECT e.id,e.note,e.evidence,e.status,e.occurred_at AS "occurredAt",u.display_name AS actor
    FROM launch_investigation_events e JOIN users u ON u.organization_id = e.organization_id AND u.id = e.actor
    WHERE e.organization_id = ? AND e.comparison_id = ?::uuid ORDER BY e.occurred_at DESC LIMIT 100
  `).all(org,issue) as { id:string;note:string;evidence:string | null;status:IssueState;occurredAt:Date | string;actor:string }[];
  if (assignee !== undefined || !row.diff) return { history, suggestions:[] };

  if (row.metric === "receipts") {
    const suggestions = await db.prepare(`
      WITH t AS (SELECT ?::bigint AS org,?::date AS day,abs(?::numeric) AS amount)
      SELECT p.id,p.amount_toman AS amount,p.reference,c.business_name AS label
      FROM payments p JOIN customers c ON c.id = p.customer_id AND c.organization_id = p.organization_id CROSS JOIN t
      WHERE p.organization_id = t.org AND p.voided_at IS NULL AND p.method IN ('CASH','POS','CARD_TO_CARD')
        AND ${businessDate("p.received_at")} BETWEEN (t.day-1)::text AND (t.day+1)::text
        AND p.amount_toman IN (t.amount,10*t.amount,t.amount/10)
      ORDER BY abs(p.amount_toman-t.amount),p.id LIMIT 12
    `).all(org,row.day,row.diff);
    return { history,suggestions };
  }
  if (row.metric === "stock") {
    const suggestions = await db.prepare(`
      WITH t AS (SELECT ?::bigint AS org,?::bigint AS facility,?::bigint AS product,
        ?::timestamptz AS at,abs(?::numeric) AS qty)
      SELECT m.id,m.base_qty::float8 AS amount,m.kind AS label,m.occurred_at AS reference FROM stock_movements m,t
      WHERE m.organization_id = t.org AND m.facility_id = t.facility AND m.product_id = t.product
        AND left(m.occurred_at,10) BETWEEN (t.at::date-1)::text AND (t.at::date+1)::text
      ORDER BY abs(abs(m.base_qty)-t.qty),m.occurred_at DESC,m.id LIMIT 12
    `).all(org,row.facility,row.product,row.at?.toISOString() ?? null,row.diff);
    return { history,suggestions };
  }
  return { history,suggestions:[] };
}
