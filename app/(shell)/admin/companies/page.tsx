import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE_NAME } from "@/lib/auth";
import { getSessionFromCookies } from "@/lib/session";
import PageHeader from "@/components/meridian/PageHeader";
import { isPlatformOwner } from "@/lib/roles";
import { ownCompany } from "@/lib/repo/companies";
import OwnCompany from "@/components/companies/OwnCompany";
import CompaniesPanel from "@/components/companies/CompaniesPanel";
import { pageMetadata } from "@/lib/pageMeta";

export const metadata = pageMetadata("/admin/companies");

export const dynamic = "force-dynamic";

/** Companies and their addresses. Platform owner only: the admin layout lets every owner through, so this checks again. */
export default async function CompaniesPage() {
  const jar = await cookies();
  const session = await getSessionFromCookies(jar.get(COOKIE_NAME)?.value);
  if (!session) redirect("/login");
  const platform = isPlatformOwner(session.role);
  const own = platform ? null : await ownCompany(session.organizationId);
  if (!platform && !own) redirect("/reports/sales-summary");
  return (
    <>
      <PageHeader route="/admin/companies" />
      {platform ? <CompaniesPanel /> : own && <OwnCompany company={own} />}
    </>
  );
}
