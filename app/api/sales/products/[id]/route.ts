import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { OWNER_ROLES } from "@/lib/roles";
import { editCatalogueProduct, type ProductEdit, type PackagingEdit } from "@/lib/repo/catalogueAdmin";

const text = (value: unknown, max: number) => typeof value === "string" && value.length <= max;
const nonnegative = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0;
const optionalQuantity = (value: unknown) => value === null || nonnegative(value);

function validEdit(edit: ProductEdit | PackagingEdit | null): edit is ProductEdit | PackagingEdit {
  if (!edit || typeof edit !== "object" || !text(edit.name, 200) || !edit.name.trim() || typeof edit.active !== "boolean") return false;
  if ("packagingId" in edit) {
    return Number.isSafeInteger(edit.packagingId) && edit.packagingId > 0
      && Number.isInteger(edit.quantity) && edit.quantity >= 1 && edit.quantity <= 100_000
      && text(edit.barcode, 200);
  }
  return text(edit.baseUnit, 80) && !!edit.baseUnit.trim() && nonnegative(edit.weight)
    && text(edit.sku, 200) && text(edit.notes, 4000) && typeof edit.sellOff === "boolean"
    && optionalQuantity(edit.reorderPoint) && optionalQuantity(edit.targetStock);
}

export async function PATCH(req: NextRequest, ctx: RouteContext<"/api/sales/products/[id]">) {
  const guard = await requireRole(req, OWNER_ROLES);
  if (!guard.ok) return guard.response;
  const id = Number((await ctx.params).id);
  const edit = await req.json().catch(() => null);
  if (!Number.isSafeInteger(id) || id < 1 || !validEdit(edit)) {
    return NextResponse.json({ error: "اطلاعات کالا یا بسته‌بندی معتبر نیست" }, { status: 400 });
  }
  try {
    const changed = await editCatalogueProduct(guard.session.organizationId, id, edit);
    if (!changed) return NextResponse.json({ error: "کالا یا بسته‌بندی پیدا نشد" }, { status: 404 });
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && error.code === "23505") {
      return NextResponse.json({ error: "نام یا کد تکراری است" }, { status: 409 });
    }
    throw error;
  }
  return NextResponse.json({ ok: true });
}
