import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { findDuplicates } from "@/lib/repo/crm/dedupe";
import { normPhone } from "@/lib/crm/phone";
import { CRM_ROLES } from "@/lib/repo/crm/http";

export async function GET(req: NextRequest) {
  const guard = await requireRole(req, [...CRM_ROLES]);
  if (!guard.ok) return guard.response;
  const sp = req.nextUrl.searchParams;
  const num = (k: string) => (sp.get(k) !== null && Number.isFinite(Number(sp.get(k))) ? Number(sp.get(k)) : null);
  const phones = new Set(sp.getAll("phone").map(normPhone).filter((phone) => phone !== null));
  const matches = [];
  for (const phone of phones) {
    const hits = await findDuplicates(guard.session, { phone });
    matches.push(...hits.map((match) => ({ ...match, phone })));
  }
  matches.push(...await findDuplicates(guard.session, { instagram: sp.get("instagram"), name: sp.get("name"), lat: num("lat"), lng: num("lng") }));
  return NextResponse.json({ ok: true, matches });
}
