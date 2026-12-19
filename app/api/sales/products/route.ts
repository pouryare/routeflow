import { onceDraft } from "@/lib/repo/idempotency";
import { compressedJson } from "@/lib/httpCache";
import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { addProduct, catalogueFor } from "@/lib/repo/salesWrites";
import { isVanRole, MANAGE_ROLES, OWNER_ROLES } from "@/lib/roles";
import { logProductChange } from "@/lib/repo/productLog";
import { isUniqueViolation } from "@/lib/database/errors";

/** The catalogue is company-wide, so there is no group filter here -- but the role
 *  split is real and worth stating: everyone who sells needs to read a price, and only
 *  the owner sets one. A فروشنده quoting a price is doing their job; a فروشنده changing
 *  one is a different act entirely.
 *
 *  A راننده is on the read side for the same reason they already appear in
 *  `/sales/deliveries` and the academy: in this app the driver is also the field sales
 *  rep, and a rep who cannot read a price cannot quote one at the door. Writing a price
 *  stays owner-only either way. */
export async function GET(req: NextRequest) {
  const guard = await requireRole(req, [...MANAGE_ROLES, "phone_sales", "field_rep", "delivery_driver"]);
  if (!guard.ok) return guard.response;

  const url = new URL(req.url);
  const products = await catalogueFor(guard.session.organizationId, {
    includeInactive: url.searchParams.get("all") === "1",
    onDate: url.searchParams.get("on") ?? undefined,
  });

  // What the goods cost us never reaches a van phone (the sync pull zeroes it the same way).
  const shown = isVanRole(guard.session.role) ? products.map((p) => ({ ...p, avg_cost_toman: 0 })) : products;
  return compressedJson(req, { ok: true, products: shown });
}

async function post(req: NextRequest) {
  const guard = await requireRole(req, OWNER_ROLES);
  if (!guard.ok) return guard.response;

  const body = (await req.json().catch(() => null)) as {
    name?: unknown;
    kg_per_base_unit?: unknown;
    base_unit?: unknown;
    sku?: unknown;
    notes?: unknown;
  } | null;

  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (!name) {
    return NextResponse.json({ ok: false, error: "نام کالا لازم است" }, { status: 400 });
  }

  const kg = Number(body?.kg_per_base_unit);
  // Zero is allowed -- a product whose weight is not known yet is better recorded than
  // refused. Negative is not: it would pay negative commission on every sale.
  if (!Number.isFinite(kg) || kg < 0) {
    return NextResponse.json(
      { ok: false, error: "وزن هر واحد باید عددی مثبت باشد" },
      { status: 400 }
    );
  }

  try {
    const id = await addProduct({
      name,
      kg_per_base_unit: kg,
      organization_id: guard.session.organizationId,
      base_unit: typeof body?.base_unit === "string" ? body.base_unit : undefined,
      sku: typeof body?.sku === "string" ? body.sku : null,
      notes: typeof body?.notes === "string" ? body.notes : null,
    });
    await logProductChange(id, "created", { new: name }, { id: guard.session.user.id, name: guard.session.user.display_name, impersonatedBy: guard.session.actorId ?? null });
    return NextResponse.json({ ok: true, id }, { status: 201 });
  } catch (e) {
    const message =
      e instanceof TypeError ? e.message : isUniqueViolation(e) ? "کد کالا تکراری است" : "ثبت کالا ممکن نشد";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}

export const POST = (req: NextRequest) => onceDraft(req, () => post(req));
