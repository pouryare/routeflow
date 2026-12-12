import { allowsHistoricalEntry } from "@/lib/historicalEntry";
import { historicalEntryPolicy } from "@/lib/repo/historicalEntry";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE_NAME } from "@/lib/auth";
import { customersFor } from "@/lib/repo/sessionReads";
import { getSessionFromCookies } from "@/lib/session";
import PaymentsPanel from "@/components/sales/PaymentsPanel";
import PageHeader from "@/components/meridian/PageHeader";
import { isVanRole, isOwner, MANAGE_ROLES } from "@/lib/roles";
import CashInHandCard from "@/components/sales/CashInHandCard";
import { holdings } from "@/lib/repo/cashInHand";
import { pageMetadata } from "@/lib/pageMeta";

export const metadata = pageMetadata("/finance/payments");

export const dynamic = "force-dynamic";

export default async function PaymentsPage() {
  const jar = await cookies();
  const session = await getSessionFromCookies(jar.get(COOKIE_NAME)?.value);
  if (!session) redirect("/login");
  if (isVanRole(session.role)) redirect("/work/route");

  const customers = (await customersFor(session)).map((c) => ({
    id: c.id,
    business_name: c.business_name,
    customer_code: c.customer_code,
  }));

  return (
    <>
      <PageHeader route="/finance/payments" />
      {isOwner(session.role) ? <CashInHandCard items={await holdings(session.organizationId)} /> : null}
      <PaymentsPanel canRecordHistory={allowsHistoricalEntry(await historicalEntryPolicy(session.organizationId), session.role)} customers={customers} canSeeBooks={isOwner(session.role)} canAllocate={MANAGE_ROLES.includes(session.role)} />
    </>
  );
}
