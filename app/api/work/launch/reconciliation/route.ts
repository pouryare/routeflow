import { isCompanyOwner } from "@/lib/roles";
import { NextRequest,NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { validId,validUuid } from "@/lib/launch/inputs";
import { isIsoDay } from "@/lib/inputChecks";
import { ISSUE_STATES,historyEvidence,observation,weekStart } from "@/lib/launch/reconciliation";
import { tehranTodayIso } from "@/lib/jalali";
import { decideLaunchEvidence,launchHistory,stageLaunchEvidence } from "@/lib/repo/launchHistory";
import { changeLaunchInvestigation,launchComparisonRows,launchInvestigationDetails,liveComparisonFigures,saveLaunchComparison } from "@/lib/repo/launchReconciliation";
import { launchReminderPreferences,saveLaunchReminderPreferences } from "@/lib/repo/launchReminders";
import { LaunchError,launchSetup } from "@/lib/repo/launchSetup";
import { launchWorkspace } from "@/lib/repo/launchWorkspace";

const invalid = () => NextResponse.json({ ok:false,error:"اطلاعات تطبیق معتبر نیست" },{ status:400 });
const forbidden = () => NextResponse.json({ ok:false },{ status:403 });

export async function GET(req:NextRequest) {
  const session = await getSession(req);
  if (!session || session.actorId !== undefined) return forbidden();
  const org = session.organizationId, by = session.user.id, owner = isCompanyOwner(session.role);
  const issue = req.nextUrl.searchParams.get("issue");
  try {
    if (issue !== null) {
      if (!validUuid(issue)) return invalid();
      return NextResponse.json({ ok:true,...await launchInvestigationDetails(org,issue,owner ? undefined : by) });
    }
    const setup = await launchSetup(org);
    if (!setup?.activatedAt) return NextResponse.json({ ok:true,active:false });
    const day = req.nextUrl.searchParams.get("day") ?? tehranTodayIso();
    if (!isIsoDay(day)) return invalid();
    const [rows,figures,weekly,prefs,history,book] = await Promise.all([
      launchComparisonRows(org,owner ? undefined : by),
      owner ? liveComparisonFigures(org,day,day) : null,
      owner ? liveComparisonFigures(org,weekStart(day),day) : null,
      owner ? launchReminderPreferences(org,by) : null,
      owner ? launchHistory(org,setup.id) : null,
      launchWorkspace(org,by,owner),
    ]);
    return NextResponse.json({ ok:true,active:true,setupId:setup.id,rows,figures,weekly,prefs,history,book });
  } catch (error) {
    if (error instanceof LaunchError) return NextResponse.json({ ok:false,error:error.message },{ status:404 });
    throw error;
  }
}

export async function POST(req:NextRequest) {
  const session = await getSession(req);
  if (!session || session.actorId !== undefined) return forbidden();
  const org = session.organizationId, by = session.user.id, owner = isCompanyOwner(session.role);
  const body = await req.json().catch(() => null) as Record<string,unknown> | null;
  if (!body || Array.isArray(body)) return invalid();
  try {
    if (body.action === "comparison") {
      const input = observation(body);
      if (!input) return invalid();
      return NextResponse.json({ ok:true,record:await saveLaunchComparison(org,by,input,owner) });
    }
    if (body.action === "investigate") {
      const status = ISSUE_STATES.find(key => key === body.status);
      if (!validUuid(body.id) || !validUuid(body.issue) || !status || typeof body.note !== "string"
        || body.note.trim().length < 3 || body.note.length > 1000
        || (body.assignee != null && !validId(body.assignee))
        || (body.evidence != null && (typeof body.evidence !== "string" || body.evidence.length > 2000))) return invalid();
      await changeLaunchInvestigation(org,by,owner,{ id:body.id,issue:body.issue,status,assignee:body.assignee as number | null | undefined,
        note:body.note.trim(),evidence:typeof body.evidence === "string" ? body.evidence.trim() || null : null });
    } else {
      if (!owner) return forbidden();
      if (body.action === "history") {
        const input = historyEvidence(body);
        if (!input) return invalid();
        await stageLaunchEvidence(org,by,input);
      } else if (body.action === "review_history") {
        if (!validUuid(body.id) || (body.status !== "accepted" && body.status !== "rejected")
          || typeof body.note !== "string" || body.note.trim().length < 3 || body.note.length > 1000) return invalid();
        await decideLaunchEvidence(org,by,body.id,body.status,body.note.trim());
      } else if (body.action === "preferences") {
        const time = (value:unknown): value is string | null =>
          value === null || (typeof value === "string" && /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(value));
        const { dailyTime,weeklyTime,weeklyDay,push } = body;
        if (!time(dailyTime) || !time(weeklyTime) || typeof push !== "boolean" ||
          (weeklyDay !== null && (typeof weeklyDay !== "number" || !Number.isInteger(weeklyDay) || weeklyDay < 0 || weeklyDay > 6))) return invalid();
        await saveLaunchReminderPreferences(org,by,{ dailyTime,weeklyTime,weeklyDay,push });
      } else return invalid();
    }
    return NextResponse.json({ ok:true });
  } catch (error) {
    if (error instanceof LaunchError) return NextResponse.json({ ok:false,error:error.message },{ status:409 });
    throw error;
  }
}
