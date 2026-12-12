import { NextResponse } from "next/server";
import { allowsHistoricalEntry } from "@/lib/historicalEntry";
import { isIsoDay } from "@/lib/inputChecks";
import { tehranTodayIso } from "@/lib/jalali";
import { historicalEntryPolicy } from "@/lib/repo/historicalEntry";
import type { Session } from "@/lib/session";

/** Control effective business dates independently from future scheduling and due dates. */
export async function historicalDateRefusal(session: Session, date: unknown) {
  if (!isIsoDay(date) || !Number.isFinite(Date.parse(date))) {
    return NextResponse.json({ ok: false, error: "تاریخ معتبر نیست" }, { status: 400 });
  }
  const day = date.slice(0, 10);
  if (day >= tehranTodayIso()) return null;
  const policy = await historicalEntryPolicy(session.organizationId);
  return allowsHistoricalEntry(policy, session.role, day) ? null
    : NextResponse.json({ ok: false, error: "ثبت تاریخی در این تاریخ مجاز نیست" }, { status: 403 });
}
