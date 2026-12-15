import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE_NAME } from "@/lib/auth";
import { getSessionFromCookies } from "@/lib/session";
import { plain } from "@/lib/db";
import PageHeader from "@/components/meridian/PageHeader";
import CrmBoard from "@/components/crm/CrmBoard";
import { listViews } from "@/lib/repo/savedViews";
import { CRM_VIEWS } from "@/lib/repo/crm/businesses";
import { isOneOf } from "@/lib/crm/vocab";
import { listSegments } from "@/lib/repo/customerSegments";
import { bulkTargets } from "@/lib/repo/bulkEdit";
import { listBusinesses, viewCounts } from "@/lib/repo/crm/businesses";
import { pageMetaFor } from "@/lib/pageMeta";
import type { Metadata } from "next";
import { MANAGE_ROLES, isVanRole } from "@/lib/roles";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: pageMetaFor("/crm").title,
  description: pageMetaFor("/crm").overview,
};

/** «مشتریان و سرنخ‌ها» -- the field CRM. Opens on due follow-ups or leads awaiting their first call. */
export default async function CrmPage() {
  const jar = await cookies();
  const session = await getSessionFromCookies(jar.get(COOKIE_NAME)?.value);
  if (!session) redirect("/login");
  if (isVanRole(session.role)) redirect("/work/route");
  const counts = await viewCounts(session);
  const view = counts.today > 0 ? "today" : counts.first_calls > 0 ? "first_calls" : "today";
  const [{ rows, nextOffset }, shared, personal] = await Promise.all([
    listBusinesses(session, { view }), listSegments(session.organizationId), listViews(session.organizationId, session.user.id, "crm"),
  ]);
  const segments = shared.map((s) => ({ id: s.id, name: s.name, crmView: s.crmView, crmSearch: s.crmSearch }));
  for (const entry of personal) {
    const query = new URLSearchParams(entry.query);
    const savedView = query.get("view");
    if (isOneOf(CRM_VIEWS, savedView)) segments.push({ id: -entry.id, name: entry.name, crmView: savedView, crmSearch: query.get("q") ?? "" });
  }
  return (
    <>
      <PageHeader route="/crm" />
      {/* node:sqlite rows have a null prototype, which a client component cannot receive. */}
      <CrmBoard initialRows={plain(rows)} initialNextOffset={nextOffset} initialCounts={counts} initialView={view} segments={segments} canPlan={MANAGE_ROLES.includes(session.role)} canPurge={session.role === "owner" && session.actorId == null} role={session.role} bulk={await bulkTargets({ organizationId: session.organizationId, userId: session.user.id, role: session.role, groupId: session.groupId, groupIds: session.managedGroupIds })} />
    </>
  );
}
