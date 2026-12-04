import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { OWNER_ROLES } from "@/lib/roles";
import { isPrelineColor } from "@/lib/prelineColors";
import { setCompanyPrelineColor } from "@/lib/repo/effects";

/** Company default is changed only by an owner and only in their current organization. */
export async function PUT(req: NextRequest) {
  const guard = await requireRole(req, OWNER_ROLES);
  if (!guard.ok) return guard.response;
  const body = (await req.json().catch(() => null)) as { color?: unknown } | null;
  if (!isPrelineColor(body?.color)) return NextResponse.json({ ok: false, error: "رنگ انتخاب‌شده نامعتبر است" }, { status: 400 });
  await setCompanyPrelineColor(guard.session.organizationId, body.color);
  return NextResponse.json({ ok: true, color: body.color });
}
