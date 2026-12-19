import { randomUUID } from "node:crypto";
import { getDb } from "@/lib/db";
import { ARCHIVE_CHILDREN, ARCHIVE_TABLES } from "@/lib/launch/archive";
import type { OpeningEntry } from "@/lib/launch/inputs";

export class LaunchError extends Error {}

export interface LaunchSetup {
  id: string;
  cutoverAt: Date | string;
  revision: number;
  products: number[];
  customers: number[] | null;
  approvedAt: Date | string | null;
  activatedAt: Date | string | null;
}

export async function launchSetup(org: number) {
  return await getDb().prepare(`
    SELECT id, cutover_at AS "cutoverAt", revision, to_jsonb(selected_products) AS products,
      to_jsonb(retained_customers) AS customers, approved_at AS "approvedAt", activated_at AS "activatedAt"
    FROM launch_setups WHERE organization_id = ?
  `).get(org) as LaunchSetup | undefined;
}

export async function createLaunchSetup(org: number, user: number, cutoverAt: string) {
  await getDb().prepare(`
    INSERT INTO launch_setups(id, organization_id, cutover_at, created_by)
    VALUES (?::uuid, ?, ?::timestamptz, ?) ON CONFLICT (organization_id) DO NOTHING
  `).run(randomUUID(), org, cutoverAt, user);
  const setup = await launchSetup(org);
  if (!setup || setup.activatedAt || new Date(setup.cutoverAt).toISOString() !== cutoverAt) {
    throw new LaunchError("پیش‌نویس دیگری برای شروع دوره وجود دارد");
  }
  return setup;
}

export async function lockLaunchDraft(org: number, id: string) {
  const row = await getDb().prepare(`
    SELECT id FROM launch_setups WHERE organization_id = ? AND id = ?::uuid AND activated_at IS NULL FOR UPDATE
  `).get(org, id);
  if (!row) throw new LaunchError("پیش‌نویس دوره پیدا نشد");
}

async function markEdited(org: number, id: string) {
  await getDb().prepare(`
    UPDATE launch_setups SET revision = revision + 1, approved_at = NULL, approved_by = NULL
    WHERE organization_id = ? AND id = ?::uuid
  `).run(org, id);
}

export async function selectLaunchRecords(org: number, id: string, kind: "products" | "customers", values: readonly number[]) {
  const db = getDb();
  const members = [...new Set(values)].sort((a,b) => a - b);
  const encoded = JSON.stringify(members);
  const column = kind === "products" ? "selected_products" : "retained_customers";
  const allowed = kind === "products" ? "active = 1" : "merged_into_id IS NULL";
  await db.tx(async () => {
    await lockLaunchDraft(org, id);
    const check = await db.prepare(`
      SELECT count(*)::int AS n FROM ${kind}
      WHERE organization_id = ? AND ${allowed} AND id IN (SELECT jsonb_array_elements_text(?::jsonb)::bigint)
    `).get(org, encoded) as { n: number };
    if (check.n !== members.length) throw new LaunchError("بعضی از موارد انتخاب‌شده در شرکت نیستند");
    const write = await db.prepare(`
      UPDATE launch_setups SET ${column} = ARRAY(SELECT jsonb_array_elements_text(?::jsonb)::bigint)
      WHERE organization_id = ? AND id = ?::uuid
        AND ${column} IS DISTINCT FROM ARRAY(SELECT jsonb_array_elements_text(?::jsonb)::bigint)
    `).run(encoded, org, id, encoded);
    if (write.changes) await markEdited(org, id);
  });
}

export async function openingQuantity(org: number, input: OpeningEntry) {
  if (input.kind !== "stock" || input.method === "units") return input.amount;
  const row = await getDb().prepare(`
    SELECT p.kg_per_base_unit::float8 AS weight, pk.qty_per_pack::float8 AS factor
    FROM products p LEFT JOIN packagings pk ON pk.product_id = p.id AND pk.id = ?::bigint AND pk.active = 1
    WHERE p.organization_id = ? AND p.id = ? AND p.active = 1
  `).get(input.packagingId, org, input.productId) as { weight: number; factor: number | null } | undefined;
  const factor = input.method === "kg" ? (row?.weight && 1 / row.weight) : row?.factor;
  if (!factor || !Number.isFinite(factor)) throw new LaunchError("وزن یا بسته‌بندی کالا پیدا نشد");
  const scaled = Math.round(input.amount * factor * 1_000_000);
  if (!Number.isSafeInteger(scaled) || (input.amount > 0 && scaled === 0)) throw new LaunchError("مقدار شمارش معتبر نیست");
  return scaled / 1_000_000;
}

