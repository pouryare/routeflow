"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/meridian/Icon";
import { Button } from "@heroui/react";
import Link from "next/link";
import { FieldInput } from "@/components/FieldInput";
import PersianDateField from "@/components/PersianDateField";
import { friendlyError } from "@/lib/userMessage";
import { useToast } from "@/components/ToastProvider";
import { idemKeeper } from "@/lib/idemKey";
import { faJalaliDate } from "@/lib/jalali";
import type { HistoryReviewItem } from "@/lib/repo/crm/historyReview";

const labels = { date: "تاریخ رویداد نامشخص", note: "یادداشت بدون تطبیق", order: "سفارش بدون تطبیق" };

export default function HistoryReview({ items, canQueueUnassigned }: { items: HistoryReviewItem[]; canQueueUnassigned: boolean }) {
  const [queue, setQueue] = useState(false);
  const [active, setActive] = useState<number | null>(null);
  const router = useRouter();
  const row = items.find((item) => item.id === active) ?? items[0];
  return <section className="kblock" data-tour="crm:history-review">
    <div className="bhead"><h2>بررسی سوابق تاریخی</h2></div>
    <div className="kblock__body grid gap-3">
      {canQueueUnassigned && <Button className="touch justify-self-start" variant="secondary"
        aria-expanded={queue} onPress={() => setQueue(!queue)}><Icon name={queue ? "x" : "plus"} size="sm" /> {queue ? "بستن فرم" : "ثبت مدرک بدون تطبیق"}</Button>}
      {queue && <ReviewEditor key="new" onDone={() => { setQueue(false); router.refresh(); }} />}
      {row ? <>
        <div className="flex flex-wrap gap-2" role="group" aria-label="مدارک به تفکیک مشکل">
          {Object.entries(labels).map(([kind, label]) => {
            const first = items.find((item) => item.kind === kind);
            return <Button key={kind} className="touch" variant={row.kind === kind ? "primary" : "secondary"}
              aria-pressed={row.kind === kind} isDisabled={!first} onPress={() => setActive(first!.id)}><Icon name="filter" size="sm" /> {label}</Button>;
          })}
        </div>
        <ReviewEditor key={row.id} item={row} onDone={() => {
          const index = items.findIndex((item) => item.id === row.id);
          setActive((items.slice(index + 1).find((item) => item.kind === row.kind) ?? items.find((item) => item.id !== row.id))?.id ?? null);
          router.refresh();
        }} />
        {items.length > 1 && <Button className="touch justify-self-start" variant="tertiary"
          onPress={() => setActive(items[(items.indexOf(row) + 1) % items.length].id)}><Icon name="clock" size="sm" /> بررسی بعداً</Button>}
      </> : <p className="text-text-muted">مدرکی در انتظار بررسی نیست.</p>}
    </div>
  </section>;
}

