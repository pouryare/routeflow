"use client";

import { useState } from "react";
import BottomSheet from "@/components/mobile/BottomSheet";
import { PersianCalendar } from "@/components/PersianDateField";
import { GoButton } from "@/components/tapflow/Answer";
import { faNum } from "@/lib/format";
import { tehranTodayIso } from "@/lib/jalali";
import { idemKeeper } from "@/lib/idemKey";
import { friendlyError } from "@/lib/userMessage";

type Preview = { eligible: number[]; alreadyScheduled: number; unavailable: number };

export default function FollowUpSheet({ ids, onClose, onDone }: { ids: number[]; onClose: () => void; onDone: () => void }) {
  const [day, setDay] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [idem] = useState(idemKeeper);

  async function submit() {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/crm/follow-ups", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(preview ? idem.headers() : {}) },
        body: JSON.stringify({ ids, day, preview: !preview, eligible: preview?.eligible }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 409) { setPreview(null); idem.renew(); }
        throw new Error(friendlyError(data.error, "زمان پیگیری ثبت نشد"));
      }
      if (preview) onDone();
      else setPreview(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "اتصال برقرار نشد؛ دوباره تلاش کنید");
    } finally { setBusy(false); }
  }

  return (
    <BottomSheet open title="زمان‌بندی تماس پیگیری" closeLabel="بستن" onClose={() => { if (!busy) onClose(); }}>
      <div className="grid gap-3">
        <p>تعداد پرونده‌های انتخاب‌شده: {faNum(ids.length)}</p>
        <PersianCalendar ariaLabel="روز تماس" value={day} min={tehranTodayIso()} onChange={(value) => {
          setDay(value); setPreview(null); setError(""); idem.renew();
        }} isDisabled={() => busy} />
        <p className="text-sm text-text-muted">تماس برای ساعت ۱۰ ثبت می‌شود و در صورت نیاز به ساعت کاری مشتری منتقل می‌شود.</p>
        {preview && <p role="status">
          {faNum(preview.eligible.length)} تماس ثبت می‌شود. {faNum(preview.alreadyScheduled)} پرونده کار باز دارد. {faNum(preview.unavailable)} پرونده در دسترس نیست.
        </p>}
        {error && <p role="alert" className="text-crit">{error}</p>}
        <GoButton icon="calendar" isDisabled={busy || !day || preview?.eligible.length === 0} onPress={() => void submit()}>
          {preview ? "ثبت زمان پیگیری" : "پیش‌نمایش زمان پیگیری"}
        </GoButton>
      </div>
    </BottomSheet>
  );
}
