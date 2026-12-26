import { isCompanyOwner } from "@/lib/roles";
import { NextRequest, NextResponse } from "next/server";
import { cutoverInstant, openingEntry, validId, validUuid } from "@/lib/launch/inputs";
import { completeLaunchPeriod, extendLaunchPeriod, setCashOpening } from "@/lib/repo/launchPeriods";
import { launchActivation } from "@/lib/repo/launchActivation";
import { addActiveOpening, correctLaunchEntry } from "@/lib/repo/launchCorrections";
import { approveLaunchSetup, createLaunchSetup, LaunchError, listLaunchArchive, selectLaunchRecords, stageOpeningEntry } from "@/lib/repo/launchSetup";
import { assignLaunchEntry, launchWorkspace } from "@/lib/repo/launchWorkspace";
import { LedgerError } from "@/lib/repo/ledgerCore";
import { guardStepUp } from "@/lib/repo/stepUp";
import { StockError } from "@/lib/repo/stock";
import { getSession } from "@/lib/session";

const invalid = () => NextResponse.json({ ok: false, error: "اطلاعات آغاز دوره معتبر نیست" }, { status: 400 });
const forbidden = () => NextResponse.json({ ok: false }, { status: 403 });

export async function GET(req: NextRequest) {
  const session = await getSession(req);
  if (!session || session.actorId !== undefined) return forbidden();
  const org = session.organizationId, owner = isCompanyOwner(session.role);
  const kind = req.nextUrl.searchParams.get("archiveKind");
  if (kind === null) return NextResponse.json({ ok: true, ...await launchWorkspace(org,session.user.id,owner) });
  if (!owner) return forbidden();
  const id = req.nextUrl.searchParams.get("setupId");
  const cursor = req.nextUrl.searchParams.get("after") ?? "";
  const query = req.nextUrl.searchParams.get("query")?.trim() ?? "";
  if (!validUuid(id) || cursor.length > 60 || query.length > 120) return invalid();
  try {
    const rows = await listLaunchArchive(org,id,kind,cursor,query);
    return NextResponse.json({ ok: true, rows, next: rows.length === 100 ? rows.at(-1)?.id : null });
  } catch (error) {
    if (error instanceof LaunchError) return invalid();
    throw error;
  }
}

export async function POST(req: NextRequest) {
  const session = await getSession(req);
  if (!session || session.actorId !== undefined) return forbidden();
  const org = session.organizationId, by = session.user.id, owner = isCompanyOwner(session.role);
  const body = await req.json().catch(() => null) as Record<string,unknown> | null;
  if (!body || Array.isArray(body)) return invalid();
  try {
    if (body.action === "start") {
      if (!owner) return forbidden();
      const at = cutoverInstant(body.day);
      if (!at) return invalid();
      return NextResponse.json({ ok: true, setup: await createLaunchSetup(org,by,at) });
    }
    const { setupId } = body;
    if (!validUuid(setupId)) return invalid();
    if (body.action === "entry") {
      const entry = openingEntry(body);
      if (!entry) return invalid();
      await stageOpeningEntry(org,by,setupId,entry,owner);
      return NextResponse.json({ ok: true });
    }
    if (!owner) return forbidden();
    if (body.action === "products" || body.action === "customers") {
      if (!Array.isArray(body.ids) || body.ids.length > 10000 || !body.ids.every(validId)) return invalid();
      await selectLaunchRecords(org,setupId,body.action,body.ids);
    } else if (body.action === "assign") {
      if ((body.target !== "facility" && body.target !== "customer") || !validId(body.targetId)
        || (body.assignee !== null && !validId(body.assignee))) return invalid();
      await assignLaunchEntry(org,setupId,by,body.target,body.targetId,body.assignee);
    } else {
      const refusal = await guardStepUp(req,session,"owner_settings");
      if (refusal) return refusal;
      if (body.action === "cash-opening") {
        if (typeof body.key !== "string" || typeof body.amount !== "number" || !Number.isSafeInteger(body.amount)) return invalid();
        await setCashOpening(org,setupId,by,body.key,body.amount);
      } else if (body.action === "active-entry") {
        const entry = openingEntry(body);
        if (!entry) return invalid();
        await addActiveOpening(org,setupId,by,entry);
      } else if (body.action === "extend") {
        const at = cutoverInstant(body.day);
        if (!at) return invalid();
        await extendLaunchPeriod(org,setupId,by,at);
      } else if (body.action === "complete-extension") {
        await completeLaunchPeriod(org,setupId);
      } else if (body.action === "correct") {
        if (!validUuid(body.id) || !validUuid(body.openingId) || typeof body.value !== "number"
          || !Number.isSafeInteger(Math.round(body.value * 1_000_000)) || typeof body.reason !== "string"
          || body.reason.trim().length < 3 || body.reason.length > 1000) return invalid();
        await correctLaunchEntry(org,setupId,by,{ id: body.id, openingId: body.openingId, value: body.value, reason: body.reason.trim() });
      } else {
        const { revision } = body;
        if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) return invalid();
        if (body.action === "approve") await approveLaunchSetup(org,by,setupId,revision);
        else if (body.action === "rehearse" || body.action === "activate") {
          if (process.env.ROUTEFLOW_ENABLE_LAUNCH_ACTIVATION !== "1") return forbidden();
          if (body.action === "activate" && body.confirmSetupId !== setupId) return invalid();
          return NextResponse.json({ ok: true, result: await launchActivation(org,by,setupId,revision,body.action === "rehearse") });
        } else return invalid();
      }
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof LaunchError || error instanceof LedgerError || error instanceof StockError) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 409 });
    }
    throw error;
  }
}
