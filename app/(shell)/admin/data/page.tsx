import { isCompanyOwner } from "@/lib/roles";
import LaunchReconciliation from "@/components/admin/LaunchReconciliation";
import LaunchCenter from "@/components/admin/LaunchCenter";
import IntegrationCorrectionInbox from "@/components/admin/IntegrationCorrectionInbox";
import { pendingIntegrationCorrections } from "@/lib/repo/integrationCorrections";
import HistoricalSaleApprovals from "@/components/admin/HistoricalSaleApprovals";
import { pendingSaleBatchApprovals, saleBatchApprovalOptions } from "@/lib/repo/historicalSaleBatchApprovals";
import IntegrationKeysPanel from "@/components/IntegrationKeysPanel";
import { integrationsEnabled, integrationKeys } from "@/lib/repo/integrationKeys";
import HistoricalEntrySettings from "@/components/admin/HistoricalEntrySettings";
import { historicalEntryPolicy } from "@/lib/repo/historicalEntry";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE_NAME } from "@/lib/auth";
import { getSessionFromCookies, orgScopeId } from "@/lib/session";
import PageHeader from "@/components/meridian/PageHeader";
import DataPanel from "@/components/admin/DataPanel";
import { pageMetadata } from "@/lib/pageMeta";
import { groupsOf } from "@/lib/repo/dataIO";

export const metadata = pageMetadata("/admin/data");

export const dynamic = "force-dynamic";

/** F34: download the company's data as one Excel file, or upload an edited one and read what would change first.
 *  The admin layout lets owners through. */
export default async function DataPage() {
  const jar = await cookies();
  const session = await getSessionFromCookies(jar.get(COOKIE_NAME)?.value);
  if (!session) redirect("/login");
  const org = orgScopeId(session);
  const groups = org === null ? [] : await groupsOf(org);
  const batches = org === null || session.actorId !== undefined ? [] : await pendingSaleBatchApprovals(org);
  const reviewOptions = org === null ? { customers: [], names: null } : await saleBatchApprovalOptions(org, batches);
  return (
    <>
      <PageHeader route="/admin/data" />
      {isCompanyOwner(session.role) && session.actorId === undefined &&
        <LaunchCenter owner staging={process.env.ROUTEFLOW_ENABLE_LAUNCH_ACTIVATION === "1"} />}
      {isCompanyOwner(session.role) && session.actorId === undefined && <LaunchReconciliation owner />}
      <HistoricalEntrySettings initial={await historicalEntryPolicy(session.organizationId)} />
      {org !== null && session.actorId === undefined && <IntegrationKeysPanel owner
        initialEnabled={await integrationsEnabled(org)} initialKeys={await integrationKeys(org, null)} />}
      {org !== null && session.actorId === undefined && <HistoricalSaleApprovals batches={batches} {...reviewOptions} />}
      {org !== null && session.actorId === undefined && <IntegrationCorrectionInbox items={await pendingIntegrationCorrections(org)} />}
      <DataPanel groups={groups} />
    </>
  );
}
