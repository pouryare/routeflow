import { recordHistoricalNote } from "@/lib/repo/crm/historicalNote";
import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { timelineFor } from "@/lib/repo/crm/profile";
import { TIMELINE_KINDS, TIMELINE_ACTIVITY_FILTERS, decodeTimelineCursor } from "@/lib/crm/timeline";
import { isOneOf } from "@/lib/crm/vocab";
import { CRM_ROLES, crmErrorResponse, idParam } from "@/lib/repo/crm/http";
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(req, [...CRM_ROLES]);
  if (!guard.ok) return guard.response;
  const id = idParam((await ctx.params).id);
  const before = req.nextUrl.searchParams.get("before");
  const activityType = req.nextUrl.searchParams.get("activity");
  if (activityType && !isOneOf(TIMELINE_ACTIVITY_FILTERS, activityType)) return NextResponse.json({ ok: false, error: "نوع فعالیت نامعتبر است" }, { status: 400 });
  const kind = req.nextUrl.searchParams.get("kind");
  if (kind && !isOneOf(TIMELINE_KINDS, kind)) return NextResponse.json({ ok: false, error: "نوع تاریخچه نامعتبر است" }, { status: 400 });
  try { if (before) decodeTimelineCursor(before); }
  catch { return NextResponse.json({ ok: false, error: "نشانگر تاریخچه نامعتبر است" }, { status: 400 }); }
  const result = id === null ? null : await timelineFor(guard.session, id, { before, kind: activityType ? "activity" : isOneOf(TIMELINE_KINDS, kind) ? kind : null,
    activityType: isOneOf(TIMELINE_ACTIVITY_FILTERS, activityType) ? activityType : undefined });
  if (!result) return NextResponse.json({ ok: false, error: "کسب‌وکار پیدا نشد" }, { status: 404 });
  return NextResponse.json({ ok: true, ...result });
}

export async function POST(req: NextRequest, ctx: RouteContext<"/api/crm/businesses/[id]/timeline">) {
  const guard = await requireRole(req, [...CRM_ROLES]);
  if (!guard.ok) return guard.response;
  const id = idParam((await ctx.params).id);
  if (id === null) return NextResponse.json({ ok: false, error: "کسب‌وکار پیدا نشد" }, { status: 404 });
  try {
    const activityId = await recordHistoricalNote(guard.session, id, await req.json().catch(() => null));
    return NextResponse.json({ ok: true, activityId });
  } catch (error) {
    return crmErrorResponse(error);
  }
}
