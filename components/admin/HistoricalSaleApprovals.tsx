"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import SectionHead from "@/components/meridian/SectionHead";
import { Icon } from "@/components/meridian/Icon";
import { faJalaliDate } from "@/lib/jalali";
import type { SaleBatchReview } from "@/lib/repo/historicalSaleBatchApprovals";
import type { historicalSaleOptions } from "@/lib/repo/historicalSales";

const amount = (value: number) => value.toLocaleString("fa-IR");
type Name = { id: string; label: string };
const label = (values: Name[], id: number | null | undefined) =>
  id == null ? "—" : values.find(value => value.id === String(id))?.label ?? amount(id);

export default function HistoricalSaleApprovals({ batches, customers, names }: {
  batches: SaleBatchReview[];
  customers: Name[];
  names: Awaited<ReturnType<typeof historicalSaleOptions>> | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [posted, setPosted] = useState<{ orderId: number; invoiceReference: string }[]>([]);

  async function approve(event: FormEvent<HTMLFormElement>, batchId: string) {
    event.preventDefault();
    setBusy(batchId);
    setMessage("");
    try {
      const response = await fetch(`/api/admin/historical-sale-batches/${batchId}/post`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approve: true }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setPosted(data.outcomes);
      setMessage("دستهٔ فروش تاریخی ثبت شد");
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "ثبت دسته انجام نشد");
    } finally {
      setBusy(null);
    }
  }

  return <section className="card mb-3 grid gap-3 p-3">
    <SectionHead title="تأیید فروش‌های تاریخی API" />
    {!batches.length && <p className="m-0">دسته‌ای در انتظار تأیید نیست.</p>}
    {names && batches.map(batch => <details className="rounded border p-2" key={batch.id}>
      <summary className="min-h-11 cursor-pointer">
        {amount(batch.sales.length)} فروش · {batch.submitted_by_name} · {batch.integration_name} · {faJalaliDate(batch.created_at)}
      </summary>
      <p className="m-0">مهلت تأیید {faJalaliDate(batch.expires_at)}</p>
      {batch.sales.map((sale, index) => {
        const preview = batch.preview[index];
        return <div key={sale.invoiceReference + ":" + sale.customerId} className="grid gap-1 border-b py-2">
          <p className="m-0 font-semibold">{label(customers, sale.customerId)} · {sale.invoiceReference}</p>
          <p className="m-0">سفارش {faJalaliDate(sale.orderDate)} · تحویل {faJalaliDate(sale.deliveryDate)} · انبار {label(names.facilities, sale.facilityId)}</p>
          <p className="m-0">فروشنده {label(names.staff, sale.salespersonId)} · تحویل‌دهنده {label(names.staff, sale.driverId)}</p>
          <p className="m-0 break-all">منبع {sale.source}</p>
          <ul className="grid gap-1">
            {sale.lines.map((line, lineIndex) => <li key={lineIndex}>
              {label(names.packagings, line.packagingId)} · سفارش {amount(line.packs)} بسته · تحویل {amount(line.deliveredPacks ?? line.packs)} بسته
              {" · "}{amount(line.unitsPerPack)} واحد در بسته · وزن هر واحد {amount(line.kgPerUnit)} کیلوگرم
              {" · "}قیمت هر بسته {amount(line.priceToman)} تومان
              {line.costToman !== null && ` · بهای هر بسته ${amount(line.costToman)} تومان`}
              {line.batchId != null && ` · سری ساخت ${label(names.batches, line.batchId)}`}
            </li>)}
          </ul>
          <p className="m-0">فاکتور {amount(preview.invoiceToman)} · تخفیف {amount(sale.discountToman)}
            {" · "}مالیات {amount(preview.taxToman)} · مانده {amount(preview.outstandingToman)} تومان</p>
          {sale.payment && <p className="m-0">رسید {sale.payment.reference} · {sale.payment.method === "CASH" ? "نقدی" : "کارت‌به‌کارت"}
            {" · "}{faJalaliDate(sale.payment.date)} · {amount(sale.payment.amountToman)} تومان</p>}
        </div>;
      })}
      <form className="grid gap-2 pt-2" onSubmit={event => void approve(event, batch.id)}>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" required disabled={busy !== null} /> همهٔ فروش‌های این دسته را بررسی کردم
        </label>
        <button type="submit" className="btn primary touch justify-self-start" disabled={busy !== null}>
          <Icon name="check" /> تأیید و ثبت دسته
        </button>
      </form>
    </details>)}
    <p role="status" className="m-0">{busy ? "در حال بررسی و ثبت…" : message}</p>
    {posted.length > 0 && <ul className="grid gap-1">{posted.map(order => <li key={order.orderId}>
      <Link href={`/sales/orders/${order.orderId}`}>{order.invoiceReference}</Link>
    </li>)}</ul>}
  </section>;
}
