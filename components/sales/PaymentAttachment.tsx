"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { ProgressBar } from "@heroui/react";
import { Icon } from "@/components/meridian/Icon";
import { faNum } from "@/lib/format";
import { friendlyError } from "@/lib/userMessage";
import { MAX_FILE_BYTES } from "@/lib/uploads/protocol";
import { sendUpload } from "@/lib/uploads/send";

export default function PaymentAttachment({ id, hasReceipt, editable }: { id: number; hasReceipt: boolean; editable: boolean }) {
  const [saved, setSaved] = useState(hasReceipt);
  const [revision, setRevision] = useState(0);
  const [draft, setDraft] = useState<{ file: File; image: string } | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const upload = useRef<AbortController | null>(null);
  const endpoint = `/api/payments/${id}/receipt`;
  const receipt = revision ? `${endpoint}?revision=${revision}` : endpoint;

  useEffect(() => {
    if (draft) return () => URL.revokeObjectURL(draft.image);
  }, [draft]);
  useEffect(() => () => upload.current?.abort(), []);

  function choose(file: File | undefined) {
    if (!file) return;
    setError("");
    setNotice("");
    if (!file.type.startsWith("image/") || file.size === 0 || file.size > MAX_FILE_BYTES) {
      setError("یک تصویر معتبر تا ۲۰ مگابایت انتخاب کنید.");
      return;
    }
    setDraft({ file, image: URL.createObjectURL(file) });
  }

  async function save() {
    if (!draft || upload.current) return;
    const controller = new AbortController();
    upload.current = controller;
    setBusy(true);
    setProgress(null);
    setNotice("");
    setError("");
    try {
      const body = new FormData();
      body.append("file", draft.file);
      const response = await sendUpload(endpoint, body, { signal: controller.signal, onPercent: setProgress });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(friendlyError(data?.error, "تصویر رسید ذخیره نشد."));
      }
      setSaved(true);
      setRevision(Date.now());
      setDraft(null);
      setNotice("تصویر رسید ذخیره شد.");
    } catch (reason) {
      if (!controller.signal.aborted) setError(friendlyError(reason instanceof Error ? reason.message : null, "تصویر رسید ذخیره نشد؛ دوباره تلاش کنید."));
    } finally {
      if (upload.current === controller) {
        upload.current = null;
        setBusy(false);
        setProgress(null);
      }
    }
  }

  return (
    <section className="card grid gap-2 p-3" aria-label="تصویر رسید">
      <h3 className="sechead__title">تصویر رسید</h3>
      {draft ? (
        <Image unoptimized width={320} height={240} className="max-h-60 w-full rounded object-contain" src={draft.image} alt="پیش‌نمایش تصویر رسید" />
      ) : saved ? (
        <a className="btn ghost touch justify-self-start" download={`receipt-${id}.webp`} href={receipt}>
          <Icon name="download" size="sm" /> دانلود تصویر رسید
        </a>
      ) : <p className="text-sm text-text-muted">تصویری ثبت نشده است.</p>}
      {editable && (
        <div className="flex flex-wrap gap-2">
          <input type="file" accept="image/*" hidden ref={input} onChange={(event) => {
            choose(event.currentTarget.files?.[0]);
            event.currentTarget.value = "";
          }} />
          <button type="button" className="btn ghost touch" disabled={busy} onClick={() => input.current?.click()}>
            <Icon name="upload" size="sm" /> {saved || draft ? "انتخاب تصویر دیگر" : "انتخاب تصویر رسید"}
          </button>
          {draft && <button type="button" className="btn solid touch" disabled={busy} onClick={() => void save()}>
            <Icon name="refresh" size="sm" /> {error ? "تلاش دوباره برای ذخیره" : "ذخیرهٔ تصویر"}
          </button>}
          {draft && <button type="button" className="btn ghost touch" onClick={() => {
            if (upload.current) upload.current.abort();
            else setDraft(null);
            setError("");
          }}><Icon name="x" size="sm" /> {busy ? "لغو بارگذاری" : "لغو انتخاب تصویر"}</button>}
        </div>
      )}
      {busy && (progress === null ? <p role="status">در حال بارگذاری تصویر…</p> :
        <ProgressBar aria-label="بارگذاری تصویر رسید" value={progress} aria-valuetext={`${faNum(progress)} درصد`}>
          <ProgressBar.Track><ProgressBar.Fill /></ProgressBar.Track>
        </ProgressBar>)}
      {error && <p role="alert" className="text-crit">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
