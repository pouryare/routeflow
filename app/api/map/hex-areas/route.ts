import { NextRequest, NextResponse } from "next/server";
import { requireRole, orgScopeId } from "@/lib/session";
import { MANAGE_ROLES, isOwner } from "@/lib/roles";
import { isHexRes } from "@/lib/h3";
import { parseHexCellList } from "@/lib/hexGrid";
import { groupExists } from "@/lib/repo/groupsAdmin";
import {
  assignAreaCustomers,
  cloneHexArea,
  createHexArea,
  deleteHexArea,
  findVisibleHexArea,
  listHexAreas,
  mergeHexAreas,
  renameHexArea,
  type HexAreaVisibility,
} from "@/lib/repo/hexAreas";

/** Saved hexagonal areas for the coverage map. Manager-only, like the metrics
 *  endpoint next door: the grid itself stays a manager's tool in v1. */
export async function GET(req: NextRequest) {
  const guard = await requireRole(req, MANAGE_ROLES);
  if (!guard.ok) return guard.response;
  const areas = await listHexAreas(orgScopeId(guard.session), guard.session.user.id);
  return NextResponse.json({ ok: true, areas });
}

const VISIBILITIES: HexAreaVisibility[] = ["private", "shared"];

export async function POST(req: NextRequest) {
  const guard = await requireRole(req, MANAGE_ROLES);
  if (!guard.ok) return guard.response;
  const session = guard.session;

  const body = (await req.json().catch(() => null)) as {
    action?: unknown;
    name?: unknown;
    res?: unknown;
    visibility?: unknown;
    group_id?: unknown;
    cells?: unknown;
    id?: unknown;
    into_id?: unknown;
    from_id?: unknown;
  } | null;

  if (body?.action === "clone") {
    const id = body.id;
    if (typeof id !== "number" || !Number.isInteger(id) || id < 1) {
      return NextResponse.json({ ok: false, error: "شناسهٔ محدوده نامعتبر است" }, { status: 400 });
    }
    const copyId = await cloneHexArea(id, { id: session.user.id, name: session.user.display_name }, orgScopeId(session));
    if (copyId === null) return NextResponse.json({ ok: false, error: "محدوده پیدا نشد" }, { status: 404 });
    return NextResponse.json({ ok: true, id: copyId }, { status: 201 });
  }
  if (body?.action === "merge") {
    const intoId = body.into_id;
    const fromId = body.from_id;
    if (typeof intoId !== "number" || !Number.isInteger(intoId) || intoId < 1 || typeof fromId !== "number" || !Number.isInteger(fromId) || fromId < 1) {
      return NextResponse.json({ ok: false, error: "شناسهٔ محدوده نامعتبر است" }, { status: 400 });
    }
    const merged = await mergeHexAreas(intoId, fromId, session.user.id);
    if ("error" in merged) {
      if (merged.error === "not-found") return NextResponse.json({ ok: false, error: "محدوده پیدا نشد" }, { status: 404 });
      if (merged.error === "res-mismatch") return NextResponse.json({ ok: false, error: "اندازهٔ خانه‌های دو محدوده یکی نیست" }, { status: 400 });
      return NextResponse.json({ ok: false, error: "تعداد خانه‌ها بیش از حد مجاز است" }, { status: 400 });
    }
    return NextResponse.json({ ok: true, added: merged.added, total: merged.total });
  }

  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (name.length < 1 || name.length > 80) {
    return NextResponse.json({ ok: false, error: "نام محدوده را بنویسید (تا ۸۰ حرف)" }, { status: 400 });
  }
  if (!isHexRes(body?.res)) {
    return NextResponse.json({ ok: false, error: "اندازهٔ خانه نامعتبر است" }, { status: 400 });
  }
  const visibility = (body?.visibility ?? "private") as HexAreaVisibility;
  if (!VISIBILITIES.includes(visibility)) {
    return NextResponse.json({ ok: false, error: "دسترسی محدوده نامعتبر است" }, { status: 400 });
  }
  const groupId = body?.group_id;
  if (groupId !== undefined && groupId !== null && !Number.isInteger(groupId)) {
    return NextResponse.json({ ok: false, error: "شناسهٔ گروه نامعتبر است" }, { status: 400 });
  }
  if (typeof groupId === "number" && !(await groupExists(groupId, orgScopeId(session)))) {
    return NextResponse.json({ ok: false, error: "گروه پیدا نشد" }, { status: 400 });
  }

  let cells: string[];
  try {
    cells = parseHexCellList(body?.cells);
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "انتخاب نامعتبر است" }, { status: 400 });
  }

  // A platform_owner with no acting organization has no home org to own the area;
  // refuse rather than guess, mirroring how tenant-scoped writes behave elsewhere.
  if (session.role === "platform_owner" && (session.actingOrg ?? null) === null) {
    return NextResponse.json({ ok: false, error: "سازمان فعالی برای ذخیره انتخاب نشده است" }, { status: 400 });
  }

  const id = await createHexArea(
    session.organizationId,
    { name: session.user.display_name, id: session.user.id },
    {
      name,
      res: body.res as number,
      visibility,
      group_id: typeof groupId === "number" ? groupId : null,
      cells,
    },
  );
  return NextResponse.json({ ok: true, id }, { status: 201 });
}

