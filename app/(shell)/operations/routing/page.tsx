import { CardHelp } from "@/components/meridian/CardHelp";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE_NAME } from "@/lib/auth";
import { getSessionFromCookies } from "@/lib/session";

import { listVehicles } from "@/lib/repo/routing";
import CapacityAhead from "@/components/sales/CapacityAhead";
import { capacityAhead } from "@/lib/repo/capacityAhead";
import { absencesBetween, activeDrivers } from "@/lib/repo/absences";
import OrderTransfers from "@/components/sales/OrderTransfers";
import { listTransfers } from "@/lib/repo/orderTransfers";
import { scopeGroupIds } from "@/lib/session";
import PickupPlanner from "@/components/sales/PickupPlanner";
import { pickupChoices } from "@/lib/repo/pickups";
import RoutingPlanner from "@/components/sales/RoutingPlanner";
import PageHeader from "@/components/meridian/PageHeader";

import { MANAGE_ROLES } from "@/lib/roles";
import { pageMetadata } from "@/lib/pageMeta";

export const metadata = pageMetadata("/operations/routing");
export const dynamic = "force-dynamic";

export default async function RoutingPage() {
  const jar = await cookies();
  const session = await getSessionFromCookies(jar.get(COOKIE_NAME)?.value);
  if (!session) redirect("/login");
  if (!MANAGE_ROLES.includes(session.role)) redirect("/reports/sales-summary");

  const vehicles = await listVehicles(session.organizationId, false);
  const loads = await capacityAhead(session.organizationId);
  const names: Record<number, string> = {};
  for (const v of vehicles) names[v.id] = v.plate ? `${v.name} (${v.plate})` : v.name;

  return (
    <>
    <PageHeader route="/operations/routing" />
    <CapacityAhead loads={loads} drivers={await activeDrivers(session.organizationId)} away={await absencesBetween(session.organizationId, loads[0].day, loads[loads.length - 1].day)} />
    <PickupPlanner choices={await pickupChoices(session.organizationId)} />
    <OrderTransfers transfers={await listTransfers(session)} myGroupIds={await scopeGroupIds(session)} />
    <div className="kblock">
      <div className="bhead">
        <div>
          <h2>مسیریابی تحویل</h2>
          <div className="n">
            {vehicles.length === 0
              ? "هنوز خودرویی ثبت نشده — پیشنهاد با یک خودروی فرضی ساخته می‌شود"
              : `${vehicles.length} خودرو`}
          </div>
        </div>
        <CardHelp id="card.routing" />
      </div>
      <div className="kblock__body">
        <RoutingPlanner vehicleNames={names} />
      </div>
    </div>    </>
  );
}
