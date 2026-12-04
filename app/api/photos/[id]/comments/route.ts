import { NextRequest, NextResponse } from "next/server";
import { canReachEntity, requireRole } from "@/lib/session";
import { MANAGE_ROLES } from "@/lib/roles";
import { findPhoto } from "@/lib/repo/photosAdmin";
import { cleanBody } from "@/lib/chat";
import { addPhotoComment, photoComments } from "@/lib/repo/photoComments";

const PHOTO_ROLES = [...MANAGE_ROLES, "rep_manager", "phone_sales"] as const;
const missing = () => NextResponse.json({ ok: false, error: "عکس پیدا نشد" }, { status: 404 });

/** Photo comments inherit the same record access as the photo file. */
export async function GET(req: NextRequest, ctx: RouteContext<"/api/photos/[id]/comments">) {
  const guard = await requireRole(req, [...PHOTO_ROLES]);
  if (!guard.ok) return guard.response;
  const photoId = Number((await ctx.params).id);
  if (!Number.isSafeInteger(photoId) || photoId < 1) return missing();
  const photo = await findPhoto(photoId);
  if (!photo || photo.entity_type !== "customer" || !await canReachEntity(guard.session, photo.entity_type, photo.entity_id)) return missing();
  return NextResponse.json({ ok: true, comments: await photoComments(guard.session.organizationId, photo.file_stem) });
}

export async function POST(req: NextRequest, ctx: RouteContext<"/api/photos/[id]/comments">) {
  const guard = await requireRole(req, [...PHOTO_ROLES]);
  if (!guard.ok) return guard.response;
  const photoId = Number((await ctx.params).id);
  if (!Number.isSafeInteger(photoId) || photoId < 1) return missing();
  const photo = await findPhoto(photoId);
  if (!photo || photo.entity_type !== "customer" || !await canReachEntity(guard.session, photo.entity_type, photo.entity_id)) return missing();
  const input = (await req.json().catch(() => null)) as { body?: unknown; clientKey?: unknown } | null;
  const body = cleanBody(input?.body);
  const clientKey = typeof input?.clientKey === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(input.clientKey) ? input.clientKey : null;
  if (!body || !clientKey) return NextResponse.json({ ok: false, error: "متن یا شناسهٔ پیام نامعتبر است" }, { status: 400 });
  await addPhotoComment(guard.session.organizationId, photo.file_stem, guard.session.user.id, body, clientKey);
  return NextResponse.json({ ok: true });
}
