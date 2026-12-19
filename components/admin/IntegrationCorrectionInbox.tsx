"use client";

import { useBusinessFormDraft } from "@/lib/useFormDraft";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Icon } from "@/components/meridian/Icon";
import SectionHead from "@/components/meridian/SectionHead";
import { faJalaliDate } from "@/lib/jalali";
import type { CorrectionReview } from "@/lib/repo/integrationCorrections";
import { postsBusinessDraft, type CorrectionKind } from "@/lib/mcp/corrections";

const labels: Record<CorrectionKind,string> = {
  receipt: "رسید", allocation: "تخصیص دریافت", return: "برگشت کالا", refund: "استرداد",
  stock: "موجودی", commission_rate: "نرخ پورسانت", staff_assignment: "سابقهٔ همکاری", review_question: "بررسی و پاسخ مالک",
};

const draftLabels = { new_contact: "مخاطب جدید", order_draft: "پیش‌نویس سفارش", purchase_draft: "پیش‌نویس خرید" };

export default function IntegrationCorrectionInbox({ items }: { items: CorrectionReview[] }) {
  const router = useRouter();
  const draft = useBusinessFormDraft("integration-correction.v1", "pending", () => ({ answers: {} as Record<string, string> }));
  const [answers,setAnswers] = draft.field("answers");
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");

  async function decide(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`/api/admin/integration-corrections/${id}`, {
        method: "POST", headers: { "Content-Type":"application/json" },
        body: JSON.stringify({ decision: fields.get("decision"), answer: fields.get("answer") }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      removeAnswer(id);
      const ids = result.review.result?.ids?.join("، ");
      setMessage(ids ? `ثبت شد · شناسه‌ها ${ids}` : "تصمیم ثبت شد");
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "تصمیم ثبت نشد");
    } finally {
      setBusy(false);
    }
  }

  function removeAnswer(id: string) {
    setAnswers(current => Object.fromEntries(Object.entries(current).filter(([key]) => key !== id)));
  }

  return <section className="card mb-3 grid gap-3 p-3">
    <SectionHead title="پیشنهادهای اصلاح و پرسش‌های MCP" />
    {!items.length && <p className="m-0">پیشنهادی در انتظار بررسی نیست.</p>}
    {items.map(item => {
      const subject = item.payload.kind === "review_question" ? item.payload.subject : null;
      const draft = postsBusinessDraft(item.payload);
      const label = subject && subject in draftLabels ? draftLabels[subject as keyof typeof draftLabels] : labels[item.payload.kind];
      return <details key={item.id} className="rounded border p-2">
      <summary className="min-h-11 cursor-pointer">{label} · {faJalaliDate(item.payload.date)}</summary>
      <p className="break-all">مدرک {item.payload.source}</p>
      <pre dir="ltr" className="overflow-auto whitespace-pre-wrap break-all">{JSON.stringify(item.payload,null,2)}</pre>
      {Object.keys(item.preview).length > 0 && <pre dir="ltr" className="overflow-auto whitespace-pre-wrap break-all">
        {JSON.stringify(item.preview,null,2)}
      </pre>}
      <form className="grid gap-2" onSubmit={event => void decide(event,item.id)}>
        {item.payload.kind === "review_question" && !draft && (
          item.payload.subject === "currency" && item.payload.sourceKey
            ? <fieldset className="flex flex-wrap gap-3">
                <legend>ارز منبع</legend>
                <label className="flex min-h-11 items-center gap-2"><input type="radio" name="answer" value="rial" checked={answers[item.id] === "rial"} onChange={() => setAnswers(current => ({ ...current, [item.id]: "rial" }))} required /> ریال</label>
                <label className="flex min-h-11 items-center gap-2"><input type="radio" name="answer" value="toman" checked={answers[item.id] === "toman"} onChange={() => setAnswers(current => ({ ...current, [item.id]: "toman" }))} required /> تومان</label>
              </fieldset>
            : <label className="grid gap-1">پاسخ مالک<input name="answer" maxLength={500} required value={answers[item.id] ?? ""} onChange={event => { const answer = event.target.value; setAnswers(current => ({ ...current, [item.id]: answer })); }} /></label>
        )}
        <div className="flex flex-wrap gap-2">
          <button name="decision" value="posted" type="submit" className="btn primary touch" disabled={busy}>
            <Icon name="check" /> {draft ? "تأیید و ثبت پیش‌نویس" : item.payload.kind === "review_question" ? "ثبت پاسخ مالک" : "تأیید و ثبت اصلاح"}
          </button>
          <button name="decision" value="dismissed" type="submit" formNoValidate className="btn touch" disabled={busy}>
            <Icon name="x" /> رد پیشنهاد
          </button>
        </div>
      </form>
    </details>;
    })}
    <p className="m-0" role="status">{message}</p>
  </section>;
}
