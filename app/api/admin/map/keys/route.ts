import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { guardStepUp } from "@/lib/repo/stepUp";
import { checkMapKey, clearMapKey, isMapKeySlot, mapKeyState, saveMapKey, type MapKeySlot } from "@/lib/repo/mapKeys";

/** The platform owner's map API keys (Protomaps vector candidate, Stadia raster
 *  fallback): masked status for the basemap card, and set/clear behind step-up.
 *  The full key is never returned. Spec: docs/specs/map-api-keys-panel.md. */

const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status });

async function bodyOf(req: NextRequest): Promise<Record<string, unknown> | null> {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  return body && typeof body === "object" ? body : null;
}

function slotOf(body: Record<string, unknown>): MapKeySlot | null {
  return isMapKeySlot(body.slot) ? body.slot : null;
}

async function stateResponse() {
  const keys = await mapKeyState();
  return NextResponse.json({
    ok: true,
    keys,
    contactEmail: process.env.CONTACT_EMAIL?.trim() || null,
  });
}

export async function GET(req: NextRequest) {
  const guard = await requireRole(req, ["platform_owner"]);
  if (!guard.ok) return guard.response;
  return stateResponse();
}

export async function POST(req: NextRequest) {
  const guard = await requireRole(req, ["platform_owner"]);
  if (!guard.ok) return guard.response;
  const stepUp = await guardStepUp(req, guard.session, "owner_settings");
  if (stepUp) return stepUp;
  const body = await bodyOf(req);
  if (!body) return bad("درخواست نامعتبر است");
  const slot = slotOf(body);
  if (!slot) return bad("کلید نامعتبر است");
  const checked = checkMapKey(body.value);
  if (!checked.ok) return bad(checked.error);
  await saveMapKey(slot, checked.key, guard.session.user.id);
  return stateResponse();
}

export async function DELETE(req: NextRequest) {
  const guard = await requireRole(req, ["platform_owner"]);
  if (!guard.ok) return guard.response;
  const stepUp = await guardStepUp(req, guard.session, "owner_settings");
  if (stepUp) return stepUp;
  const body = await bodyOf(req);
  if (!body) return bad("درخواست نامعتبر است");
  const slot = slotOf(body);
  if (!slot) return bad("کلید نامعتبر است");
  await clearMapKey(slot);
  return stateResponse();
}
