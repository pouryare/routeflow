"use client";

import { Button, Card, ProgressBar } from "@heroui/react";
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Icon } from "@/components/meridian/Icon";
import SectionHead from "@/components/meridian/SectionHead";
import { faNum, faToman } from "@/lib/format";
import { isToman, toNumber } from "@/lib/money";
import KeypadField from "@/components/mobile/KeypadField";
import SmartPicker from "@/components/mobile/SmartPicker";
import type { AllocationDraft, OpenOrder, Payment } from "@/lib/paymentsView";

/** An inline editor for re-splitting the same receipt across delivered orders and on-account credit. */
export default function AllocationEditor({ payment, draft, setDraft, openOrders, error, saving, onSave, onCancel }: {
  payment: Payment;
  draft: AllocationDraft[];
  setDraft: Dispatch<SetStateAction<AllocationDraft[]>>;
  openOrders: OpenOrder[];
  error: string | null;
  saving: boolean;
  onSave: () => void;
  onCancel: () => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const [original] = useState(() => new Map(draft.map((row) => [row.order_id, row.amount_toman])));
  useEffect(() => { panel.current?.focus(); }, []);
  const allocated = draft.reduce((sum, row) => sum + row.amount_toman, 0);
  const capacity = (order: OpenOrder) => Math.max(0, order.total_toman - order.paid_toman + (original.get(order.id) ?? 0));
  const canSave = allocated === payment.amount_toman && draft.every((row) => {
    const order = openOrders.find((item) => item.id === row.order_id);
    return isToman(row.amount_toman) && row.amount_toman >= 0 && (!order || row.amount_toman <= capacity(order));
  });
  const available = openOrders.filter((order) => capacity(order) > 0 && !draft.some((row) => row.order_id === order.id));
  const adjustedAmount = (orderId: number | null, value: string) => {
    const amount = value.trim() === "" ? 0 : toNumber(value);
    if (amount === null || amount < 0 || !isToman(amount)) return;
    setDraft((current) => current.some((row) => row.order_id === orderId)
      ? current.map((row) => row.order_id === orderId ? { ...row, amount_toman: amount } : row)
      : [...current, { order_id: orderId, amount_toman: amount }]);
  };
  const onAccount = draft.find((row) => row.order_id === null)?.amount_toman ?? 0;

  return (
    <section ref={panel} tabIndex={-1} aria-label="ویرایش تخصیص دریافت" aria-busy={saving}>
      <Card className="gap-3">
        <SectionHead help="card.allocation" title="تخصیص این دریافت" as="h3" />
        <p className="m-0 text-sm text-text-muted">
          مبلغ دریافت را بین سفارش‌ها و حساب مشتری تقسیم کنید. جمع تخصیص باید با مبلغ دریافت برابر باشد.
        </p>
        <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0" disabled={saving}>
          <ul className="m-0 grid list-none gap-2 p-0">
            {draft.filter((row) => row.order_id !== null).map((row) => {
              const order = openOrders.find((item) => item.id === row.order_id);
              const title = `سفارش ${faNum(Number(row.order_id))}`;
              return (
                <li key={row.order_id} className="grid items-center gap-2 rounded-lg border border-border p-2 sm:grid-cols-[1fr_auto_auto]">
                  <div>
                    <span className="font-medium">{title}</span>
                    {order && <p className={`m-0 text-xs ${row.amount_toman > capacity(order) ? "text-crit" : "text-text-muted"}`}>
                      {row.amount_toman > capacity(order) ? "مبلغ بیش از سقف است. " : ""}سقف این تخصیص {faToman(capacity(order))}
                    </p>}
                  </div>
                  <KeypadField label={`مبلغ تخصیص به ${title}`} unit="تومان" value={String(row.amount_toman)}
                    onChange={(value) => adjustedAmount(row.order_id, value)} />
                  <Button type="button" variant="ghost" className="touch" isDisabled={saving} aria-label={`حذف تخصیص ${title}`}
                    onPress={() => {
                      panel.current?.focus();
                      setDraft((current) => current.filter((item) => item.order_id !== row.order_id));
                    }}>
                    <Icon name="minus" size="sm" /> برداشتن ردیف
                  </Button>
                </li>
              );
            })}
          </ul>
          {available.length > 0 && (
            <SmartPicker scope="payment-allocation-orders" label="افزودن سفارش به تخصیص" placeholder="افزودن ردیف سفارش"
              items={available.map((order) => ({ id: String(order.id), label: `سفارش ${faNum(order.id)} · مانده ${faToman(capacity(order))}` }))}
              value="" onChange={(id) => {
                const orderId = Number(id);
                setDraft((current) => current.some((row) => row.order_id === orderId) ? current : [...current, { order_id: orderId, amount_toman: 0 }]);
              }} />
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>باقی‌مانده روی حساب مشتری</span>
            <KeypadField label="باقی‌مانده روی حساب مشتری" unit="تومان" value={String(onAccount)}
              onChange={(value) => adjustedAmount(null, value)} />
          </div>
        </fieldset>
        <ProgressBar aria-label="سهم تخصیص‌یافته از دریافت" value={payment.amount_toman > 0 ? Math.min(100, allocated * 100 / payment.amount_toman) : 0} size="sm">
          <ProgressBar.Track><ProgressBar.Fill /></ProgressBar.Track>
        </ProgressBar>
        <p className="m-0 text-sm text-text-muted" role="status">
          جمع تخصیص {faToman(allocated)} از {faToman(payment.amount_toman)}
          {allocated > payment.amount_toman ? " · بیش از مبلغ دریافت" : ""}
        </p>
        {error && <p className="m-0 text-sm text-crit" role="alert">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" className="touch" isDisabled={!canSave || saving} onPress={onSave}>
            <Icon name="save" size="sm" /> {saving ? "در حال ذخیرهٔ تخصیص…" : "ذخیرهٔ تخصیص"}
          </Button>
          <Button variant="ghost" className="touch" isDisabled={saving} onPress={onCancel}>
            <Icon name="x" size="sm" /> انصراف از ویرایش تخصیص
          </Button>
        </div>
      </Card>
    </section>
  );
}
