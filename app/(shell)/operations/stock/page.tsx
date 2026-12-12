import HistoricalOpeningStockForm from "@/components/sales/HistoricalOpeningStockForm";
import { allowsHistoricalEntry } from "@/lib/historicalEntry";
import { historicalEntryPolicy } from "@/lib/repo/historicalEntry";
import { historicalSaleOptions } from "@/lib/repo/historicalSales";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE_NAME } from "@/lib/auth";
import { getSessionFromCookies, orgScopeId } from "@/lib/session";
import { activeProducts, facilityName } from "@/lib/repo/stockPageView";
import { monthPurchasesIn, purchasesIn, stockPositionIn } from "@/lib/repo/routeAdapters";
import { faToman, faNum } from "@/lib/format";
import { faJalaliDate, toJalali, jalaliToIsoDate, tehranTodayIso } from "@/lib/jalali";
import { allSupplierPrices } from "@/lib/repo/supplierPrices";
import VanLoadCard from "@/components/sales/VanLoadCard";
import { vansToLoad } from "@/lib/repo/vanStock";
import { sampleReport } from "@/lib/repo/doorSale";
import SampleReportCard from "@/components/sales/SampleReportCard";
import { productPickList } from "@/lib/repo/purchaseOrders";
import PurchaseEntry from "@/components/sales/PurchaseEntry";
import InventoryBoard from "@/components/meridian/InventoryBoard";
import GradientStat from "@/components/meridian/GradientStat";
import { expiringBatches, listBatchesWithProduct } from "@/lib/repo/batches";
import BatchList from "@/components/sales/BatchList";
import PageHeader from "@/components/meridian/PageHeader";
import ExpectedArrivals from "@/components/sales/ExpectedArrivals";
import { expectedArrivals } from "@/lib/repo/purchaseOrders";
import { isVanRole, isOwner, MANAGE_ROLES } from "@/lib/roles";
import { findDefaultFacilityId, onHandByProduct } from "@/lib/repo/stock";
import Link from "next/link";
import { Icon } from "@/components/meridian/Icon";
import StockCountEntry from "@/components/flows/StockCountEntry";
import ReceiveEntry from "@/components/flows/ReceiveEntry";
import { pageMetadata } from "@/lib/pageMeta";

export const metadata = pageMetadata("/operations/stock");

export const dynamic = "force-dynamic";

/** انبار پیشرفته -- the advanced inventory board (MASTER: the approved artifact,
 *  favicon 📦). Everything a plain موجودی table could not show at a glance: which
 *  products are about to run out, how fast each is actually moving, and what buying
 *  more of it now would cost. */
