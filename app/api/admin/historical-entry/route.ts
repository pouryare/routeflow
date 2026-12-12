import { NextRequest, NextResponse } from "next/server";
import { parseHistoricalEntryPolicy } from "@/lib/historicalEntry";
import { saveHistoricalEntryPolicy } from "@/lib/repo/historicalEntry";
import { guardStepUp } from "@/lib/repo/stepUp";
import { OWNER_ROLES } from "@/lib/roles";
import { requireRole } from "@/lib/session";

export async function PUT(req: NextRequest) {
  const guard = await requireRole(req, OWNER_ROLES);
  if (!guard.ok) return guard.response;
  const stepUp = await guardStepUp(req, guard.session, "owner_settings");
  if (stepUp) return stepUp;
  const policy = parseHistoricalEntryPolicy(await req.json().catch(() => null));
  if (!policy) return NextResponse.json({ ok: false, error: "تنظیمات ثبت تاریخی نامعتبر است" }, { status: 400 });
  await saveHistoricalEntryPolicy(guard.session.organizationId, policy);
  return NextResponse.json({ ok: true });
}
