"use client";

import { useBusinessFormDraft } from "@/lib/useFormDraft";

import { toNumber } from "@/lib/money";
import { useState } from "react";
import { useRouter } from "next/navigation";
import KeypadField from "@/components/mobile/KeypadField";
import BottomSheet from "@/components/mobile/BottomSheet";
import { Icon } from "@/components/meridian/Icon";
import type { DiscountSettings } from "@/lib/repo/discounts";
import { DISCOUNT_TIERS, validDiscountPolicy, type DiscountPolicy } from "@/lib/discounts";

const labels = { rep: "کارشناس فروش", manager: "مدیر فروش", deputy: "معاون مدیرعامل" };
const fields = { percent: "سقف درصد تخفیف", toman: "سقف مبلغ تخفیف (تومان)", margin: "حداقل حاشیه پس از هزینه (٪)" } as const;
const blankPolicy: DiscountPolicy = {
  rep: { percent: 0, toman: 0, margin: 0 },
  manager: { percent: 0, toman: 0, margin: 0 },
  deputy: { percent: 0, toman: 0, margin: 0 },
  delivery: 0,
  commission: 0,
};

/** The two company discount settings, each a keypad field; one save bar at the bottom. */
export default function DiscountSettingsForm({ initial }: { initial: DiscountSettings }) {
  const router = useRouter();
  const draft = useBusinessFormDraft("discount-settings.v1", "company", () => ({
    auto: String(initial.auto_pass_pct), commission: String(initial.commission_pct), policy: initial.policy ?? blankPolicy, advanced: !!initial.policy,
  }));
  const [auto, setAuto] = draft.field("auto");
  const [commission, setCommission] = draft.field("commission");
  const [policy, setPolicy] = draft.field("policy");
  const [advanced, setAdvanced] = draft.field("advanced");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = toNumber(auto) !== initial.auto_pass_pct || toNumber(commission) !== initial.commission_pct ||
    advanced !== !!initial.policy || (advanced && JSON.stringify(policy) !== JSON.stringify(initial.policy));

  const save = async () => {
    if (busy) return;
    const autoPct = auto.trim() === "" ? 0 : toNumber(auto);
    const commissionPct = commission.trim() === "" ? 0 : toNumber(commission);
    if (autoPct === null || commissionPct === null || (advanced && !validDiscountPolicy(policy))) {
      setMsg({ ok: false, text: "مقدار نامعتبر است" });
      return;
    }
    const revision = draft.revision();
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/discount-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ auto_pass_pct: autoPct, commission_pct: commissionPct, policy: advanced ? policy : null }),
      });
      const j = (await res.json().catch(() => null)) as { error?: string } | null;
      if (res.ok) {
        draft.clearSubmitted(revision, { auto, commission, policy, advanced });
        setMsg({ ok: true, text: "ذخیره شد" });
        setOpen(false);
        router.refresh();
      } else setMsg({ ok: false, text: j?.error ?? "ذخیره نشد؛ دوباره تلاش کنید" });
    } catch {
      setMsg({ ok: false, text: "ذخیره نشد؛ دوباره تلاش کنید" });
    } finally {
      setBusy(false);
    }
  };

  const close = () => {
    if (busy) return;
    setOpen(false);
    setMsg(null);
  };

  return (
    <>
      <div className="card mb-3 flex flex-wrap items-center gap-3 p-3">
        <button type="button" className="btn ghost touch" aria-haspopup="dialog" aria-expanded={open}
          onClick={() => { setMsg(null); setOpen(true); }}>
          <Icon name="edit" size="sm" /> ویرایش تنظیمات تخفیف
        </button>
        {msg?.ok && <p role="status" className="m-0 text-good">{msg.text}</p>}
      </div>
      <BottomSheet open={open} title="تنظیمات تخفیف" closeLabel="بستن تنظیمات تخفیف" dirty={dirty && !busy && draft.status === "unavailable"}
        onClose={close} expandable wide>
      <form className="flex flex-col gap-[var(--space-4)] p-[var(--space-4)]" dir="rtl" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={advanced} onChange={(e) => setAdvanced(e.target.checked)} /> سقف جداگانه برای هر نقش</label>
        {advanced ? <>
          <p>هر سه شرط باید برقرار باشد. مثلاً سقف ۵٪ و ۱۰۰٬۰۰۰ تومان یعنی تخفیف ۸۰٬۰۰۰ تومانی که ۶٪ سفارش است به نقش بالاتر می‌رود. سقف صفر یعنی آن نقش اجازهٔ تخفیف ندارد.</p>
          {DISCOUNT_TIERS.map((tier) => <fieldset key={tier} className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-3">
            <legend className="px-2 font-medium">{labels[tier]}</legend>
            {(["percent", "toman", "margin"] as const).map((field) => <KeypadField key={field}
              label={fields[field]} unit={field === "toman" ? "تومان" : "٪"} decimal={field !== "toman"}
              value={String(policy[tier][field])} onChange={(value) => setPolicy((current) => ({
                ...current, [tier]: { ...current[tier], [field]: toNumber(value) ?? 0 },
              }))} />)}
          </fieldset>)}
          <KeypadField label="برآورد هزینهٔ ارسال هر سفارش" unit="تومان" value={String(policy.delivery)}
            onChange={(value) => setPolicy((current) => ({ ...current, delivery: toNumber(value) ?? 0 }))} />
          <KeypadField label="برآورد پورسانت از مبلغ فروش پس از تخفیف" unit="٪" decimal value={String(policy.commission)}
            onChange={(value) => setPolicy((current) => ({ ...current, commission: toNumber(value) ?? 0 }))} />
          <p>مثلاً اگر بهای کالا ۸۰٬۰۰۰ و ارسال ۴٬۰۰۰ تومان باشد، با پورسانت ۵٪ باید دست‌کم ۸۸٬۴۲۲ تومان دریافت کنید تا این هزینه‌ها پوشش داده شود.</p>
        </> : <>
        <span className="text-[length:var(--text-sm)] font-medium">تخفیف بدون نیاز به تأیید تا</span>
        <KeypadField label="تخفیف بدون نیاز به تأیید تا" value={auto} onChange={setAuto} unit="٪" decimal />
        <p className="m-0 text-[length:var(--text-sm)] text-[var(--muted)]">
          تخفیفِ کمتر از این درصد خودکار تأیید می‌شود. صفر یعنی هر تخفیف منتظر تأیید می‌ماند.
        </p>
        </>}
        <span className="text-[length:var(--text-sm)] font-medium">سهم کمیسیون از تخفیف</span>
        <KeypadField label="سهم کمیسیون از تخفیف" value={commission} onChange={setCommission} unit="٪" decimal />
        <p className="m-0 text-[length:var(--text-sm)] text-[var(--muted)]">
          چند درصدِ تخفیفِ تأییدشده از کمیسیون افراد انتخاب‌شده کم شود. بقیه را شرکت می‌پذیرد.
        </p>
        {msg && !msg.ok && (
          <p role="alert" className="m-0 text-[length:var(--text-sm)] text-crit">
            {msg.text}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button className="btn solid touch" type="submit" disabled={busy || !dirty}>
            <Icon name="save" size="sm" /> {busy ? "در حال ذخیره…" : "ذخیرهٔ تنظیمات"}
          </button>
          <button className="btn ghost touch" type="button" disabled={busy} onClick={close}>
            <Icon name="x" size="sm" /> انصراف از ویرایش
          </button>
        </div>
      </form>
      </BottomSheet>
    </>
  );
}
