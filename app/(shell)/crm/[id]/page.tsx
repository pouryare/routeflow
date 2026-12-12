import { allowsHistoricalEntry } from "@/lib/historicalEntry";
import { historicalEntryPolicy } from "@/lib/repo/historicalEntry";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { COOKIE_NAME } from "@/lib/auth";
import { getSessionFromCookies } from "@/lib/session";
import { profileFor, timelineFor } from "@/lib/repo/crm/profile";
import { idParam } from "@/lib/repo/crm/http";
import BusinessProfile from "@/components/crm/BusinessProfile";
import PageHeader from "@/components/meridian/PageHeader";
import { canSell, isOwner, MANAGE_ROLES } from "@/lib/roles";
import AuditHistoryCard from "@/components/meridian/AuditHistoryCard";
import { auditHistory } from "@/lib/repo/auditLog";
import { getBusiness } from "@/lib/repo/crm/businesses";
import { pageMetadata } from "@/lib/pageMeta";
import type { Metadata } from "next";
export const dynamic = "force-dynamic";
/** The tab names the customer («نانوایی سحر · RouteFlow»), through the same scoped read the
 *  page's own lookup starts with, so a customer this person cannot see never names a tab. */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const session = await getSessionFromCookies((await cookies()).get(COOKIE_NAME)?.value);
  const id = idParam((await params).id);
  const business = session && id !== null ? await getBusiness(session, id) : null;
  return business ? { title: business.business_name } : pageMetadata("/crm");
}
export default async function ProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionFromCookies((await cookies()).get(COOKIE_NAME)?.value);
  if (!session) redirect("/login");
  const id = idParam((await params).id);
  const profile = id === null ? null : await profileFor(session, id);
  if (!profile || id === null) notFound();
  // T6: the owner also reads what changed on this customer (credit limit, group, owner, phone), by whom, old ← new.
  const changes = isOwner(session.role) ? await auditHistory(session.organizationId, { table: "customers", rowId: id, limit: 50 }) : null;
  return <>
    <PageHeader route="/crm" />
    <BusinessProfile initial={profile} initialTimeline={(await timelineFor(session, id))!} canOrder={canSell(session.role)}
      canManagePhotos={MANAGE_ROLES.includes(session.role)}
      canRecordHistory={allowsHistoricalEntry(await historicalEntryPolicy(session.organizationId), session.role)} />
    {changes && changes.length > 0 && <AuditHistoryCard rows={changes} title="تغییرات این مشتری" oneRecord />}
  </>;
}
