import { isCompanyOwner } from "@/lib/roles";
import type { Session } from "@/lib/session";
import { isIsoDay } from "@/lib/inputChecks";
import { weekStart, historyEvidence, observation } from "@/lib/launch/reconciliation";
import { openingEntry,validUuid } from "@/lib/launch/inputs";
import { stageLaunchEvidence } from "@/lib/repo/launchHistory";
import { launchComparisonRows,liveComparisonFigures,saveLaunchComparison } from "@/lib/repo/launchReconciliation";
import { LaunchError,launchSetup,stageOpeningEntry } from "@/lib/repo/launchSetup";

function requireLaunchOwner(session:Session) {
  if (!isCompanyOwner(session.role) || session.actorId !== undefined) throw new LaunchError("مالک شرکت باید این عملیات را انجام دهد");
}

export async function launchIntegrationRead(session:Session, through?:unknown) {
  requireLaunchOwner(session);
  const org = session.organizationId;
  if (through !== undefined && !isIsoDay(through)) throw new LaunchError("تاریخ تطبیق معتبر نیست");
  const [setup,rows,daily,weekly] = await Promise.all([
    launchSetup(org), launchComparisonRows(org),
    typeof through === "string" ? liveComparisonFigures(org,through,through) : null,
    typeof through === "string" ? liveComparisonFigures(org,weekStart(through),through) : null,
  ]);
  return { setup:setup ?? null, rows, daily, weekly };
}

export async function launchIntegrationPrepare(session:Session,body:Record<string,unknown>) {
  requireLaunchOwner(session);
  const org = session.organizationId, by = session.user.id;
  if (body.action === "opening") {
    const entry = openingEntry(body);
    if (!entry || !validUuid(body.setupId)) throw new LaunchError("ردیف آغاز دوره معتبر نیست");
    await stageOpeningEntry(org,by,body.setupId,entry,true);
    return { id:entry.id,staged:true };
  }
  if (body.action === "comparison") {
    const input = observation(body);
    if (!input) throw new LaunchError("ارقام تطبیق معتبر نیست");
    return saveLaunchComparison(org,by,input,true);
  }
  if (body.action === "history") {
    const input = historyEvidence(body);
    if (!input) throw new LaunchError("مدرک تاریخی معتبر نیست");
    return stageLaunchEvidence(org,by,input);
  }
  throw new LaunchError("نوع آماده‌سازی معتبر نیست");
}
