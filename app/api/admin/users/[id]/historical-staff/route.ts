import { NextRequest, NextResponse } from "next/server";
import { validHistoricalDay } from "@/lib/historicalEntry";
import { HISTORICAL_STAFF_KINDS, type HistoricalStaffKind } from "@/lib/historicalStaff";
import { OWNER_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/session";
import { recordHistoricalStaff } from "@/lib/repo/historicalStaff";
import { onceAtomic } from "@/lib/repo/idempotency";

export async function POST(req: NextRequest, ctx: RouteContext<"/api/admin/users/[id]/historical-staff">) {
  return onceAtomic(req, async () => {
    const guard = await requireRole(req, OWNER_ROLES);
    if (!guard.ok) return guard.response;
    const rawId = (await ctx.params).id;
    const id = Number(rawId);
    const body = await req.json().catch(() => null);
    const kind = body?.kind;
    const detail = typeof body?.detail === "string" ? body.detail.trim() : "";
    const source = typeof body?.source === "string" ? body.source.trim() : "";
    const through = body?.through ?? null;
    if (!/^\d+$/.test(rawId) || !Number.isSafeInteger(id) || id < 1 ||
        typeof kind !== "string" || !Object.hasOwn(HISTORICAL_STAFF_KINDS, kind) ||
        !validHistoricalDay(body?.from) || (through !== null && (!validHistoricalDay(through) || through < body.from)) ||
        !detail || detail.length > 1000 || !source || source.length > 500) {
      return NextResponse.json({ ok: false, error: "اطلاعات سابقهٔ همکار نامعتبر است" }, { status: 400 });
    }
    const result = await recordHistoricalStaff(guard.session, id, {
      kind: kind as HistoricalStaffKind, from: body.from, through, detail, source,
    });
    if (result === null) return NextResponse.json({ ok: false, error: "ثبت تاریخی در این تاریخ مجاز نیست" }, { status: 403 });
    if ("missing" in result) return NextResponse.json({ ok: false, error: "همکار پیدا نشد" }, { status: 404 });
    if ("duplicate" in result) return NextResponse.json({ ok: false, error: "سابقه پیش از این ثبت شده است" }, { status: 409 });
    return NextResponse.json({ ok: true, id: result.id }, { status: 201 });
  });
}
