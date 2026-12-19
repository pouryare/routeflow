"use client";

import { Icon } from "@/components/meridian/Icon";

import { useDraftFile } from "@/lib/useDraftFile";
import { useState } from "react";
import { sendUpload } from "@/lib/uploads/send";
import { faNum } from "@/lib/format";
import { friendlyError } from "@/lib/userMessage";
import type { OpeningEntry } from "@/lib/launch/inputs";

type Preview = { fingerprint:string; revision:number; count:number; issues:string[]; rows:OpeningEntry[] };

export default function LaunchWorkbook({ setupId,onStaged }: { setupId:string; onStaged:() => Promise<void> }) {
  const localFile = useDraftFile("launch-workbook.v1",setupId);
  const file = localFile.selection?.file;
  const [preview,setPreview] = useState<Preview | null>(null);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const path = "/api/work/launch/workbook";

  async function upload(stage:boolean) {
    if (!file || !localFile.selection || busy || (stage && !preview)) return;
    const revision = localFile.selection.revision;
    setBusy(true);
    setMessage("");
    try {
      const form = new FormData();
      form.append("file",file);
      form.append("setupId",setupId);
      if (stage && preview) {
        form.append("action","stage");
        form.append("revision",String(preview.revision));
        form.append("fingerprint",preview.fingerprint);
      }
      const response = await sendUpload(path,form);
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.ok) { setMessage(friendlyError(result?.error,"فایل ثبت نشد")); return; }
      if (stage) { await localFile.clear(revision); setPreview(null); setMessage(`${faNum(result.count)} ردیف آماده بررسی شد`); await onStaged(); }
      else setPreview(result);
    } catch { setMessage("ارسال فایل انجام نشد"); }
    finally { setBusy(false); }
  }
  return <details>
    <summary className="min-h-11">ورود اکسل مانده و شمارش</summary>
    <div className="grid gap-2">
      <a className="btn ghost touch justify-self-start" href={`${path}?setupId=${setupId}`}><Icon name="download" /> دانلود قالب و شناسه‌ها</a>
      <label className="grid gap-1">فایل اکسل<input type="file" accept=".xlsx" disabled={busy} onChange={e => {
        const chosen = e.target.files?.[0];
        if (chosen) void localFile.choose(chosen);
        setPreview(null); e.target.value="";
      }} /></label>
      {file && <span>{file.name}</span>}
      {localFile.message && <p role="status">{localFile.message}</p>}
      <button type="button" className="btn ghost touch justify-self-start" disabled={busy || !file} onClick={() => void upload(false)}><Icon name="eye" /> پیش‌نمایش فایل</button>
      {preview && <>
        <p>{faNum(preview.count)} ردیف خوانده شد</p>
        {preview.issues.length > 0 && <ul className="max-h-60 overflow-auto">{preview.issues.map(issue => <li key={issue}>{issue}</li>)}</ul>}
        <ul className="grid max-h-60 gap-1 overflow-auto">{preview.rows.map(row => <li key={row.id}>
          {row.kind === "stock" ? `انبار ${faNum(row.facilityId)} · کالا ${faNum(row.productId)}` : `مشتری ${faNum(row.customerId)}`}
          {row.amount !== null && <> · {faNum(row.amount,{ maximumFractionDigits:6 })}</>}
        </li>)}</ul>
        <button type="button" className="btn primary touch justify-self-start" disabled={busy || !!preview.issues.length || !preview.count}
          onClick={() => void upload(true)}><Icon name="save" /> ذخیره در پیش‌نویس</button>
      </>}
      {message && <p role="status">{message}</p>}
    </div>
  </details>;
}
