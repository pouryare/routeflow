import { NextRequest, NextResponse } from "next/server";
import { BULK_MAX } from "@/lib/bulkEdit";
import { MANAGE_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/session";
import { resolveDue } from "@/lib/crm/due";
import { isDayWithin } from "@/lib/inputChecks";
import { CRM_ROLES, crmErrorResponse } from "@/lib/repo/crm/http";
import { onceAtomic } from "@/lib/repo/idempotency";
import { scheduleFollowUps } from "@/lib/repo/crm/followUps";

const validIds = (ids: unknown): ids is number[] =>
  Array.isArray(ids) && ids.length <= BULK_MAX && ids.every((id) => Number.isSafeInteger(id) && id > 0);

async function post(req: NextRequest) {
  const guard = await requireRole(req, [...CRM_ROLES]);
  if (!guard.ok) return guard.response;
  const body = await req.json().catch(() => null);
  const now = new Date().toISOString();
  const due = isDayWithin(body?.day, 1, 366) ? resolveDue({ kind: "pick", hour: 10 }, now, body.day) : null;
  if (!validIds(body?.ids) || !body.ids.length || !due || due <= now ||
      (body.preview !== true && !validIds(body.eligible))) {
    return NextResponse.json({ ok: false, error: "مشتری و تاریخ آینده را انتخاب کنید" }, { status: 400 });
  }
  if (body.ids.length > 1 && !MANAGE_ROLES.includes(guard.session.role)) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }
  try {
    const result = await scheduleFollowUps(guard.session, body.ids, due, body.preview === true, body.eligible);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) { return crmErrorResponse(error); }
}

export const POST = (req: NextRequest) => onceAtomic(req, () => post(req));