export async function stageOpeningEntry(org: number, user: number, setupId: string, input: OpeningEntry, owner: boolean) {
  const db = getDb();
  await db.tx(async () => {
    await lockLaunchDraft(org, setupId);
    const customer = input.kind === "stock" ? null : input.customerId;
    const facility = input.kind === "stock" ? input.facilityId : null;
    const product = input.kind === "stock" ? input.productId : null;
    const countedAt = input.kind === "stock" ? input.countedAt : null;
    if (!owner && !await db.prepare(`
      SELECT id FROM launch_assignments WHERE organization_id = ? AND setup_id = ?::uuid AND assignee_id = ?
        AND customer_id IS NOT DISTINCT FROM ?::bigint AND facility_id IS NOT DISTINCT FROM ?::bigint
    `).get(org, setupId, user, customer, facility)) throw new LaunchError("این شمارش یا مانده به شما واگذار نشده است");
    const quantity = await openingQuantity(org, input);
    const result = await db.prepare(`
      WITH target AS (SELECT ?::bigint AS org, ?::uuid AS setup, ?::bigint AS customer, ?::bigint AS facility, ?::bigint AS product)
      INSERT INTO launch_opening_entries
        (id,organization_id,setup_id,customer_id,facility_id,product_id,kind,quantity,counted_at,note,entered_by)
      SELECT ?::uuid,org,setup,customer,facility,product,?,?::numeric,?::timestamptz,?,?
      FROM target WHERE
        (customer IS NOT NULL AND EXISTS (SELECT id FROM customers c WHERE c.organization_id = org AND c.id = customer AND c.merged_into_id IS NULL))
        OR (facility IS NOT NULL AND EXISTS (SELECT id FROM facilities f WHERE f.organization_id = org AND f.id = facility)
          AND EXISTS (SELECT p.id FROM products p JOIN launch_setups s ON s.organization_id = p.organization_id
            WHERE p.organization_id = org AND p.id = product AND s.id = setup
              AND p.active = 1 AND p.id = ANY(s.selected_products)))
      ON CONFLICT (organization_id,setup_id,customer_id,facility_id,product_id) DO UPDATE SET
        id = excluded.id, kind = excluded.kind, quantity = excluded.quantity, counted_at = excluded.counted_at,
        note = excluded.note, entered_by = excluded.entered_by, entered_at = now()
      WHERE launch_opening_entries.id <> excluded.id
    `).run(org, setupId, customer, facility, product, input.id, input.kind, quantity, countedAt, input.note, user);
    if (!result.changes) {
      const saved = await db.prepare(`
        SELECT id FROM launch_opening_entries WHERE organization_id = ? AND setup_id = ?::uuid AND id = ?::uuid
          AND entered_by = ? AND kind = ? AND quantity IS NOT DISTINCT FROM ?::numeric
          AND counted_at IS NOT DISTINCT FROM ?::timestamptz AND note IS NOT DISTINCT FROM ?::text
          AND customer_id IS NOT DISTINCT FROM ?::bigint AND facility_id IS NOT DISTINCT FROM ?::bigint
          AND product_id IS NOT DISTINCT FROM ?::bigint
      `).get(org, setupId, input.id, user, input.kind, quantity, countedAt, input.note, customer, facility, product);
      if (!saved) throw new LaunchError("ردیف آغاز دوره پیدا نشد یا شناسه قبلاً استفاده شده است");
      return;
    }
    await markEdited(org, setupId);
  });
}

export async function approveLaunchSetup(org: number, user: number, id: string, revision: number) {
  const db = getDb();
  await db.tx(async () => {
    await lockLaunchDraft(org, id);
    const result = await db.prepare(`
      UPDATE launch_setups s SET approved_at = COALESCE(approved_at, now()), approved_by = COALESCE(approved_by, ?)
      WHERE s.organization_id = ? AND s.id = ?::uuid AND s.revision = ?
        AND s.retained_customers IS NOT NULL AND cardinality(s.selected_products) > 0
        AND NOT EXISTS (
          SELECT 1 FROM launch_opening_entries e WHERE e.organization_id = s.organization_id AND e.setup_id = s.id
          AND ((e.kind IN ('debt','credit') AND NOT (e.customer_id = ANY(s.retained_customers)))
            OR (e.kind = 'stock' AND NOT (e.product_id = ANY(s.selected_products))))
        )
        AND NOT EXISTS (
          SELECT 1 FROM unnest(s.selected_products) AS wanted(id)
          WHERE NOT EXISTS (SELECT 1 FROM launch_opening_entries e WHERE e.organization_id = s.organization_id
            AND e.setup_id = s.id AND e.product_id = wanted.id)
          OR NOT EXISTS (
            SELECT 1 FROM products p JOIN packagings k ON k.product_id = p.id AND k.active = 1
            JOIN product_prices v ON v.product_id = p.id AND (v.packaging_id IS NULL OR v.packaging_id = k.id)
            WHERE p.organization_id = s.organization_id AND p.id = wanted.id AND p.active = 1
              AND v.valid_from <= to_char(s.cutover_at AT TIME ZONE 'Asia/Tehran','YYYY-MM-DD')
          )
        )
    `).run(user, org, id, revision);
    if (!result.changes) throw new LaunchError("نسخه، مشتریان، کالاها، قیمت‌ها و شمارش‌های دوره را بررسی کنید");
  });
}

export async function listLaunchArchive(org: number, id: string, kind: string, cursor: string, query: string) {
  if (![...ARCHIVE_TABLES, ...Object.keys(ARCHIVE_CHILDREN)].includes(kind)) throw new LaunchError("نوع بایگانی نامعتبر است");
  return await getDb().prepare(`
    SELECT a.record_key AS id, a.record_data AS data
    FROM launch_archive_records a JOIN launch_setups s ON s.id = a.setup_id AND s.organization_id = a.organization_id
    WHERE a.organization_id = ? AND a.setup_id = ?::uuid AND a.record_kind = ? AND a.record_key > ?
      AND s.activated_at IS NOT NULL AND strpos(lower(a.record_data::text), lower(?)) > 0
    ORDER BY a.record_key LIMIT 100
  `).all(org, id, kind, cursor, query) as { id: string; data: Record<string, unknown> }[];
}
