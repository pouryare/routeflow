import { allowsHistoricalEntry } from "@/lib/historicalEntry";
import { historicalEntryPolicy } from "@/lib/repo/historicalEntry";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE_NAME } from "@/lib/auth";
import { customersFor } from "@/lib/repo/sessionReads";
import { getSessionFromCookies } from "@/lib/session";
import ChequesBoard from "@/components/sales/ChequesBoard";
import PageHeader from "@/components/meridian/PageHeader";

import { MANAGE_ROLES, isOwner } from "@/lib/roles";
import { pageMetadata } from "@/lib/pageMeta";

export const metadata = pageMetadata("/finance/cheques");
export const dynamic = "force-dynamic";

export default async function ChequesPage() {
  const jar = await cookies();
  const session = await getSessionFromCookies(jar.get(COOKIE_NAME)?.value);
  if (!session) redirect("/login");
  if (!MANAGE_ROLES.includes(session.role)) redirect("/reports/sales-summary");

  const customers = (await customersFor(session)).map((c) => ({
    id: c.id,
    business_name: c.business_name,
    customer_code: c.customer_code,
  }));

  return (
    <>
      <PageHeader route="/finance/cheques" />
      <ChequesBoard canRecordHistory={allowsHistoricalEntry(await historicalEntryPolicy(session.organizationId), session.role)} customers={customers} canSeeBooks={isOwner(session.role)} />
    </>
  );
}
