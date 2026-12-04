import { Icon } from "@/components/meridian/Icon";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import Link from "next/link";
import { COOKIE_NAME } from "@/lib/auth";
import { getSessionFromCookies } from "@/lib/session";
import { faNum } from "@/lib/format";
import { PO_LABEL, type PoStatus } from "@/lib/purchaseOrders";
import { isOwner } from "@/lib/roles";
import PageHeader from "@/components/meridian/PageHeader";
import SectionHead from "@/components/meridian/SectionHead";
import PurchaseOrderCard from "@/components/sales/PurchaseOrderCard";
import PurchaseOrderForm from "@/components/sales/PurchaseOrderForm";
import { listPurchaseOrders, productPickList } from "@/lib/repo/purchaseOrders";
import { listSuppliers } from "@/lib/repo/suppliers";
import { pageMetadata } from "@/lib/pageMeta";

export const metadata = pageMetadata("/operations/stock/orders");

export const dynamic = "force-dynamic";

const LANES: PoStatus[] = ["draft", "ordered", "partly_received", "received", "closed", "cancelled"];

/** F66: purchase orders, the open ones first (late ones at the very top); «همه» adds the finished and cancelled. */
export default async function PurchaseOrdersPage({ searchParams }: { searchParams: Promise<{ all?: string; layout?: string }> }) {
  const session = await getSessionFromCookies((await cookies()).get(COOKIE_NAME)?.value);
  if (!session) redirect("/login");
  if (!isOwner(session.role)) redirect("/operations/stock");
  const params = await searchParams;
  const all = params.all === "1";
  const board = params.layout === "board";
  const ordersHref = "/operations/stock/orders";
  const href = (includeAll: boolean, showBoard: boolean) => {
    const query = new URLSearchParams();
    if (includeAll) query.set("all", "1");
    if (showBoard) query.set("layout", "board");
    return query.size ? `${ordersHref}?${query}` : ordersHref;
  };
  const orders = await listPurchaseOrders(session.organizationId, { open: !all });
  return (
    <>
      <PageHeader route="/operations/stock/orders" />
      <span hidden data-preline-demo />
      <SectionHead title="سفارش‌های خرید" sub={orders.length ? undefined : all ? "هنوز سفارش خریدی ثبت نشده است." : "سفارشی در راه نیست. از «فهرست خرید» پیش‌نویس بسازید."} />
      <PurchaseOrderForm
        suppliers={(await listSuppliers(session.organizationId)).map((x) => ({ id: String(x.id), label: x.name }))}
        products={await productPickList(session.organizationId)}
      />
      <div className="mb-[var(--space-3)] flex flex-wrap gap-[var(--space-3)] text-[length:var(--text-sm)]">
        <Link href={href(false, board)} aria-current={all ? undefined : "page"} className="inline-flex min-h-[44px] items-center text-[var(--accent-text)]">در راه</Link>
        <Link href={href(true, board)} aria-current={all ? "page" : undefined} className="inline-flex min-h-[44px] items-center text-[var(--accent-text)]">همه</Link>
        <Link href="/operations/stock/buy-list" className="inline-flex min-h-[44px] items-center text-[var(--accent-text)]">فهرست خرید</Link>
      </div>
      <nav aria-label="نمای سفارش‌های خرید" className="mb-3 flex flex-wrap gap-2">
        <Link href={href(all, false)} aria-current={!board ? "page" : undefined} className={`btn touch ${!board ? "solid" : "ghost"}`}><Icon name="list" size="sm" /> فهرست سفارش‌ها</Link>
        <Link href={href(all, true)} aria-current={board ? "page" : undefined} className={`btn touch ${board ? "solid" : "ghost"}`}><Icon name="grid" size="sm" /> تابلوی سفارش‌ها</Link>
      </nav>
      {board ? (
        <div className="purchase-order-board grid items-start gap-3" aria-label="تابلوی وضعیت سفارش خرید" role="group">
          {LANES.filter((status) => all || status === "ordered" || status === "partly_received").map((status) => {
            const lane = orders.filter((order) => order.status === status);
            return (
              <section key={status} className="rounded-xl border border-border bg-surface-2 p-3" aria-label={PO_LABEL[status]}>
                <h3 className="sechead__title mb-3">{PO_LABEL[status]} · {faNum(lane.length)}</h3>
                {lane.length === 0 ? <p className="m-0 text-sm text-text-muted">سفارشی در این وضعیت نیست.</p>
                  : lane.map((order) => <PurchaseOrderCard key={order.id} order={order} />)}
              </section>
            );
          })}
        </div>
      ) : orders.map((order) => <PurchaseOrderCard key={order.id} order={order} />)}
    </>
  );
}
