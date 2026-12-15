"use client";

import { Button } from "@heroui/react";
import { useState } from "react";
import { FieldArea, FieldInput } from "@/components/FieldInput";
import { Icon } from "@/components/meridian/Icon";
import BottomSheet from "@/components/mobile/BottomSheet";
import { faNum } from "@/lib/format";
import { idemKeeper } from "@/lib/idemKey";
import { friendlyError } from "@/lib/userMessage";

type Preview = { name: string | null; totals: Record<string, number>; blockers: string[]; confirmation: string | null };

export default function CrmPurgeSheet({ target, onClose, onDone }: {
  target: number | "all"; onClose: () => void; onDone: (deleted: number) => void;
}) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [idem] = useState(idemKeeper);
  const all = target === "all";
  const phrase = all ? "حذف همه" : "حذف پرونده";

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/crm/purge", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(preview ? idem.headers() : {}) },
        body: JSON.stringify(preview ? { target, confirmation: preview.confirmation, typed, reason } : { target, preview: true }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 409) {
          setPreview(null);
          setTyped("");
          idem.renew();
        }
        throw new Error(friendlyError(data.error, "حذف پرونده انجام نشد"));
      }
      if (preview) onDone(data.deleted);
      else setPreview(data);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "اتصال برقرار نشد؛ دوباره تلاش کنید.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <BottomSheet open title={all ? "حذف همهٔ پرونده‌های شرکت" : "حذف همیشگی پرونده"} closeLabel="بستن" onClose={() => { if (!busy) onClose(); }}>
      <div className="grid gap-3">
        <p>{all ? "همهٔ مشتریان و سرنخ‌های شرکت، از جمله پرونده‌های بسته، در این عملیات بررسی می‌شوند."
          : "پروندهٔ انتخاب‌شده و پرونده‌هایی که در آن ادغام شده‌اند بررسی می‌شوند."}</p>
        <p className="text-crit">حذف پرونده و سوابق وابستهٔ فروش، انبار و حسابداری برگشت‌پذیر نیست.</p>
        {preview && <div role="status" className="grid gap-2">
          {preview.name && <p className="font-medium">{preview.name}</p>}
          <p>{faNum(preview.totals.customers ?? 0)} پرونده، {faNum(preview.totals.orders ?? 0)} سفارش، {faNum(preview.totals.payments ?? 0)} پرداخت، {faNum(preview.totals.journals ?? 0)} سند حسابداری و {faNum(preview.totals.stock_movements ?? 0)} گردش انبار.</p>
          {preview.blockers.length > 0 && <ul>{preview.blockers.map(blocker => <li key={blocker}>{blocker}</li>)}</ul>}
        </div>}
        {preview?.confirmation && <>
          <label>دلیل حذف
            <FieldArea className="w-full" value={reason} maxLength={500} disabled={busy} onChange={event => {
              setReason(event.target.value); idem.renew();
            }} />
          </label>
          <label>برای تأیید، «{phrase}» را وارد کنید
            <FieldInput className="w-full" value={typed} disabled={busy} autoComplete="off" onChange={event => setTyped(event.target.value)} />
          </label>
        </>}
        {error && <p role="alert" className="text-crit">{error}</p>}
        {(!preview || preview.confirmation) && (
          <Button className="touch" variant={preview ? "danger" : "secondary"}
            isDisabled={busy || (preview !== null && (typed !== phrase || !reason.trim()))}
            onPress={() => void submit()}>
            <Icon name={preview ? "trash" : "clipboard"} size="sm" />
            {preview ? "حذف همیشگی" : "پیش‌نمایش حذف"}
          </Button>
        )}
      </div>
    </BottomSheet>
  );
}
