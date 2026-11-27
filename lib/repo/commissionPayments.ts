/** Recording money paid out as commission. Sellers, drivers and group managers are paid the same ACT
 *  (someone left with cash) even though what earned it is computed three different ways, so the insert
 *  is written once here and the three ledgers call it with their own table. The table and column names
 *  come from the fixed KINDS map below, never from a caller. */

import type { Db } from "@/lib/database/client";
import { isToman } from "@/lib/money";
import { orgOfUser } from "@/lib/repo/userOrg";

const KINDS = {
  sales: { table: "commission_payments", person: "salesperson_user_id" },
  driver: { table: "driver_commission_payments", person: "driver_user_id" },
  manager: { table: "manager_commission_payments", person: "manager_user_id" },
} as const;

export type CommissionPaymentKind = keyof typeof KINDS;

export const COMMISSION_KIND_FA: Record<CommissionPaymentKind, string> = { sales: "فروشنده", driver: "راننده", manager: "مدیر گروه" };

export interface CommissionPaymentInput {
  amount_toman: number;
  paid_on: string;
  period_from?: string | null;
  period_to?: string | null;
  notes?: string | null;
  created_by?: number | null;
}

/** `wholeToman` makes a fractional amount a TypeError (the seller and driver ledgers did; the manager
 *  ledger never checked, and keeps not checking). */
export async function insertCommissionPayment(
  db: Db,
  kind: CommissionPaymentKind,
  personId: number,
  input: CommissionPaymentInput,
  wholeToman: boolean
): Promise<number> {
  if (wholeToman && !isToman(input.amount_toman)) {
    throw new TypeError("مبلغ پرداخت را به تومان و بدون اعشار وارد کنید");
  }
  const { table, person } = KINDS[kind];
  return Number(
    (await db
      .prepare(
        `INSERT INTO ${table} (${person}, amount_toman, paid_on, period_from, period_to, notes, created_by, created_at, organization_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        personId,
        input.amount_toman,
        input.paid_on.slice(0, 10),
        input.period_from?.slice(0, 10) ?? null,
        input.period_to?.slice(0, 10) ?? null,
        input.notes ?? null,
        input.created_by ?? null,
        new Date().toISOString(),
        await orgOfUser(db, personId, input.created_by)
      )).lastInsertRowid
  );
}

const RATE_KINDS = {
  driver: { table: "driver_commission_rates", person: "driver_user_id", value: "rate_per_kg_toman" },
  manager: { table: "manager_commission_overrides", person: "manager_user_id", value: "override_pct" },
} as const;

/** A dated rate row (insert-only: changing a rate is a new row, so last month's statement cannot be restated
 *  by editing a cell). `personId` null is the company-wide default. The table and columns come from the
 *  fixed RATE_KINDS map; the validation of the value stays with each ledger, which knows its unit. */
export async function insertDatedRate(
  db: Db,
  kind: keyof typeof RATE_KINDS,
  personId: number | null | undefined,
  value: number,
  input: { valid_from: string; created_by?: number | null }
): Promise<number> {
  const { table, person, value: valueColumn } = RATE_KINDS[kind];
  return Number(
    (await db
      .prepare(
        `INSERT INTO ${table} (${person}, ${valueColumn}, valid_from, created_by, created_at, organization_id)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        personId ?? null,
        value,
        input.valid_from.slice(0, 10),
        input.created_by ?? null,
        new Date().toISOString(),
        await orgOfUser(db, personId, input.created_by)
      )).lastInsertRowid
  );
}

/** What each person was paid in a period and in all, one query for everyone, by person id. A
 *  person with no payment is missing from the map: read it as 0. */
export async function paidByPerson(
  db: Db,
  kind: CommissionPaymentKind,
  personIds: number[],
  period: { from: string; to: string }
): Promise<Map<number, { period: number; lifetime: number }>> {
  if (personIds.length === 0) return new Map();
  const { table, person } = KINDS[kind];
  const rows = await db
    .prepare(
      `SELECT ${person} AS person_id,
              COALESCE(SUM(amount_toman) FILTER (WHERE paid_on BETWEEN ? AND ?), 0) AS period,
              COALESCE(SUM(amount_toman), 0) AS lifetime
         FROM ${table} WHERE ${person} IN (${personIds.map(() => "?").join(",")})
        GROUP BY ${person}`
    )
    .all(period.from.slice(0, 10), period.to.slice(0, 10), ...personIds) as unknown as { person_id: number; period: number; lifetime: number }[];
  return new Map(rows.map((r) => [r.person_id, { period: Number(r.period), lifetime: Number(r.lifetime) }]));
}

/** The original payment rows for a tenant-scoped employee statement. */
export async function commissionPaymentsFor(
  db: Db,
  kind: CommissionPaymentKind,
  organizationId: number,
  userId: number,
  period: { from: string; to: string },
) {
  const { table, person } = KINDS[kind];
  return await db.prepare(
    `SELECT pmt.id, pmt.amount_toman, pmt.paid_on, pmt.period_from, pmt.period_to, pmt.notes,
            (SELECT j.id FROM journals j
              WHERE j.organization_id = pmt.organization_id AND j.source_type = 'COMMISSION_PAYMENT'
                AND j.source_id = pmt.id AND j.memo = ?
                AND EXISTS (SELECT 1 FROM ledger_entries e JOIN parties p ON p.id = e.party_id
                   WHERE e.journal_id = j.id AND p.organization_id = pmt.organization_id
                     AND p.kind = 'staff' AND p.user_id = pmt.${person})
              ORDER BY j.id DESC LIMIT 1) AS journal_id
       FROM ${table} pmt
       WHERE pmt.organization_id = ? AND pmt.${person} = ? AND pmt.paid_on BETWEEN ? AND ?
       ORDER BY pmt.paid_on DESC, pmt.id DESC`,
  ).all(`پرداخت پورسانت ${COMMISSION_KIND_FA[kind]}`, organizationId, userId, period.from, period.to) as {
    id: number; amount_toman: number; paid_on: string; period_from: string | null; period_to: string | null;
    notes: string | null; journal_id: number | null;
  }[];
}
