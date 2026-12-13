import type { NextRequest } from "next/server";
import { integrationError, integrationJson, withIntegration } from "@/lib/integrationHttp";
import { listBusinesses } from "@/lib/repo/crm/businesses";

export const GET = (req: NextRequest) => withIntegration(req, "customers:read", async session => {
  const q = req.nextUrl.searchParams.get("q")?.trim() ?? "";
  const offset = Number(req.nextUrl.searchParams.get("offset") ?? "0");
  if (q.length < 2 || q.length > 100 || !Number.isSafeInteger(offset) || offset < 0 || offset > 20_000) {
    return integrationError(400, "invalid_search", "عبارت جست‌وجو یا صفحه معتبر نیست");
  }
  const { rows, nextOffset } = await listBusinesses(session, { view: "all", q, offset, limit: 25 });
  return integrationJson({ ok: true, customers: rows.map(row => ({
    id: row.id, name: row.business_name, area: row.area_label, address: row.address,
  })), nextOffset });
});
