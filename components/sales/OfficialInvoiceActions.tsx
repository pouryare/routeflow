"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@heroui/react";
import { Icon } from "@/components/meridian/Icon";
import { officialInvoicePdf } from "@/lib/officialInvoicePdf";
import type { InvoiceView } from "@/lib/repo/invoice";

export default function OfficialInvoiceActions({ invoice }: { invoice: InvoiceView }) {
  const [preview, setPreview] = useState<{ file: File; url: string } | null>(null);
  const mounted = useRef(false);
  const previewUrl = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const { file, url } = preview ?? {};

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    };
  }, []);

  async function prepare() {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const pdf = await officialInvoicePdf(invoice);
      if (!mounted.current) return;
      const file = new File([pdf as BlobPart], `invoice-${invoice.invoice_year}-${invoice.invoice_no}.pdf`, { type: "application/pdf" });
      const url = URL.createObjectURL(file);
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
      previewUrl.current = url;
      setPreview({ file, url });
      setNotice("فایل فاکتور آماده است.");
    } catch {
      setError("فایل فاکتور آماده نشد؛ دوباره تلاش کنید.");
    } finally {
      setBusy(false);
    }
  }

  async function share() {
    if (!file || !url) return;
    setError("");
    setNotice("");
    try {
      if (!navigator.canShare?.({ files: [file] })) {
        const link = document.createElement("a");
        link.href = url;
        link.download = file.name;
        link.click();
        setNotice("فایل فاکتور برای دانلود آماده شد.");
        return;
      }
      await navigator.share({ files: [file], title: "فاکتور رسمی" });
      setNotice("فاکتور به برنامهٔ اشتراک‌گذاری تحویل داده شد.");
    } catch (reason) {
      if (!(reason instanceof DOMException && reason.name === "AbortError")) {
        setError("اشتراک‌گذاری انجام نشد. می‌توانید فایل را دانلود کنید.");
      }
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {url ? (
        <>
          <a className="btn ghost touch inline-flex items-center gap-2" href={url} target="_blank" rel="noopener">
            <Icon name="eye" size="sm" /> پیش‌نمایش PDF
          </a>
          <a className="btn ghost touch inline-flex items-center gap-2" href={url} download={file?.name}>
            <Icon name="download" size="sm" /> دانلود PDF
          </a>
          <Button variant="primary" className="touch" onPress={() => void share()}>
            <Icon name="send" size="sm" /> اشتراک‌گذاری PDF
          </Button>
        </>
      ) : (
        <Button variant="primary" className="touch" isPending={busy} onPress={() => void prepare()}>
          <Icon name="receipt" size="sm" /> {busy ? "در حال ساخت PDF…" : "آماده کردن PDF مشتری"}
        </Button>
      )}
      <span className="basis-full text-sm text-text-muted empty:hidden" role="status">{notice}</span>
      {error && <p role="alert" className="basis-full text-sm text-crit">{error}</p>}
    </div>
  );
}
