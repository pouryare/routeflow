/** Product price and packaging writes. A product, and everything hanging off it (prices,
 *  packagings), belongs to one company; the product lookup is where that is enforced. */

import { getDb } from "@/lib/db";
import { createPackaging, setPrice } from "@/lib/catalogue";
import { orgClause } from "@/lib/orgScope";

export async function productInOrg(productId: number, organizationId: number | null): Promise<boolean> {
  const org = orgClause("organization_id", organizationId);
  return !!await getDb().prepare(`SELECT id FROM products WHERE id = ?${org.sql}`).get(productId, ...org.params);
}

export async function packagingOfProduct(packagingId: number, productId: number): Promise<boolean> {
  return !!await getDb().prepare("SELECT id FROM packagings WHERE id = ? AND product_id = ?").get(packagingId, productId);
}

export async function addPrice(input: Parameters<typeof setPrice>[1]): Promise<number> {
  return await setPrice(getDb(), input);
}

export async function addPackaging(input: Parameters<typeof createPackaging>[1]): Promise<number> {
  return await createPackaging(getDb(), input);
}

export type ProductEdit = {
  name: string;
  baseUnit: string;
  weight: number;
  sku: string;
  notes: string;
  active: boolean;
  sellOff: boolean;
  reorderPoint: number | null;
  targetStock: number | null;
};

export type PackagingEdit = {
  packagingId: number;
  name: string;
  quantity: number;
  barcode: string;
  active: boolean;
};

export async function editCatalogueProduct(orgId: number, id: number, edit: ProductEdit | PackagingEdit) {
  const db = getDb();
  if ("packagingId" in edit) {
    return (await db.prepare(
      `UPDATE packagings SET name = ?, qty_per_pack = ?, barcode = ?, active = ?
         WHERE id = ? AND product_id = ?
           AND EXISTS (SELECT 1 FROM products WHERE id = ? AND organization_id = ?)`
    ).run(edit.name.trim(), edit.quantity, edit.barcode.trim() || null, Number(edit.active), edit.packagingId, id, id, orgId)).changes;
  }
  return (await db.prepare(
    `UPDATE products SET name = ?, base_unit = ?, kg_per_base_unit = ?, sku = ?, notes = ?,
       active = ?, sell_off = ?, reorder_point = ?, target_stock = ?, updated_at = ?
       WHERE id = ? AND organization_id = ?`
  ).run(edit.name.trim(), edit.baseUnit.trim(), edit.weight, edit.sku.trim() || null, edit.notes.trim() || null,
    Number(edit.active), Number(edit.sellOff), edit.reorderPoint, edit.targetStock, new Date().toISOString(), id, orgId)).changes;
}
