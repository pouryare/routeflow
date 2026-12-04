"use client";

import { useRef, useState } from "react";
import { Button, Card } from "@heroui/react";
import { useRouter } from "next/navigation";
import BottomSheet from "@/components/mobile/BottomSheet";
import { ChipGroup } from "@/components/mobile/ChipGroup";
import KeypadField from "@/components/mobile/KeypadField";
import JalaliDatePicker from "@/components/JalaliDatePicker";
import { FieldInput } from "@/components/FieldInput";
import { Icon } from "@/components/meridian/Icon";
import { GoButton } from "@/components/tapflow/Answer";
import { idemKeeper } from "@/lib/idemKey";
import { friendlyError } from "@/lib/userMessage";
import { faJalaliDate, tehranTodayIso } from "@/lib/jalali";
import { faToman } from "@/lib/format";
import { toToman } from "@/lib/money";
import { TRANSFER_ACCOUNTS } from "@/lib/transferAccounts";

/** A4 «انتقال وجه»: from, to, amount, date, bank tracking number and an optional fee, in one entry. Example: box → bank, 5,000,000. */
export default function TransferSheet() {
  const router = useRouter();
  const [idem] = useState(idemKeeper);
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState("1101");
  const [to, setTo] = useState("1102");
  const [amount, setAmount] = useState("");
  const [fee, setFee] = useState("");
  const [date, setDate] = useState(tehranTodayIso);
  const [tracking, setTracking] = useState("");
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const inFlight = useRef(false);
  const [step, setStep] = useState<"edit" | "review" | "done">("edit");
  const [error, setError] = useState<string | null>(null);
  const opts = TRANSFER_ACCOUNTS.map((a) => ({ id: a.code, label: a.label }));
  const amountN = toToman(amount);
  const feeN = fee === "" ? 0 : toToman(fee);

  const valid = amountN !== null && amountN > 0 && feeN !== null && feeN >= 0 && from !== to;
  const fromLabel = opts.find(({ id }) => id === from)?.label ?? from;
  const toLabel = opts.find(({ id }) => id === to)?.label ?? to;
  function close() {
    if (inFlight.current) return;
    if (uncertain) { setOpen(false); return; }
    if (step === "done") {
      setAmount("");
      setFee("");
      setTracking("");
    }
    setStep("edit");
    setError(null);
    setOpen(false);
  }

  async function save() {
    if (inFlight.current || !valid || step !== "review") return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/accounting/transfers", { method: "POST", headers: { "Content-Type": "application/json", ...idem.headers() }, body: JSON.stringify({ from, to, amount_toman: amountN, fee_toman: feeN, date, tracking }) }).catch(() => null);
    const j = (await res?.json().catch(() => ({}))) as { error?: string } | undefined;
    inFlight.current = false;
    setBusy(false);
    if (res?.ok) {
      setUncertain(false);
      idem.renew();
      setStep("done");
      router.refresh();
    } else if (!res || res.status === 409 || res.status >= 500) {
      setUncertain(true);
      setError("نتیجهٔ انتقال هنوز مشخص نیست. همین درخواست را دوباره بررسی کنید تا از ثبت تکراری جلوگیری شود.");
    } else {
      setUncertain(false);
      setError(friendlyError(j?.error, "انتقال ثبت نشد؛ دوباره تلاش کنید"));
    }
  }

  return (
    <>
      <button data-tour="open:transfer" type="button" onClick={() => setOpen(true)} className="inline-flex min-h-[44px] items-center justify-center gap-[var(--space-2)] rounded-[var(--radius-md)] border border-[var(--border)] px-[var(--space-4)] text-[length:var(--text-sm)]">
        <Icon name="repeat" size="md" />
        انتقال وجه
      </button>
      <BottomSheet open={open} title="انتقال وجه" subtitle="بین صندوق، بانک و تنخواه" onClose={close} closeLabel="بستن فرم انتقال وجه">
        {step === "edit" ? (
        <div className="flex flex-col gap-[var(--space-3)]" dir="rtl">
          <ChipGroup wrap group={{ id: "from", label: "از", mode: "single", neutral: "__none", value: from, onChange: (v) => { if (v !== "__none") setFrom(v as string); }, options: opts }} />
          <ChipGroup wrap group={{ id: "to", label: "به", mode: "single", neutral: "__none", value: to, onChange: (v) => { if (v !== "__none") setTo(v as string); }, options: opts }} />
          <KeypadField label="مبلغ انتقال" value={amount} onChange={setAmount} unit="تومان" />
          <div className="flex flex-wrap gap-2" role="group" aria-label="مبلغ‌های پیشنهادی">
            {[1_000_000, 5_000_000, 10_000_000].map((value) => (
              <Button key={value} type="button" variant="secondary" className="touch" aria-pressed={amountN === value}
                onPress={() => setAmount(String(value))}><Icon name="wallet" size="sm" />{faToman(value)}</Button>
            ))}
          </div>
          <JalaliDatePicker id="transfer-date" label="تاریخ" value={date} onChange={setDate} />
          <FieldInput value={tracking} onChange={(e) => setTracking(e.target.value)} aria-label="شمارهٔ پیگیری بانک" placeholder="شمارهٔ پیگیری بانک (اختیاری)" className="min-h-[44px] w-full" />
          <KeypadField label="کارمزد (اختیاری)" value={fee} onChange={setFee} unit="تومان" />
          <GoButton icon="eye" isDisabled={!valid} onPress={() => setStep("review")}>بازبینی انتقال</GoButton>
        </div>
        ) : (
          <Card className="gap-4" aria-busy={busy}>
            <h2 className="sechead__title">{step === "done" ? "انتقال ثبت شد" : "بازبینی انتقال وجه"}</h2>
            {step === "done" && <p className="sr-only" role="status">انتقال وجه با موفقیت ثبت شد.</p>}
            <dl className="grid gap-2 text-sm">
              {[
                ["حساب مبدأ", fromLabel], ["حساب مقصد", toLabel],
                ["مبلغ انتقال", amountN === null ? "—" : faToman(amountN)],
                ["کارمزد", feeN === null ? "—" : faToman(feeN)], ["تاریخ", faJalaliDate(date)],
                ...(tracking.trim() ? [["شمارهٔ پیگیری بانک", tracking.trim()]] : []),
              ].map(([label, value]) => (
                <div className="flex flex-wrap justify-between gap-2" key={label}>
                  <dt className="text-text-muted">{label}</dt><dd className="m-0">{value}</dd>
                </div>
              ))}
            </dl>
            {error && <p className="text-sm text-crit" role="alert">{error}</p>}
            <div className="flex flex-wrap items-center gap-2">
              {step === "done" ? (
                <GoButton icon="check" onPress={close}>پایان انتقال</GoButton>
              ) : (
                <>
                  <GoButton icon={uncertain ? "refresh" : "repeat"} isDisabled={busy} onPress={() => void save()}>
                    {busy ? "در حال ثبت انتقال…" : uncertain ? "بررسی دوبارهٔ انتقال" : "ثبت انتقال"}
                  </GoButton>
                  <Button variant="secondary" className="touch" isDisabled={busy || uncertain} onPress={() => { setError(null); setStep("edit"); }}>
                    <Icon name="edit" size="sm" /> ویرایش انتقال
                  </Button>
                </>
              )}
            </div>
          </Card>
        )}
      </BottomSheet>
    </>
  );
}
