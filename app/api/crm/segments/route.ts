import { listViews, saveView, deleteView, ViewError } from "@/lib/repo/savedViews";
import { CRM_VIEWS } from "@/lib/repo/crm/businesses";
import { isOneOf } from "@/lib/crm/vocab";
import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { MANAGE_ROLES } from "@/lib/roles";
import { CRM_ROLES } from "@/lib/repo/crm/http";
import { deleteSegment, listSegments, saveSegment } from "@/lib/repo/customerSegments";

const bad = (error: string) => NextResponse.json({ ok: false, error }, { status: 400 });

export async function GET(req: NextRequest) {
  const guard = await requireRole(req, [...CRM_ROLES]);
  if (!guard.ok) return guard.response;
  const session = guard.session;
  const [segments, personal] = await Promise.all([
    listSegments(session.organizationId), listViews(session.organizationId, session.user.id, "crm"),
  ]);
  return NextResponse.json({ ok: true, segments, personal });
}

/** FB36: { name, spec } saves a customer filter for the company; { id } in DELETE removes one. Managers only. */
export async function POST(req: NextRequest) {
  const b = (await req.json().catch(() => null)) as { name?: unknown; spec?: unknown; view?: unknown; search?: unknown; personal?: unknown; query?: unknown } | null;
  const guard = await requireRole(req, b?.personal === true ? [...CRM_ROLES] : MANAGE_ROLES);
  if (!guard.ok) return guard.response;
  if (typeof b?.name !== "string") return bad("درخواست نامعتبر است");
  if (b.personal === true) {
    if (!isOneOf(CRM_VIEWS, b.view) || typeof b.query !== "string" || b.query.length > 120) return bad("فیلتر معتبر نیست");
    const query = new URLSearchParams({ view: b.view, q: b.query }).toString();
    try {
      const id = await saveView(guard.session.organizationId, guard.session.user.id, { name: b.name, query }, "crm");
      return NextResponse.json({ ok: true, id });
    } catch (error) {
      if (error instanceof ViewError) return bad(error.message);
      throw error;
    }
  }
  const refused = await saveSegment(guard.session.organizationId, guard.session.user.id, b.name, b.spec, b.view, b.search);
  return refused ? bad(refused) : NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const b = (await req.json().catch(() => null)) as { id?: unknown; personal?: unknown } | null;
  const guard = await requireRole(req, b?.personal === true ? [...CRM_ROLES] : MANAGE_ROLES);
  if (!guard.ok) return guard.response;
  if (typeof b?.id !== "number" || !Number.isSafeInteger(b.id) || b.id <= 0) return bad("درخواست نامعتبر است");
  if (b.personal === true) await deleteView(guard.session.organizationId, guard.session.user.id, b.id, "crm");
  else await deleteSegment(guard.session.organizationId, b.id);
  return NextResponse.json({ ok: true });
}
