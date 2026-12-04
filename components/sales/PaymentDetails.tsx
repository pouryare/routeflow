"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import BottomSheet from "@/components/mobile/BottomSheet";
import ActivityTimeline from "@/components/ActivityTimeline";
import { Icon } from "@/components/meridian/Icon";
import { faNum, faToman } from "@/lib/format";
import { faJalaliDateTime } from "@/lib/jalali";
import { METHOD_LABEL, type Payment, type AllocationDraft } from "@/lib/paymentsView";
import { friendlyError } from "@/lib/userMessage";
import PaymentAttachment from "./PaymentAttachment";

type Detail = { payment: Payment & { receipt_photo_stem?: string | null }; allocations: (AllocationDraft & { id: number; created_at: string })[] };

export default function PaymentDetails({ paymentId, customer, onClose, canAllocate }: {
  paymentId: number;
  customer: string;
  canAllocate: boolean;
  onClose: () => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ data: Detail; error?: never } | { data?: never; error: string } | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    fetch(`/api/payments/${paymentId}?view=detail`, { cache: "no-store", signal: abort.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null);
        if (!response.ok || !data?.payment) throw new Error(friendlyError(data?.error, "دریافت بارگذاری نشد"));
        if (!abort.signal.aborted) setState({ data: { payment: data.payment, allocations: data.allocations ?? [] } });
      })
      .catch((error) => {
        if (!abort.signal.aborted) setState({ error: friendlyError(error instanceof Error ? error.message : null, "دریافت بارگذاری نشد") });
      });
    return () => abort.abort();
  }, [attempt, paymentId]);

  const payment = state?.data?.payment;
  const allocations = state?.data?.allocations ?? [];
  return (
    <BottomSheet open title="جزئیات دریافت" closeLabel="بستن جزئیات دریافت" onClose={onClose} wide>
      {payment ? (
        <div className="grid gap-4">
          <section className="card p-3">
            <h3 className="sechead__title">{faToman(payment.amount_toman)}</h3>
            <dl className="grid gap-2">
              {[
                ["مشتری", customer], ["روش", METHOD_LABEL[payment.method] ?? "نامشخص"],
                ["تاریخ", faJalaliDateTime(payment.received_at)],
                ...(payment.reference ? [["شمارهٔ پیگیری", payment.reference]] : []),
                ...(payment.note ? [["یادداشت", payment.note]] : []),
              ].map(([label, value]) => <div className="flex flex-wrap justify-between gap-2" key={label}>
                <dt className="text-text-muted">{label}</dt><dd className="m-0 break-words">{value}</dd>
              </div>)}
            </dl>
          </section>
          <ActivityTimeline label="رویدادهای دریافت" entries={[
            { id: "received", title: "دریافت ثبت شد", at: payment.received_at, icon: "wallet" },
            ...(payment.voided_at ? [{ id: "voided", title: "دریافت ابطال شد", at: payment.voided_at,
              icon: "undo" as const, detail: payment.void_reason }] : []),
          ]} />
          {allocations.length > 0 && (
            <section className="card p-3">
              <h3 className="sechead__title">تخصیص دریافت</h3>
              <ActivityTimeline label="جزئیات تخصیص" entries={allocations.map((allocation) => ({
                id: allocation.id, at: allocation.created_at, icon: "link",
                title: allocation.order_id === null ? "اعتبار حساب مشتری" : canAllocate
                  ? <Link href={`/sales/orders/${allocation.order_id}`}>سفارش {faNum(allocation.order_id)}</Link>
                  : `سفارش ${faNum(allocation.order_id)}`,
                detail: faToman(Number(allocation.amount_toman)),
              }))} />
            </section>
          )}
          <PaymentAttachment id={paymentId} hasReceipt={Boolean(payment.receipt_photo_stem)} editable={!payment.voided_at} />
        </div>
      ) : state?.error ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert">{state.error}</p>
          <button type="button" className="btn ghost touch" onClick={() => { setState(null); setAttempt((n) => n + 1); }}>
            <Icon name="refresh" size="sm" /> تلاش دوباره
          </button>
        </div>
      ) : <p role="status">در حال بارگذاری دریافت…</p>}
    </BottomSheet>
  );
}