function ReviewEditor({ item, onDone }: { item?: HistoryReviewItem; onDone: () => void }) {
  const [kind, setKind] = useState<"note" | "order">("note");
  const [source, setSource] = useState("");
  const [detail, setDetail] = useState("");
  const [orderNo, setOrderNo] = useState("");
  const [date, setDate] = useState("");
  const [observed, setObserved] = useState(false);
  const [customer, setCustomer] = useState(item?.customer_id && item?.customer_name ? { id: item.customer_id, name: item.customer_name } : null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ id: number; name: string }[]>([]);
  const [searchState, setSearchState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [searchRetry, setSearchRetry] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [idem] = useState(idemKeeper);
  const toast = useToast();
  useEffect(() => {
    if (!query.trim() || customer) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearchState("loading");
      try {
        const response = await fetch(`/api/crm/businesses?view=all&q=${encodeURIComponent(query)}`, { signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error();
        if (!controller.signal.aborted) {
          setResults(data.rows.slice(0, 8).map((row: { id: number; business_name: string }) => ({ id: row.id, name: row.business_name })));
          setSearchState("ready");
        }
      } catch { if (!controller.signal.aborted) setSearchState("error"); }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, customer, searchRetry]);

  async function save(keepUnknown = false) {
    setError(""); setBusy(true);
    const body = item ? {
      action: "resolve", id: item.id, customerId: customer?.id, orderNo, date, observed, keepUnknown,
      requestId: idem.headers()["Idempotency-Key"],
    } : { action: "queue", kind, source, detail };
    try {
      const response = await fetch("/api/crm/history-review", {
        method: "POST", headers: { "Content-Type": "application/json", ...idem.headers() }, body: JSON.stringify(body),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(friendlyError(data.error, "تصمیم ثبت نشد"));
      toast(item ? "بررسی ثبت شد" : "مدرک به صف بررسی اضافه شد", "success");
      onDone();
    } catch (e) { setError(e instanceof Error ? e.message : "ثبت انجام نشد"); }
    finally { setBusy(false); }
  }

  const ready = !item ? source.trim() && detail.trim()
    : item.kind === "date" ? date : customer && (item.kind === "order" ? orderNo.trim() : date);
  return <div className="card grid gap-3 p-3">
    {item ? <>
      {item.customer_id && <Link className="touch justify-self-start" href={`/crm/${item.customer_id}`}>{item.customer_name}</Link>}
      <p className="m-0 break-words whitespace-pre-wrap">{item.detail}</p>
      <p className="m-0 text-sm text-text-muted">منبع: {item.source}
        {item.observed_at && ` · تاریخ مشاهده: ${faJalaliDate(item.observed_at)}`}</p>
      {item.kind !== "date" && <>
        {customer ? <div className="flex flex-wrap items-center gap-2">
          <strong>{customer.name}</strong>
          <Button className="touch" variant="tertiary" isDisabled={busy} onPress={() => { setCustomer(null); setQuery(""); }}><Icon name="user" size="sm" /> انتخاب مشتری دیگر</Button>
        </div> : <>
          <FieldInput aria-label="جستجوی مشتری برای تطبیق" placeholder="نام یا تلفن مشتری" value={query}
            onChange={(event) => { setResults([]); setQuery(event.target.value); setSearchState("idle"); }} />
          {searchState === "loading" && <p role="status">در حال جستجو…</p>}
          {searchState === "error" && <Button className="touch" variant="secondary" onPress={() => setSearchRetry((attempt) => attempt + 1)}><Icon name="search" size="sm" /> جستجوی دوباره</Button>}
          {searchState === "ready" && results.length === 0 && <p>مشتری پیدا نشد.</p>}
          <div className="flex flex-wrap gap-2">{results.map((match) => <Button className="touch" variant="secondary"
            key={match.id} onPress={() => setCustomer(match)}><Icon name="user" size="sm" /> {match.name}</Button>)}</div>
        </>}
      </>}
      {item.kind === "order" ? <FieldInput aria-label="شمارهٔ سفارش موجود" placeholder="شمارهٔ سفارش موجود در پرونده" value={orderNo}
        onChange={(event) => setOrderNo(event.target.value)} />
        : <PersianDateField ariaLabel={observed ? "تاریخ مشاهده" : "تاریخ رویداد"} value={date}
          onChange={setDate} />}
      {item.kind === "note" && <Button className="touch justify-self-start" variant="secondary" aria-pressed={observed}
        onPress={() => setObserved(!observed)}><Icon name="calendar" size="sm" /> فقط تاریخ مشاهده را می‌دانم</Button>}
    </> : <>
      <div role="group" aria-label="نوع مدرک" className="flex flex-wrap gap-2">
        <Button className="touch" variant={kind === "note" ? "primary" : "secondary"} aria-pressed={kind === "note"} onPress={() => setKind("note")}><Icon name="clipboard" size="sm" /> یادداشت</Button>
        <Button className="touch" variant={kind === "order" ? "primary" : "secondary"} aria-pressed={kind === "order"} onPress={() => setKind("order")}><Icon name="receipt" size="sm" /> سفارش</Button>
      </div>
      <FieldInput aria-label="منبع مدرک" placeholder="مثلاً فایل اکسل یا پیام تلگرام" value={source} onChange={(event) => setSource(event.target.value)} maxLength={500} />
      <textarea className="w-full rounded border border-border bg-transparent p-2" rows={4} aria-label="متن مدرک"
        placeholder="متن یا مشخصات مدرک" value={detail} onChange={(event) => setDetail(event.target.value)} maxLength={2000} />
    </>}
    {error && <p role="alert" className="text-crit">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button className="touch" variant="primary" isDisabled={busy || !ready} onPress={() => void save()}><Icon name="check" size="sm" /> {item ? "ثبت نتیجهٔ بررسی" : "افزودن به صف"}</Button>
      {item?.kind === "date" && <Button className="touch" variant="secondary" isDisabled={busy}
        onPress={() => void save(true)}><Icon name="clock" size="sm" /> تاریخ نامشخص بماند</Button>}
    </div>
  </div>;
}
