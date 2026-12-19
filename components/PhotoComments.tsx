"use client";

import { useCallback, useRef, useState } from "react";
import Image from "next/image";
import BottomSheet from "@/components/mobile/BottomSheet";
import { FieldArea } from "@/components/FieldInput";
import { Icon } from "@/components/meridian/Icon";
import { MAX_CHAT_CHARS } from "@/lib/chat";
import { faJalaliDateTime } from "@/lib/jalali";
import { useBusinessFormDraft } from "@/lib/useFormDraft";
import { useRunAfterMount } from "@/lib/useRunAfterMount";

interface Comment { id: number; author: string; body: string; created_at: string }

/** A photo keeps its comments when it is restored from the trash. */
export default function PhotoComments({ photo, onClose }: { photo: { id: number; caption: string | null }; onClose: () => void }) {
  const [comments, setComments] = useState<Comment[]>([]);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "failed">("loading");
  const draft = useBusinessFormDraft("photo-comment.v1", String(photo.id), () => ({ body: "" }));
  const [body, setBody] = draft.field("body");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sending = useRef(false);
  const url = `/api/photos/${photo.id}/comments`;
  const load = useCallback(async () => {
    const response = await fetch(url, { cache: "no-store" }).catch(() => null);
    const data = await response?.json().catch(() => null) as { ok?: boolean; comments?: Comment[] } | null;
    if (!response?.ok || !data?.ok || !Array.isArray(data.comments)) { setLoadState("failed"); return; }
    setComments(data.comments); setLoadState("ready");
  }, [url]);
  useRunAfterMount(load);

  async function send() {
    const text = body.trim();
    if (!text || sending.current) return;
    sending.current = true; setBusy(true); setError("");
    const revision = draft.revision();
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: text, clientKey: revision ?? crypto.randomUUID() }) }).catch(() => null);
    sending.current = false; setBusy(false);
    if (!response?.ok) { setError("دیدگاه ثبت نشد؛ اتصال را بررسی و دوباره تلاش کنید."); return; }
    draft.clearSubmitted(revision); await load();
  }

  return <BottomSheet open title="دیدگاه‌های عکس" closeLabel="بستن دیدگاه‌های عکس" dirty={!!body.trim() && draft.status === "unavailable"} onClose={() => { if (!busy) onClose(); }}>
    <div className="grid gap-3" dir="rtl">
      <Image unoptimized width={320} height={200} className="max-h-48 w-full rounded-lg object-contain" src={`/api/photos/${photo.id}/file?size=thumb`} alt={photo.caption || "عکس بازدید"} />
      {photo.caption && <p className="m-0">{photo.caption}</p>}
      {loadState === "loading" && <p role="status">در حال بارگذاری دیدگاه‌ها…</p>}
      {loadState === "failed" && <div role="alert">دیدگاه‌ها بارگذاری نشدند. <button type="button" className="btn ghost touch" onClick={() => { setLoadState("loading"); void load(); }}><Icon name="refresh" size="sm" />تلاش دوباره</button></div>}
      {loadState === "ready" && comments.length === 0 && <p>هنوز دیدگاهی ثبت نشده است.</p>}
      <div role="log" aria-label="دیدگاه‌های عکس" className="grid max-h-52 gap-2 overflow-y-auto">
        {comments.map((comment) => <article key={comment.id} className="rounded-lg border border-border p-3">
          <div className="text-xs text-[var(--muted)]">{comment.author} · <bdi dir="ltr">{faJalaliDateTime(comment.created_at)}</bdi></div>
          <p className="m-0 whitespace-pre-wrap break-words">{comment.body}</p>
        </article>)}
      </div>
      {error && <p role="alert">{error}</p>}
      <form onSubmit={(event) => { event.preventDefault(); void send(); }} className="grid gap-2">
        <label className="grid gap-1">دیدگاه شما<FieldArea value={body} onChange={(event) => setBody(event.target.value)} maxLength={MAX_CHAT_CHARS} rows={3} disabled={busy} /></label>
        <button type="submit" className="btn solid touch" disabled={busy || !body.trim()}><Icon name="send" size="sm" />{busy ? "در حال ثبت دیدگاه…" : "ثبت دیدگاه"}</button>
      </form>
    </div>
  </BottomSheet>;
}