export async function DELETE(req: NextRequest) {
  const guard = await requireRole(req, MANAGE_ROLES);
  if (!guard.ok) return guard.response;
  const session = guard.session;
  const id = Number(req.nextUrl.searchParams.get("id"));
  if (!Number.isInteger(id) || id < 1) {
    return NextResponse.json({ ok: false, error: "درخواست نامعتبر است" }, { status: 400 });
  }
  const area = await findVisibleHexArea(orgScopeId(session), session.user.id, id);
  // 404, not 403: a shared area the caller can see but did not save still must not
  // read as deletable-by-any-manager, and confirming existence leaks the same way.
  if (!area || area.created_by !== session.user.id) {
    return NextResponse.json({ ok: false, error: "محدوده پیدا نشد" }, { status: 404 });
  }
  await deleteHexArea(id);
  return NextResponse.json({ ok: true });
}

/** PATCH /api/map/hex-areas { id, name } — renames the caller's own area.
 *  A non-owner rename matches no row and answers 404-shaped, like DELETE. */
export async function PATCH(req: NextRequest) {
  const guard = await requireRole(req, MANAGE_ROLES);
  if (!guard.ok) return guard.response;
  const session = guard.session;
  const body = (await req.json().catch(() => null)) as { id?: unknown; name?: unknown } | null;
  const id = body?.id;
  if (typeof id !== "number" || !Number.isInteger(id) || id < 1) {
    return NextResponse.json({ ok: false, error: "شناسهٔ محدوده نامعتبر است" }, { status: 400 });
  }
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (name.length < 1 || name.length > 80) {
    return NextResponse.json({ ok: false, error: "نام محدوده را بنویسید (تا ۸۰ حرف)" }, { status: 400 });
  }
  const renamed = await renameHexArea(id, session.user.id, name);
  if (!renamed) return NextResponse.json({ ok: false, error: "محدوده پیدا نشد" }, { status: 404 });
  return NextResponse.json({ ok: true });
}

/** PUT /api/map/hex-areas { area_id } — moves the area's customers into the
 *  area's tagged group. Owner-only, exactly like handing districts between
 *  groups in /api/districts/bulk. */
export async function PUT(req: NextRequest) {
  const guard = await requireRole(req, MANAGE_ROLES);
  if (!guard.ok) return guard.response;
  const session = guard.session;
  if (!isOwner(session.role)) {
    return NextResponse.json({ ok: false, error: "دسترسی لازم را ندارید" }, { status: 403 });
  }
  const body = (await req.json().catch(() => null)) as { area_id?: unknown } | null;
  const areaId = body?.area_id;
  if (typeof areaId !== "number" || !Number.isInteger(areaId) || areaId < 1) {
    return NextResponse.json({ ok: false, error: "شناسهٔ محدوده نامعتبر است" }, { status: 400 });
  }
  const area = await findVisibleHexArea(orgScopeId(session), session.user.id, areaId);
  if (!area) return NextResponse.json({ ok: false, error: "محدوده پیدا نشد" }, { status: 404 });
  if (area.group_id === null) {
    return NextResponse.json({ ok: false, error: "این محدوده گروهی ندارد" }, { status: 400 });
  }
  const { moved, regrouped } = await assignAreaCustomers(
    area,
    area.group_id,
    { name: session.user.display_name, id: session.user.id },
    orgScopeId(session),
  );
  return NextResponse.json({ ok: true, moved, regrouped });
}
