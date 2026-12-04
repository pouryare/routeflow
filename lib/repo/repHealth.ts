import { clamp } from "@/lib/math";
import { getDb } from "@/lib/db";
import { FULFILLED_ORDER_STATUSES, sqlStatusList } from "@/lib/orderStateMachine";
import { addDaysIso } from "@/lib/flows/dates";
import { orderFilter, type Session } from "@/lib/session";

import { mapSeq } from "@/lib/seq";
/** The band, in the language the app is written in.
 *
 *  `band` is a three-value enum in English and it was reaching the page raw — «good» in
 *  the middle of a Persian sentence, alongside the raw `stage` enum next to it. A field
 *  is either an identifier or copy; this map is what turns one into the other.
 */
export const REP_HEALTH_BAND_FA: Record<RepHealth["band"], string> = {
  good: "خوب",
  watch: "نیازمند پیگیری",
  risk: "پرخطر",
};

export interface RepHealth {
  representative_id: number;
  score: number;
  band: "good" | "watch" | "risk";
  factors: { onboarding: number; recency: number; coverage: number };
  onboarding_done: number;
  onboarding_total: number;
  last_order_date: string | null;
  products_covered: number;
  products_available: number;
}

const W = { onboarding: 0.3, recency: 0.4, coverage: 0.3 };
const clampScore = (n: number) => clamp(n, 0, 100);

/** recency: 100 for an order in the last 14 days, linear to 0 at 60 days, 0 beyond. */
function recencyScore(lastOrder: string | null, nowIso: string): number {
  if (!lastOrder) return 0;
  const days = (Date.parse(nowIso) - Date.parse(lastOrder)) / 86_400_000;
  if (days <= 14) return 100;
  if (days >= 60) return 0;
  return clampScore(Math.round((1 - (days - 14) / 46) * 100));
}

export async function repHealth(organizationId: number, representativeId: number): Promise<RepHealth> {
  const db = getDb();
  const now = new Date().toISOString();

  const rep = await db
    .prepare("SELECT customer_id FROM representative_profiles WHERE id = ? AND organization_id = ?")
    .get(representativeId, organizationId) as { customer_id: number } | undefined;
  const customerId = rep?.customer_id ?? -1;

  const steps = await db
    .prepare(
      "SELECT COUNT(*) AS total, SUM(CASE WHEN completed_at IS NOT NULL THEN 1 ELSE 0 END) AS done FROM representative_onboarding_steps WHERE representative_id = ?"
    )
    .get(representativeId) as { total: number; done: number | null };
  const onboardingTotal = steps.total ?? 0;
  const onboardingDone = steps.done ?? 0;
  const onboarding = onboardingTotal === 0 ? 100 : Math.round((onboardingDone / onboardingTotal) * 100);

  const lastOrder = (
    await db
      .prepare(
        `SELECT MAX(order_date) AS d FROM orders WHERE customer_id = ? AND status IN (${sqlStatusList(FULFILLED_ORDER_STATUSES)})`
      )
      .get(customerId) as { d: string | null }
  ).d;

  const available = (
    await db
      .prepare("SELECT COUNT(*) AS n FROM products WHERE (organization_id = ? OR organization_id IS NULL) AND active = 1")
      .get(organizationId) as { n: number }
  ).n;
  const covered = (
    await db
      .prepare(
        `SELECT COUNT(DISTINCT ol.product_id) AS n FROM order_lines ol JOIN orders o ON o.id = ol.order_id
          WHERE o.customer_id = ? AND o.status IN (${sqlStatusList(FULFILLED_ORDER_STATUSES)})`
      )
      .get(customerId) as { n: number }
  ).n;
  const coverage = available === 0 ? 0 : Math.round((covered / available) * 100);

  const recency = recencyScore(lastOrder, now);
  const score = Math.round(onboarding * W.onboarding + recency * W.recency + coverage * W.coverage);
  const band: RepHealth["band"] = score >= 70 ? "good" : score >= 40 ? "watch" : "risk";

  return {
    representative_id: representativeId,
    score,
    band,
    factors: { onboarding, recency, coverage },
    onboarding_done: onboardingDone,
    onboarding_total: onboardingTotal,
    last_order_date: lastOrder,
    products_covered: covered,
    products_available: available,
  };
}

export interface RepOverviewRow extends RepHealth {
  rep_code: string;
  business_name: string;
  stage: string;
}

export async function repsOverview(organizationId: number): Promise<RepOverviewRow[]> {
  const reps = await getDb()
    .prepare(
      `SELECT rp.id, rp.rep_code, rp.stage, c.business_name
         FROM representative_profiles rp JOIN customers c ON c.id = rp.customer_id
        WHERE rp.organization_id = ? ORDER BY rp.rep_code`
    )
    .all(organizationId) as { id: number; rep_code: string; stage: string; business_name: string }[];
  return await mapSeq(reps, async (r) => ({
    ...await repHealth(organizationId, r.id),
    rep_code: r.rep_code,
    business_name: r.business_name,
    stage: r.stage,
  }));
}

/** Completed orders by representative through the preceding seven-day windows. */
export async function repOrderTrends(session: Session, today: string) {
  const starts = Array.from({ length: 6 }, (_, index) => addDaysIso(today, -(index * 7 + 6)));
  const scope = orderFilter(session);
  const rows = await getDb().prepare(
    `SELECT rp.id, o.order_date AS day, COUNT(*) AS count
       FROM representative_profiles rp JOIN orders o ON o.customer_id = rp.customer_id
      WHERE rp.organization_id = ? AND o.organization_id = rp.organization_id
        AND o.order_date BETWEEN ? AND ? AND o.status IN (${sqlStatusList(FULFILLED_ORDER_STATUSES)})${scope.sql}
      GROUP BY rp.id, o.order_date`
  ).all(session.organizationId, starts[starts.length - 1], today, ...scope.params) as unknown as { id: number; day: string; count: number }[];
  const counts = new Map<number, number[]>();
  for (const row of rows) {
    const index = starts.findIndex((from) => row.day >= from);
    if (index < 0) continue;
    const buckets = counts.get(row.id) ?? starts.map(() => 0);
    buckets[index] += Number(row.count);
    counts.set(row.id, buckets);
  }
  return { starts, counts };
}
