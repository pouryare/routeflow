"use client";

import { useRef, useState } from "react";
import { Button, Card } from "@heroui/react";
import ActivityTimeline from "@/components/ActivityTimeline";
import ToggleSwitch from "@/components/ToggleSwitch";
import { useRouter } from "next/navigation";
import BottomSheet from "@/components/mobile/BottomSheet";
import KeypadField from "@/components/mobile/KeypadField";
import { GoButton } from "@/components/tapflow/Answer";
import { Icon } from "@/components/meridian/Icon";
import { friendlyError } from "@/lib/userMessage";
import { faNum } from "@/lib/format";
import { toNumber } from "@/lib/money";
import type { RuleFiring, RuleOverview } from "@/lib/repo/rules";

const ACTION = { task: "کار", alert: "هشدار", notify: "اعلان" } as const;
const TRIGGER = { event: "با رویداد", sweep: "بررسی دوره‌ای" } as const;

/** F130 «قانون‌ها»: switch a rule off or on, change its waiting time and its daily cap, and read its firing log.
 *  A rule that is off makes nothing new; one that reached its daily cap makes nothing more until tomorrow. */
export default function RulesList({ rules }: { rules: RuleOverview[] }) {
  const router = useRouter();
  const [edit, setEdit] = useState<RuleOverview | null>(null);
  const [minutes, setMinutes] = useState("");
  const [budget, setBudget] = useState("");
  const [log, setLog] = useState<{ rule: RuleOverview; rows: RuleFiring[] | null; failed?: boolean } | null>(null);
  const logRequest = useRef(0);
  const saving = useRef(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function patch(code: string, body: { active?: boolean; cooldown_min?: number; daily_budget?: number | null; include_imported?: boolean }): Promise<boolean> {
    if (saving.current) return false;
    saving.current = true;
    setBusy(code);
    setError(null);
    const res = await fetch("/api/rules", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, ...body }) }).catch(() => null);
    const j = (await res?.json().catch(() => ({}))) as { error?: string } | undefined;
    saving.current = false;
    setBusy(null);
    if (res?.ok) {
      router.refresh();
      return true;
    }
    setError(friendlyError(j?.error, "ذخیره نشد؛ دوباره تلاش کنید"));
    return false;
  }

  async function openLog(rule: RuleOverview) {
    const request = ++logRequest.current;
    setLog({ rule, rows: null });
    try {
      const response = await fetch(`/api/rules/firings?code=${encodeURIComponent(rule.code)}`);
      const data = await response.json() as { firings?: RuleFiring[] };
      if (!response.ok || !data.firings) throw new Error("Rule history unavailable");
      if (request === logRequest.current) setLog({ rule, rows: data.firings });
    } catch {
      if (request === logRequest.current) setLog({ rule, rows: null, failed: true });
    }
  }

  const m = toNumber(minutes);
  const b = toNumber(budget);
  const budgetOk = budget.trim() === "" || (b !== null && Number.isInteger(b) && b >= 1 && b <= 100000);
  return (
    <div dir="rtl" data-tour="rules">
      <ul className="m-0 flex list-none flex-col gap-[var(--space-3)] p-0">
        {rules.map((r) => (
          <li key={r.code}>
          <Card className="flex flex-col gap-[var(--space-2)]" aria-busy={busy === r.code}>
            <div className="flex items-center justify-between gap-[var(--space-3)]">
              <span className="font-medium">{r.name}</span>
              <div className="flex items-center gap-2">
                <span className="text-sm text-text-muted">{r.active ? "روشن" : "خاموش"}</span>
                <ToggleSwitch on={r.active} disabled={busy !== null} label={`فعال بودن قانون ${r.name}`}
                  onChange={() => void patch(r.code, { active: !r.active })} />
              </div>
            </div>
            <p className="m-0 text-[length:var(--text-xs)] text-[var(--muted)]">
              {ACTION[r.action]} · {TRIGGER[r.trigger]} · {faNum(r.fired14)} اجرا در ۱۴ روز
            </p>
            <button type="button" onClick={() => { setEdit(r); setMinutes(String(r.cooldownMin)); setBudget(r.dailyBudget ? String(r.dailyBudget) : ""); setError(null); }} className="inline-flex min-h-[44px] items-center gap-[var(--space-2)] self-start rounded-[var(--radius-md)] border border-[var(--border)] px-[var(--space-3)] text-[length:var(--text-sm)]">
              <Icon name="clock" size="md" />
              تنظیم: انتظار {faNum(r.cooldownMin)} دقیقه · {r.dailyBudget ? `سقف ${faNum(r.dailyBudget)} در روز` : "بدون سقف روزانه"}
            </button>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm">موارد واردشده از اکسل</span>
              <ToggleSwitch on={r.includeImported} disabled={busy !== null} label={`موارد اکسل برای ${r.name}`}
                onChange={() => void patch(r.code, { include_imported: !r.includeImported })} />
            </div>
            <button type="button" onClick={() => void openLog(r)} className="inline-flex min-h-[44px] items-center gap-[var(--space-2)] self-start rounded-[var(--radius-md)] border border-[var(--border)] px-[var(--space-3)] text-[length:var(--text-sm)]">
              <Icon name="list" size="md" />
              سابقهٔ اجرا
            </button>
          </Card>
          </li>
        ))}
      </ul>
      {error && !edit ? <p role="alert" className="m-0 mt-[var(--space-2)] text-sm text-crit">{error}</p> : null}
      {edit ? (
        <BottomSheet open title="تنظیم قانون" subtitle={edit.name} onClose={() => setEdit(null)} closeLabel="بستن تنظیم قانون">
          <div className="flex flex-col gap-[var(--space-3)]" dir="rtl">
            <KeypadField label="دقیقه" value={minutes} onChange={setMinutes} unit="دقیقه" />
            <p className="m-0 text-[length:var(--text-xs)] text-[var(--muted)]">بعد از ساخته‌شدن برای یک مورد، تا این مدت دوباره برای همان مورد نمی‌سازد.</p>
            <KeypadField label="سقف در روز (خالی = بدون سقف)" value={budget} onChange={setBudget} unit="بار" />
            <p className="m-0 text-[length:var(--text-xs)] text-[var(--muted)]">اگر امروز به این تعداد ساخته شد، تا فردا چیز تازه‌ای نمی‌سازد؛ برای جلوگیری از سیل کار و هشدار.</p>
            {error ? <p role="alert" className="m-0 text-sm text-crit">{error}</p> : null}
            <GoButton icon="save" isDisabled={busy !== null || m === null || !Number.isInteger(m) || m < 1 || m > 43200 || !budgetOk} onPress={() => void patch(edit.code, { cooldown_min: m as number, daily_budget: budget.trim() === "" ? null : (b as number) }).then((ok) => { if (ok) setEdit(null); })}>ذخیرهٔ تنظیم</GoButton>
          </div>
        </BottomSheet>
      ) : null}
      {log ? (
        <BottomSheet open title="سابقهٔ اجرا" subtitle={log.rule.name} onClose={() => { logRequest.current += 1; setLog(null); }} closeLabel="بستن سابقهٔ اجرا">
          <div className="flex flex-col gap-[var(--space-2)]" dir="rtl">
            {log.failed ? (
              <>
                <p role="alert" className="m-0 text-sm text-crit">سابقهٔ اجرا بارگذاری نشد.</p>
                <Button variant="secondary" className="touch self-start" onPress={() => void openLog(log.rule)}>
                  <Icon name="refresh" size="sm" /> بارگذاری دوبارهٔ سابقه
                </Button>
              </>
            ) : log.rows === null ? (
              <p role="status" className="m-0 text-sm text-text-muted">در حال بارگذاری…</p>
            ) : (
              <ActivityTimeline label="سابقهٔ اجرا" empty="این قانون هنوز اجرا نشده است."
                entries={log.rows.map((row, index) => ({ id: `${row.firedAt}-${index}`, title: row.title, at: row.firedAt }))} />
            )}
          </div>
        </BottomSheet>
      ) : null}
    </div>
  );
}