export default async function StockPage() {
  const jar = await cookies();
  const session = await getSessionFromCookies(jar.get(COOKIE_NAME)?.value);
  if (!session) redirect("/login");
  if (isVanRole(session.role)) redirect("/work/route");

  const historicalOptions = isOwner(session.role) &&
    allowsHistoricalEntry(await historicalEntryPolicy(session.organizationId), session.role)
    ? await historicalSaleOptions(session.organizationId) : null;
  const stock = await stockPositionIn(orgScopeId(session));
  const purchases = isOwner(session.role) ? await purchasesIn(session.organizationId, 15) : [];
  const products = isOwner(session.role) ? await activeProducts(session.organizationId) : [];
  const prices = isOwner(session.role) ? (await allSupplierPrices(session.organizationId)).map(({ supplier, product_id, price_toman, min_qty, delivery_days, supplier_code }) => ({ supplier, product_id, price_toman, min_qty, delivery_days, supplier_code })) : [];

  const vans = MANAGE_ROLES.includes(session.role) ? await vansToLoad(session.organizationId) : [];
  const totalValue = stock.reduce((sum, row) => sum + row.value_toman, 0);
  const critCount = stock.filter((r) => r.status === "crit").length;
  const lowCount = stock.filter((r) => r.status === "low").length;
  const negatives = stock.filter((row) => row.negative);
  const stockName = new Map(stock.map((r) => [r.product_id, r.name]));
  const expiring = await expiringBatches(session.organizationId);
  /* Item 18: the batch list lives with the stock it makes up. The quarantine, release and
     recall actions stay on /operations/batches, for the roles that tab is open to. */
  const canManageBatches = MANAGE_ROLES.includes(session.role);
  const batches = (await listBatchesWithProduct(session.organizationId)).map((b) => ({
    id: b.id,
    batch_code: b.batch_code,
    product: b.product_name,
    produced_at: b.produced_at,
    expiry_date: b.expiry_date,
    on_hand: b.on_hand,
    status: b.status,
  }));

  const today = toJalali(new Date().toISOString())!;
  const monthFrom = jalaliToIsoDate(today.jy, today.jm, 1);
  const monthPurchases = await monthPurchasesIn(orgScopeId(session), monthFrom);

  /* A shelf count compares with that shelf's own balance, not the company-wide figure (which
     also holds what is in the vans). The default facility is the warehouse. */
  /* A company with no facility yet has nowhere for a count or a delivery to land, so both
     buttons wait for one and the page says where to add it instead of failing. */
  const warehouse = await findDefaultFacilityId(session.organizationId);
  const canCount = MANAGE_ROLES.includes(session.role) && stock.length > 0 && warehouse !== null;
  const canReceive = isOwner(session.role) && warehouse !== null;
  const warehouseId = warehouse ?? 0;
  const warehouseOnHand = canCount ? await onHandByProduct(session.organizationId, warehouseId) : new Map<number, number>();
  const warehouseName = canCount
    ? (await facilityName(warehouseId, orgScopeId(session)) ?? "انبار")
    : "";
  const countRows = stock.map((r) => ({
    product_id: r.product_id,
    name: r.name,
    base_unit: r.base_unit,
    expected: warehouseOnHand.get(r.product_id) ?? 0,
  }));

  const rows = stock.map((r) => ({
    product_id: r.product_id,
    name: r.name,
    base_unit: r.base_unit,
    on_hand: r.on_hand,
    value_toman: r.value_toman,
    reorder_point: r.reorder_point,
    target_stock: r.target_stock,
    sell_off: r.sell_off,
    vat_pct: r.vat_pct,
    status: r.status,
    daily_rate: r.daily_rate,
    days_left: r.days_left,
    spark: r.spark,
    last_purchase_date: r.last_purchase_date ? faJalaliDate(r.last_purchase_date) : null,
  }));

  return (
    <>
    <PageHeader route="/operations/stock" />
    {historicalOptions && <HistoricalOpeningStockForm facilities={historicalOptions.facilities} batches={historicalOptions.batches}
      products={stock.map(product => ({ id: String(product.product_id), label: `${product.name} · ${product.base_unit}` }))} />}
    {MANAGE_ROLES.includes(session.role) ? (
      <Link href="/operations/stock/on-date" className="mb-3 inline-flex min-h-[44px] items-center gap-2 text-[length:var(--text-sm)] text-[var(--accent-text)]">
        <Icon name="clock" size="md" />
        موجودی در یک روز گذشته
      </Link>
    ) : null}
    {isOwner(session.role) ? (
      <Link href="/operations/stock/buy-list" className="mb-3 ms-4 inline-flex min-h-[44px] items-center gap-2 text-[length:var(--text-sm)] text-[var(--accent-text)]">
        <Icon name="receipt" size="md" />
        فهرست خرید
      </Link>
    ) : null}
    {isOwner(session.role) ? (
      <Link href="/operations/stock/orders" className="mb-3 ms-4 inline-flex min-h-[44px] items-center gap-2 text-[length:var(--text-sm)] text-[var(--accent-text)]">
        <Icon name="truck" size="md" />
        سفارش‌های خرید
      </Link>
    ) : null}
    <div className="flex flex-col gap-[var(--space-5)]">
      {MANAGE_ROLES.includes(session.role) ? <ExpectedArrivals rows={await expectedArrivals(session.organizationId)} today={tehranTodayIso()} canOpen={isOwner(session.role)} /> : null}
      <div className="statrow">
        <GradientStat tone="peach" label="ارزش کل انبار"
          help="fig.stock-value" value={faNum(totalValue)} unit="تومان" chip={`از ${faNum(stock.length)} کالای فعال`} />
        <GradientStat
          tone="sand"
          small
          icon="warn"
          label="کالای بحرانی"
          help="fig.stock-critical"
          value={faNum(critCount)}
          chip={critCount > 0 ? "زیر نقطهٔ سفارش -- نیاز به خرید فوری" : "چیزی زیر نقطهٔ سفارش نیست"}
          chipTone="amber"
        />
        <GradientStat
          tone="mint"
          small
          icon="receipt"
          label="خرید این ماه"
          help="fig.purchases-month"
          value={`${faNum(monthPurchases.n)} فقره`}
          chip={`به ارزش ${faToman(monthPurchases.total)}`}
          chipTone="sky"
        />
      </div>

      {expiring.length > 0 && (
        <section className="card p-[var(--space-4)]">
          <h2 className="sechead__title" style={{ color: "var(--warning)" }}>
            انقضا — {faNum(expiring.length)} سری ساخت
          </h2>
          <ul className="mt-[var(--space-3)] flex list-none flex-col gap-[var(--space-2)] p-0 text-[length:var(--text-sm)]">
            {expiring.slice(0, 12).map((b) => (
              <li key={b.id} className="flex flex-wrap items-baseline justify-between gap-[var(--space-2)] border-b border-[var(--border)] pb-[var(--space-2)]">
                <span className="text-[var(--foreground)]">
                  {stockName.get(b.product_id) ?? "کالا"}
                  <span className="text-[var(--muted)]"> · سری ساخت {b.batch_code}</span>
                </span>
                <span
                  className="tabular-nums"
                  style={{ color: (b.days_to_expiry ?? 0) < 0 ? "var(--danger)" : "var(--warning)" }}
                >
                  {b.expiry_date ? faJalaliDate(b.expiry_date) : "—"} ·{" "}
                  {(b.days_to_expiry ?? 0) < 0
                    ? `${faNum(Math.abs(b.days_to_expiry ?? 0))} روز گذشته`
                    : `${faNum(b.days_to_expiry ?? 0)} روز مانده`}{" "}
                  · {faNum(b.on_hand)} واحد
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {negatives.length > 0 && (
        <p className="m-0 rounded-[var(--radius-md)] border border-[var(--warning)] p-[var(--space-3)] text-[length:var(--text-sm)] leading-6 text-[var(--warning)]">
          موجودی {faNum(negatives.length)} کالا منفی است. یعنی خریدِ ثبت‌نشده دارید — تا
          وقتی فاکتورهای کاغذی وارد نشده‌اند این طبیعی است.
        </p>
      )}

      {lowCount > 0 && critCount === 0 && (
        <p className="m-0 rounded-[var(--radius-md)] border border-[var(--amber)] p-[var(--space-3)] text-[length:var(--text-sm)] leading-6" style={{ color: "var(--amber)" }}>
          {faNum(lowCount)} کالا به نقطهٔ سفارش نزدیک می‌شود -- وقت خوبی برای برنامه‌ریزی خرید بعدی است.
        </p>
      )}

      {warehouse === null && MANAGE_ROLES.includes(session.role) && (
        <p className="m-0 rounded-[var(--radius-md)] border border-dashed border-[var(--border)] p-[var(--space-3)] text-[length:var(--text-sm)] leading-6 text-[var(--muted)]">
          هنوز انباری تعریف نشده است؛ شمارش و ثبت کالای رسیده پس از آن باز می‌شود.{" "}
          {isOwner(session.role) ? (
            <Link href="/operations/facilities" className="inline-flex min-h-11 items-center font-medium text-[var(--accent)]">
              تعریف انبار در «مکان‌های ما»
            </Link>
          ) : (
            "از مالک بخواهید آن را در «مکان‌های ما» تعریف کند."
          )}
        </p>
      )}

      {(canCount || canReceive) && (
        <div className="flex flex-wrap gap-[var(--space-2)]">
          {canCount && <StockCountEntry rows={countRows} facility={{ id: warehouseId, name: warehouseName }} />}
          {canReceive && (
            <ReceiveEntry
              products={stock.map((r) => ({ id: r.product_id, name: r.name, base_unit: r.base_unit, avg_cost_toman: r.avg_cost_toman }))}
              suppliers={[...new Set(purchases.map((p) => p.supplier).filter((x): x is string => !!x))].slice(0, 6)}
            />
          )}
        </div>
      )}

      {stock.length === 0 ? (
        <p className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border)] p-[var(--space-6)] text-center text-[length:var(--text-sm)] text-[var(--muted)]">
          هنوز کالایی ثبت نشده است. کالاها را از صفحهٔ «کالاها و قیمت‌ها» اضافه کنید.
        </p>
      ) : (
        <InventoryBoard rows={rows} canEdit={isOwner(session.role)} />
      )}

      <BatchList rows={batches} canManage={canManageBatches} />

      {MANAGE_ROLES.includes(session.role) && <SampleReportCard rows={await sampleReport(session.organizationId)} />}
      {vans.length > 0 && <VanLoadCard vans={vans} products={await productPickList(session.organizationId)} />}
      {isOwner(session.role) && <PurchaseEntry products={products} prices={prices} />}

      {purchases.length > 0 && (
        <section className="card p-[var(--space-4)]">
          <h2 className="sechead__title">
            خریدهای اخیر
          </h2>
          <ul className="mt-[var(--space-3)] flex list-none flex-col gap-[var(--space-2)] p-0 text-[length:var(--text-sm)]">
            {purchases.map((p) => (
              <li
                key={p.id}
                className="flex flex-wrap items-baseline justify-between gap-[var(--space-2)] border-b border-[var(--border)] pb-[var(--space-2)]"
              >
                <span className="text-[var(--foreground)]">
                  {p.supplier ?? "بدون تأمین‌کننده"}
                  <span className="text-[var(--muted)]">
                    {" "}
                    · {faNum(p.line_count)} قلم
                  </span>
                </span>
                <span className="tabular-nums text-[var(--muted)]">
                  {faToman(p.total_toman)} · {faJalaliDate(p.purchase_date)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>    </>
  );
}
