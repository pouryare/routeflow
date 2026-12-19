import type { Db } from "@/lib/database/client";

export async function launchCredit(db: Db,org: number,customer: number) {
  return await db.prepare(`
    SELECT s.id,c.opening_balance_toman AS opening,
      COALESCE((SELECT SUM(a.amount_toman) FROM launch_credit_allocations a
        JOIN orders o ON o.organization_id = a.organization_id AND o.id = a.order_id
        WHERE a.organization_id = s.organization_id AND a.setup_id = s.id AND a.customer_id = c.id
          AND o.status IN ('DELIVERED','PARTIALLY_DELIVERED','CLOSED')),0)::float8 AS spent
    FROM launch_setups s JOIN customers c ON c.organization_id = s.organization_id
    WHERE s.organization_id = ? AND c.id = ? AND s.activated_at IS NOT NULL
  `).get(org,customer) as { id:string;opening:number;spent:number } | undefined;
}

export async function creditOnOrder(db: Db,org: number,order: number) {
  const row = await db.prepare(`
    SELECT COALESCE(SUM(amount_toman),0)::float8 AS paid FROM launch_credit_allocations WHERE organization_id = ? AND order_id = ?
  `).get(org,order) as { paid:number };
  return row.paid;
}
