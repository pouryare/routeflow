import { NextRequest, NextResponse } from "next/server";
import { MANAGE_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/session";
import { historyReview, queueHistoryReview, resolveHistoryReview } from "@/lib/repo/crm/historyReview";
import { crmErrorResponse } from "@/lib/repo/crm/http";
import { onceAtomic } from "@/lib/repo/idempotency";

export async function GET(req: NextRequest) {
  const guard = await requireRole(req, MANAGE_ROLES);
  if (!guard.ok) return guard.response;
  return NextResponse.json({ ok: true, items: await historyReview(guard.session) });
}

async function post(req: NextRequest) {
  const guard = await requireRole(req, MANAGE_ROLES);
  if (!guard.ok) return guard.response;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || !["queue", "resolve"].includes(body.action)) {
    return NextResponse.json({ ok: false, error: "درخواست نامعتبر است" }, { status: 400 });
  }
  try {
    if (body.action === "queue") await queueHistoryReview(guard.session, body);
    else if (Number.isSafeInteger(body.id) && body.id !== 0) await resolveHistoryReview(guard.session, body.id, body);
    else return NextResponse.json({ ok: false, error: "مورد نامعتبر است" }, { status: 400 });
    return NextResponse.json({ ok: true });
  } catch (error) { return crmErrorResponse(error); }
}

export const POST = (req: NextRequest) => onceAtomic(req, () => post(req));
