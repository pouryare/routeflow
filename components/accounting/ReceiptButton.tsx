"use client";

import { Button, ProgressBar } from "@heroui/react";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import BottomSheet from "@/components/mobile/BottomSheet";
import { Icon } from "@/components/meridian/Icon";
import { shrinkPhoto } from "@/lib/shrinkPhoto";
import { sendUpload } from "@/lib/uploads/send";
import { friendlyError } from "@/lib/userMessage";

/** Preview an expense receipt before giving it to the existing journal upload endpoint. */
export default function ReceiptButton({ journalId, has }: { journalId: number; has: boolean }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const sending = useRef(false);
  const [draft, setDraft] = useState<{ file: File; url: string } | null>(null);
  const [state, setState] = useState<"idle" | "sending" | "failed" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const [percent, setPercent] = useState<number | undefined>(undefined);
  const url = draft?.url;
  const path = `/api/accounting/expenses/${journalId}/receipt`;

  useEffect(() => {
    if (url) return () => URL.revokeObjectURL(url);
  }, [url]);

  function close() {
    if (sending.current) return;
    setDraft(null);
    setError(null);
    if (state !== "done") setState("idle");
  }

  async function upload() {
    if (!draft || sending.current) return;
    sending.current = true;
    setState("sending");
    setError(null);
    setPercent(undefined);
    const fallback = "رسید ارسال نشد؛ دوباره تلاش کنید.";
    try {
      const form = new FormData();
      form.append("file", await shrinkPhoto(draft.file));
      const response = await sendUpload(path, form, { onPercent: setPercent });
      if (!response.ok) {
        const data = await response.json().catch(() => null) as { error?: string } | null;
        setError(friendlyError(data?.error, fallback));
        setState("failed");
        return;
      }
      setState("done");
      setDraft(null);
      router.refresh();
    } catch {
      setError(fallback);
      setState("failed");
    } finally {
      sending.current = false;
    }
  }

  if (has || state === "done") {
    return (
      <a href={path} target="_blank" rel="noopener noreferrer"
        className="touch mr-2 inline-flex items-center gap-1 text-xs text-accent">
        <Icon name="image" size="sm" /> رسید
        {state === "done" && <span className="sr-only" role="status">رسید بارگذاری شد</span>}
      </a>
    );
  }

  return (
    <>
      <Button variant="ghost" className="touch text-sm" onPress={() => input.current?.click()}>
        <Icon name="camera" size="sm" /> افزودن رسید
      </Button>
      <input ref={input} type="file" accept="image/*" capture="environment" hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file || sending.current) return;
          setState("idle");
          setError(null);
          setDraft({ file, url: URL.createObjectURL(file) });
        }} />
      <BottomSheet open={draft !== null} title="پیش‌نمایش رسید هزینه" closeLabel="بستن پیش‌نمایش رسید" onClose={close}>
        {draft && (
          <div className="grid gap-3">
            <Image src={draft.url} alt="عکس رسید انتخاب‌شده" width={640} height={480} unoptimized
              className="max-h-64 w-full rounded-lg bg-surface-2 object-contain" />
            <p className="m-0 break-all text-sm text-text-muted">{draft.file.name}</p>
            {state === "sending" && (
              <ProgressBar aria-label="پیشرفت ارسال رسید" value={percent ?? 0} isIndeterminate={percent === undefined}>
                <ProgressBar.Track><ProgressBar.Fill /></ProgressBar.Track>
              </ProgressBar>
            )}
            {error && <p className="m-0 text-sm text-crit" role="alert">{error}</p>}
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" className="touch" isDisabled={state === "sending"} onPress={() => void upload()}>
                <Icon name="upload" size="sm" /> {state === "failed" ? "ارسال دوبارهٔ رسید" : "ارسال رسید"}
              </Button>
              <Button variant="secondary" className="touch" isDisabled={state === "sending"} onPress={() => input.current?.click()}>
                <Icon name="camera" size="sm" /> انتخاب عکس دیگر
              </Button>
            </div>
          </div>
        )}
      </BottomSheet>
    </>
  );
}
