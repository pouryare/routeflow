"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/meridian/Icon";
import { faNum, faToman } from "@/lib/format";

const HINT_KEY = "hex-gesture-hint-seen";

const barBtn =
  "inline-flex min-h-[44px] items-center gap-[var(--space-1)] rounded-[var(--radius-md)] border border-border bg-surface px-[var(--space-2)] text-[length:var(--text-sm)] text-text";

/** First-run gesture hint over the map: how to select without a mode switch.
 *  Shown until the person dismisses it; per-device only. */
export function HexGestureHint({ visible }: { visible: boolean }) {
  const [dismissed, setDismissed] = useState(false);
  const [seen, setSeen] = useState(true);
  useEffect(() => {
    // Deferred like useRunAfterMount: nothing is set during the effect itself.
    void Promise.resolve().then(() => {
      try {
        setSeen(window.localStorage.getItem(HINT_KEY) !== null);
      } catch {
        setSeen(false);
      }
    });
  }, []);
  if (!visible || dismissed || seen) return null;
  const dismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(HINT_KEY, "1");
    } catch {
      /* private mode: hint simply returns next visit */
    }
  };
  return (
    <div
      className="pointer-events-auto flex items-center gap-[var(--space-2)] rounded-[var(--radius-md)] border border-border bg-surface px-[var(--space-3)] py-[var(--space-2)] text-[length:var(--text-sm)] shadow-lg"
      role="status"
    >
      <span>برای انتخاب خانه‌ها روی نقشه لمس کنید؛ نگه دارید و بکشید تا رنگ شود. در رایانه: Ctrl + بکشید.</span>
      <button type="button" onClick={dismiss} aria-label="بستن راهنما" className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[var(--radius-md)] text-text-muted">
        <Icon name="x" size="sm" />
      </button>
    </div>
  );
}

/** Floating toolbar for the working hex selection: count + the actions that
 *  used to hide in the side panel. Sits in the map control shell, above the
 *  bottom bar; every button ≥44px with its verb-dictionary icon. */
export default function HexSelectionBar({
  count,
  customerCount,
  revenue90d,
  planning,
  filterOn,
  onSave,
  onFilter,
  onPlanToday,
  onGrow,
  onFit,
  onUndo,
  onClear,
}: {
  count: number;
  customerCount: number;
  revenue90d: number | null;
  planning: boolean;
  filterOn: boolean;
  onSave: () => void;
  onFilter: () => void;
  onPlanToday: () => void;
  onGrow: () => void;
  onFit: () => void;
  onUndo: () => void;
  onClear: () => void;
}) {
  return (
    <div
      data-tour="hex:toolbar"
      className="pointer-events-auto flex max-w-full flex-wrap items-center gap-[var(--space-2)] rounded-[var(--radius-md)] border border-border bg-surface px-[var(--space-2)] py-[var(--space-2)] shadow-lg"
      role="toolbar"
      aria-label="ابزارهای انتخاب خانه‌ها"
    >
      <span className="text-[length:var(--text-sm)] font-medium" role="status">
        {faNum(count)} خانه · {faNum(customerCount)} مشتری
        {revenue90d !== null ? ` · ${faToman(revenue90d)} فروش ۹۰ روز` : ""}
      </span>
      <button type="button" data-tour="hex:save" onClick={onSave} className={barBtn}>
        <Icon name="save" size="sm" />
        ذخیرهٔ محدوده
      </button>
      <button type="button" onClick={onFilter} aria-pressed={filterOn} className={filterOn ? `${barBtn} border-accent bg-accent font-medium text-accent-ink` : barBtn}>
        <Icon name="filter" size="sm" />
        فیلتر مشتری‌ها
      </button>
      <button type="button" onClick={onPlanToday} disabled={planning} className={`${barBtn} border-accent bg-accent font-medium text-accent-ink disabled:opacity-40`}>
        <Icon name="calendar-plus" size="sm" />
        {planning ? "در حال افزودن…" : "افزودن به برنامهٔ امروز"}
      </button>
      <button type="button" data-tour="hex:grow" onClick={onGrow} className={barBtn}>
        <Icon name="plus" size="sm" />
        یک ردیف بزرگ‌تر
      </button>
      <button type="button" onClick={onFit} aria-label="نمایش محدودهٔ انتخاب در نما" className={barBtn}>
        <Icon name="maximize" size="sm" />
        نما
      </button>
      <button type="button" onClick={onUndo} aria-label="واگرد آخرین انتخاب" className={barBtn}>
        <Icon name="undo" size="sm" />
        واگرد
      </button>
      <button type="button" onClick={onClear} className={`${barBtn} text-crit`}>
        <Icon name="x" size="sm" />
        پاک‌کردن
      </button>
    </div>
  );
}
