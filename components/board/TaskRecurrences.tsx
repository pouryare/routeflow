"use client";

import { useBusinessFormDraft } from "@/lib/useFormDraft";

import { useState } from "react";
import { Radio, RadioGroup } from "@heroui/react";
import BottomSheet from "@/components/mobile/BottomSheet";
import SmartPicker from "@/components/mobile/SmartPicker";
import { FieldInput } from "@/components/FieldInput";
import { Icon } from "@/components/meridian/Icon";
import { faNum } from "@/lib/format";
import { toNumber } from "@/lib/money";
import { friendlyError } from "@/lib/userMessage";
import type { TaskRecurrenceRow } from "@/lib/repo/taskRecurrences";

type Template = Pick<TaskRecurrenceRow, "id" | "title" | "rrule" | "active">;
type Frequency = "daily" | "weekly" | "monthly";
const frequencies: { value: Frequency; label: string }[] = [
  { value: "daily", label: "روزانه" }, { value: "weekly", label: "هفتگی" }, { value: "monthly", label: "ماهانه" },
];
const weekdays = [
  { id: "sat", label: "شنبه" }, { id: "sun", label: "یکشنبه" }, { id: "mon", label: "دوشنبه" },
  { id: "tue", label: "سه‌شنبه" }, { id: "wed", label: "چهارشنبه" }, { id: "thu", label: "پنجشنبه" }, { id: "fri", label: "جمعه" },
];

function describeRule(rule: string) {
  const [frequency, day] = rule.split(":");
  if (frequency === "daily") return "هر روز";
  if (frequency === "weekly") return `هر ${weekdays.find((item) => item.id === day)?.label ?? "هفته"}`;
  if (frequency === "monthly") return `روز ${faNum(Number(day))} هر ماه`;
  return "زمان‌بندی نامشخص";
}

export default function TaskRecurrences({ initial, selfId }: { initial: Template[]; selfId: number }) {
  const [rows, setRows] = useState(initial);
  const [editing, setEditing] = useState<Template | "new" | null>(null);
  const [scheduled, value] = (editing && editing !== "new" ? editing.rrule : "daily").split(":");
  const draft = useBusinessFormDraft("task-recurrence.v1", editing === null ? "" : editing === "new" ? "new" : String(editing.id), () => ({
    title: editing && editing !== "new" ? editing.title : "", frequency: frequencies.find(option => option.value === scheduled)?.value ?? "daily", weekday: scheduled === "weekly" ? value : "sat", day: scheduled === "monthly" ? value : "1", active: !editing || editing === "new" || Boolean(editing.active),
  }));
  const [title, setTitle] = draft.field("title");
  const [frequency, setFrequency] = draft.field("frequency");
  const [weekday, setWeekday] = draft.field("weekday");
  const [day, setDay] = draft.field("day");
  const [active, setActive] = draft.field("active");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const monthDay = toNumber(day);
  const validDay = monthDay !== null && Number.isInteger(monthDay) && monthDay >= 1 && monthDay <= 28;
  const rule = frequency === "daily" ? "daily" : frequency === "weekly" ? `weekly:${weekday}` : `monthly:${monthDay}`;

  function start(row: Template | "new") {
    setError("");
    setMessage("");
    setEditing(row);
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (editing === null || saving || !title.trim() || (frequency === "monthly" && !validDay)) return;
    const adding = editing === "new";
    const revision = draft.revision();
    setError("");
    setSaving(true);
    try {
      const payload = { title: title.trim(), rrule: rule, ...(adding ? { kind: "reminder", assignee_user_id: selfId } : { active }) };
      const response = await fetch(adding ? "/api/task-recurrences" : `/api/task-recurrences/${editing.id}`, {
        method: adding ? "POST" : "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.recurrence) throw new Error(friendlyError(data.error, "زمان‌بندی ذخیره نشد."));
      const row = data.recurrence as Template;
      setRows((current) => adding ? [...current, row] : current.map((item) => item.id === row.id ? row : item));
      draft.clearSubmitted(revision);
      setEditing(null);
      setMessage("زمان‌بندی ذخیره شد.");
    } catch (reason) {
      setError(friendlyError(reason instanceof Error ? reason.message : null, "زمان‌بندی ذخیره نشد؛ دوباره تلاش کنید."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="card my-3 grid gap-2 p-3" aria-labelledby="task-recurrences-title">
      <h2 id="task-recurrences-title" className="sechead__title">یادآوری‌های تکرارشونده</h2>
      <button type="button" className="btn ghost touch justify-self-start" aria-haspopup="dialog" onClick={() => start("new")}>
        <Icon name="plus" size="sm" /> زمان‌بندی یادآوری برای من
      </button>
      {message && <p role="status">{message}</p>}
      {rows.length > 0 && <ul className="m-0 list-none p-0">
        {rows.map((row) => <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border py-1">
          <span><strong>{row.title}</strong><small className="block text-text-muted">{describeRule(row.rrule)} · {row.active ? "فعال" : "متوقف"}</small></span>
          <button type="button" className="btn ghost touch" aria-label={`ویرایش زمان‌بندی ${row.title}`} onClick={() => start(row)}>
            <Icon name="edit" size="sm" /> ویرایش تکرار
          </button>
        </li>)}
      </ul>}
      <BottomSheet open={editing !== null} title="زمان‌بندی کار" closeLabel="بستن زمان‌بندی" onClose={() => { if (!saving) setEditing(null); }}>
        <form className="grid gap-3 p-3" onSubmit={save}>
          <label className="grid gap-1">عنوان<FieldInput value={title} maxLength={200} required disabled={saving} onChange={(event) => setTitle(event.target.value)} /></label>
          <RadioGroup aria-label="تکرار" orientation="horizontal" value={frequency} className="flex flex-wrap gap-2" onChange={(value) => {
            const option = frequencies.find((item) => item.value === value);
            if (option) setFrequency(option.value);
          }}>
            {frequencies.map((option) => <Radio key={option.value} value={option.value}><Radio.Content className="touch flex items-center gap-2 rounded-lg border border-border px-2">
              <Radio.Control><Radio.Indicator /></Radio.Control>{option.label}
            </Radio.Content></Radio>)}
          </RadioGroup>
          {frequency === "weekly" && <SmartPicker scope="recurring-weekday" label="روز هفته" items={weekdays} value={weekday} onChange={setWeekday} />}
          {frequency === "monthly" && <label className="grid gap-1">روز ماه شمسی (۱ تا ۲۸)
            <FieldInput inputMode="numeric" value={day} onChange={(event) => setDay(event.target.value)} aria-invalid={!validDay} />
          </label>}
          {editing !== "new" && <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} /> زمان‌بندی فعال</label>}
          {error && <p role="alert" className="text-crit">{error}</p>}
          <button type="submit" className="btn solid touch" disabled={saving || !title.trim() || (frequency === "monthly" && !validDay)}>
            <Icon name="save" size="sm" /> {saving ? "در حال ذخیره…" : "ذخیرهٔ زمان‌بندی"}
          </button>
        </form>
      </BottomSheet>
    </section>
  );
}
