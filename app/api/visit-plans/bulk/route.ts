import { NextRequest, NextResponse } from "next/server";
import { requireRole, canReachEntity } from "@/lib/session";
import { MANAGE_ROLES } from "@/lib/roles";
import { addPlan, plannedCustomerIds } from "@/lib/repo/visitPlans";

/** Bulk sibling of POST /api/visit-plans: plan many customers for one day in one
 *  request (a loaded hex area, or a district). Every id is reach-checked before
 *  anything is written, so a request is whole or refused — never a silent partial
 *  plan. Already-planned customers for that day are skipped and reported, not
 *  duplicated. */
export async function POST(req: NextRequest) {
  const guard = await requireRole(req, MANAGE_ROLES);
  if (!guard.ok) return guard.response;
  const session = guard.session;

  const body = (await req.json().catch(() => null)) as {
    customer_ids?: unknown;
    planned_date?: unknown;
  } | null;

  const ids = body?.customer_ids;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 200 || !ids.every((x) => Number.isInteger(x) && (x as number) > 0)) {
    return NextResponse.json({ ok: false, error: "فهرست مشتری‌ها نامعتبر است" }, { status: 400 });
  }
  const plannedDate = body?.planned_date;
  if (typeof plannedDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(plannedDate)) {
    return NextResponse.json({ ok: false, error: "تاریخ نامعتبر است" }, { status: 400 });
  }

  const unique = [...new Set(ids as number[])];
  // Reach-check every id before writing any: one out-of-scope customer refuses
  // the whole request with a 404, so the caller can tell a refusal from a plan.
  for (const id of unique) {
    if (!(await canReachEntity(session, "customer", id))) {
      return NextResponse.json({ ok: false, error: "مشتری پیدا نشد" }, { status: 404 });
    }
  }

  // Which of these already sit on that day's plan? Skipped, not duplicated.
  const already = await plannedCustomerIds(unique, plannedDate as string);

  let added = 0;
  for (const id of unique) {
    if (already.has(id)) continue;
    await addPlan(
      { entity_type: "customer", entity_id: id, planned_date: plannedDate as string },
      { name: session.user.display_name, id: session.user.id },
    );
    added++;
  }
  return NextResponse.json({ ok: true, added, skipped: already.size });
}
