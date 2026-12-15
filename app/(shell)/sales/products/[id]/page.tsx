import Image from "next/image";
import Link from "next/link";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { COOKIE_NAME } from "@/lib/auth";
import { getSessionFromCookies } from "@/lib/session";
import { isOwner, isVanRole, MANAGE_ROLES } from "@/lib/roles";
import { catalogueFor } from "@/lib/repo/sessionReads";
import { ownerCostingFor, priceHistoryFor, productSalesFor, type PriceHistoryRow } from "@/lib/repo/productsView";
import { stockLevels } from "@/lib/repo/stock";
import { faNum, faToman } from "@/lib/format";
import { faJalaliDate, tehranTodayIso } from "@/lib/jalali";
import { Icon } from "@/components/meridian/Icon";
import SectionHead from "@/components/meridian/SectionHead";
import SplineChart from "@/components/charts/SplineChart";
import CatalogueEditor from "@/components/sales/CatalogueEditor";
import ProductDetailsEditor from "@/components/sales/ProductDetailsEditor";
import ProductInfoEditor from "@/components/sales/ProductInfoEditor";
import { pageMetadata } from "@/lib/pageMeta";
import type { Metadata } from "next";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const session = await getSessionFromCookies((await cookies()).get(COOKIE_NAME)?.value);
  if (!session) return pageMetadata("/sales/products");
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) return pageMetadata("/sales/products");
  const [product] = await catalogueFor(session, { productId: id, includeInactive: isOwner(session.role), onDate: tehranTodayIso() });
  return product ? { title: product.name } : pageMetadata("/sales/products");
}

