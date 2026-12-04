"use client";

import { useState } from "react";
import { Button, Radio, RadioGroup } from "@heroui/react";
import JalaliDatePicker from "@/components/JalaliDatePicker";
import BottomSheet from "@/components/mobile/BottomSheet";
import { Icon } from "@/components/meridian/Icon";
import { friendlyError } from "@/lib/userMessage";
import type { ScheduleVisit } from "./ScheduleBoard";

const STATUS = [
  { id: "planned", label: "برنامه‌ریزی‌شده", color: "var(--info)" },
  { id: "done", label: "انجام شد", color: "var(--success)" },
  { id: "skipped", label: "رد شد", color: "var(--danger)" },
];

export default function ScheduleVisitEditor({ visit, onClose, onSaved }: {
  visit: ScheduleVisit;
  onClose: () => void;
  onSaved: (date: string) => void;
}) {
  const [date, setDate] = useState(visit.planned_date);
  const [status, setStatus] = useState(visit.status);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const changed = date !== visit.planned_date || status !== visit.status;

  async function save() {
    if (!changed || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/visit-plans/${visit.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(date !== visit.planned_date ? { planned_date: date } : {}),
          ...(status !== visit.status ? { status } : {}),
        }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.ok) {
        setError(friendlyError(result?.error, "تغییر بازدید ذخیره نشد؛ دوباره تلاش کنید."));
        return;
      }
      onSaved(date);
    } catch {
      setError("تغییر بازدید ذخیره نشد؛ اتصال را بررسی کنید.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <BottomSheet open title="ویرایش بازدید" subtitle={visit.who} dirty={changed}
      closeLabel="بستن ویرایش بازدید" onClose={() => { if (!busy) onClose(); }}>
      <fieldset className="m-0 grid gap-3 border-0 p-0" disabled={busy} aria-busy={busy}>
        <JalaliDatePicker id="schedule-visit-date" label="روز بازدید" value={date} onChange={setDate} />
        <RadioGroup aria-label="وضعیت بازدید" value={status} onChange={setStatus}>
          {STATUS.map((option) => (
            <Radio key={option.id} value={option.id} className="rounded-lg border border-border p-2">
              <Radio.Content className="touch flex items-center gap-2">
                <Radio.Control><Radio.Indicator /></Radio.Control>
                <span aria-hidden="true" className="size-2 rounded-full" style={{ backgroundColor: option.color }} />
                <span>{option.label}</span>
              </Radio.Content>
            </Radio>
          ))}
        </RadioGroup>
        {error && <p role="alert" className="m-0 text-sm text-crit">{error}</p>}
        <Button variant="primary" className="touch" isDisabled={!changed || busy} onPress={() => void save()}>
          <Icon name="save" size="sm" /> {busy ? "در حال ذخیرهٔ بازدید…" : "ذخیرهٔ بازدید"}
        </Button>
      </fieldset>
    </BottomSheet>
  );
}