export default async function ProductPage({ params }: PageProps<"/sales/products/[id]">) {
  const session = await getSessionFromCookies((await cookies()).get(COOKIE_NAME)?.value);
  if (!session) redirect("/login");
  if (isVanRole(session.role)) redirect("/work/route");

  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  const owner = isOwner(session.role);
  const today = tehranTodayIso();
  const [product] = await catalogueFor(session, { productId: id, includeInactive: owner, onDate: today });
  if (!product) notFound();

  const [history, sales, stock, costing] = await Promise.all([
    priceHistoryFor(session, id),
    owner ? productSalesFor(session.organizationId, id) : null,
    owner ? stockLevels(session.organizationId, id).then(([row]) => row) : null,
    owner ? ownerCostingFor(session, [product], today) : null,
  ]);
  const priceGroups = new Map<number | null, PriceHistoryRow[]>();
  for (const row of history) {
    const group = priceGroups.get(row.packaging_id) ?? [];
    group.push(row);
    priceGroups.set(row.packaging_id, group);
  }
  const basis = costing?.basisByProduct.get(id);
  const categoryLabel = product.category?.trim() ?? "";

  return <div className="grid min-w-0 gap-5" dir="rtl">
    <Link href="/sales/products" className="btn inline-flex min-h-11 w-fit items-center gap-2">
      <Icon name="arrow-right" size="sm" /> کالاها و قیمت‌ها
    </Link>
    <section className="card grid gap-3 p-4">
      <h1 className="text-2xl font-semibold">{product.name}</h1>
      <p>{faNum(product.kg_per_base_unit)} کیلوگرم در هر {product.base_unit} · {product.active ? "فعال" : "غیرفعال"}</p>
      {product.sku && <p>کد کالا {product.sku}</p>}
      {categoryLabel && <p>دسته‌بندی: {categoryLabel}</p>}
      {product.notes && <p className="whitespace-pre-wrap">{product.notes}</p>}
      {product.selling_points && <p className="whitespace-pre-wrap">{product.selling_points}</p>}
      {product.how_to_say && <p>{product.how_to_say}</p>}
      {product.image_id && <Image unoptimized src={`/api/content-images/${product.image_id}/file?size=thumb`} alt={product.name} width={160} height={160} className="max-w-full rounded-md object-contain" />}
    </section>

    {sales && <section className="card grid gap-3 p-4">
      <SectionHead title="فروش و موجودی" sub="فروش کل بر اساس سفارش‌های تحویل‌شده و موجودی همهٔ مکان‌ها" />
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div><dt>فروش کل</dt><dd>{faNum(sales.units)} {product.base_unit} · {faNum(sales.kg)} کیلوگرم</dd></div>
        <div><dt>موجودی فیزیکی</dt><dd>{faNum(stock?.on_hand ?? 0)} {product.base_unit}</dd></div>
        <div><dt>رزروشده</dt><dd>{faNum(stock?.reserved ?? 0)} {product.base_unit}</dd></div>
        <div><dt>قابل فروش</dt><dd>{faNum(stock?.available ?? 0)} {product.base_unit}</dd></div>
      </dl>
      {stock?.earliest_expiry && <p>نزدیک‌ترین انقضا {faJalaliDate(stock.earliest_expiry)}</p>}
    </section>}

    <section className="card grid gap-3 p-4">
      <SectionHead title="بسته‌بندی و قیمت امروز" />
      {product.packagings.length === 0 && <p>بسته‌بندی ثبت نشده است.</p>}
      <ul className="grid gap-3">
        {product.packagings.map((pack) => <li key={pack.id} className="flex flex-wrap justify-between gap-2">
          <span>{pack.name} · {faNum(pack.qty_per_pack)} {product.base_unit} · {faNum(pack.qty_per_pack * product.kg_per_base_unit)} کیلوگرم{pack.active ? "" : " · غیرفعال"}</span>
          <span>{pack.price_toman === null ? "قیمت ثبت نشده" : faToman(pack.price_toman)}</span>
        </li>)}
      </ul>
    </section>

    <section className="grid min-w-0 gap-4">
      <SectionHead title="تاریخچهٔ قیمت‌ها" />
      {!history.length && <p>هنوز قیمتی ثبت نشده است.</p>}
      {[...priceGroups].map(([packId, rows]) => {
        const title = rows[0].packaging_name ?? "قیمت عمومی کالا";
        return <div key={packId ?? "general"} className="card grid min-w-0 gap-3 p-4">
          {rows.length > 1 ? <SplineChart title={title} labels={rows.map((r) => faJalaliDate(r.valid_from))}
            series={[{ label: "قیمت", values: rows.map((r) => r.price_toman) }]} formatValue={faToman} />
            : <SectionHead as="h3" title={title} />}
          <ul className="grid gap-1">
            {rows.map((row) => <li key={row.id} className="flex flex-wrap justify-between gap-2">
              <span>{faJalaliDate(row.valid_from)}{row.valid_from.slice(0, 10) > today ? " · برنامه‌ریزی‌شده" : ""}</span>
              <span>{faToman(row.price_toman)}</span>
            </li>)}
          </ul>
        </div>;
      })}
    </section>

    {owner && <>
      <ProductDetailsEditor id={id} product={{
        name: product.name, baseUnit: product.base_unit, weight: product.kg_per_base_unit, sku: product.sku ?? "",
        notes: product.notes ?? "", active: !!product.active, sellOff: !!product.sell_off,
        reorderPoint: product.reorder_point, targetStock: product.target_stock,
      }} packs={product.packagings.map((pack) => ({
        packagingId: pack.id, name: pack.name, quantity: pack.qty_per_pack, barcode: pack.barcode ?? "", active: !!pack.active,
      }))} />
      <CatalogueEditor selectedProductId={id} companyRatePerKg={costing?.companyRatePerKg ?? null} products={[{
        id, name: product.name, base_unit: product.base_unit, kg_per_base_unit: product.kg_per_base_unit,
        avg_cost_toman: product.avg_cost_toman, cost_toman: basis?.cost_toman ?? 0,
        cost_method: basis?.method ?? null, packagings: product.packagings,
      }]} />
    </>}
    {MANAGE_ROLES.includes(session.role) && <ProductInfoEditor products={[{
      id, name: product.name, category: product.category ?? null, image_id: product.image_id ?? null,
      selling_points: product.selling_points ?? null, how_to_say: product.how_to_say ?? null,
    }]} />}
  </div>;
}
