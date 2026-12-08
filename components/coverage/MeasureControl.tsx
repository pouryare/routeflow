"use client";

import { useMemo, useState } from "react";
import { Icon } from "@/components/meridian/Icon";
import { customersInRadius, type LatLng } from "@/lib/geo";
import { faNum } from "@/lib/format";

const RADII = [1, 2, 5];

/** Radius measure: pick a centre (tap «مرکز» then tap the map via the parent's
 *  next map tap — see CoverageMap wiring), then read how many scoped
 *  customers sit within ۱/۲/۵ km. Counts only; debt sums stay behind the
 *  map's existing manager gates elsewhere. */
export default function MeasureControl({
  center,
  customers,
  onPickCenter,
  onClear,
}: {
  center: LatLng | null;
  customers: ReadonlyArray<{ lat: number | null; lng: number | null }>;
  onPickCenter: () => void;
  onClear: () => void;
}) {
  const [radiusKm, setRadiusKm] = useState(2);
  const count = useMemo(() => (center ? customersInRadius(customers, center, radiusKm).length : 0), [center, customers, radiusKm]);

  return (
    <div
      data-tour="map:measure"
      className="pointer-events-auto flex max-w-full flex-wrap items-center gap-[var(--space-2)] rounded-[var(--radius-md)] border border-border bg-surface px-[var(--space-2)] py-[var(--space-2)] shadow-lg"
      role="toolbar"
      aria-label="اندازه‌گیری شعاعی"
    >
      <button
        type="button"
        onClick={onPickCenter}
        aria-pressed={center !== null}
        className={`inline-flex min-h-[44px] items-center gap-[var(--space-1)] rounded-[var(--radius-md)] border px-[var(--space-2)] text-[length:var(--text-sm)] ${center ? "border-accent bg-accent font-medium text-accent-ink" : "border-border text-text"}`}
      >
        <Icon name="target" size="sm" />
        مرکز شعاع
      </button>
      {RADII.map((r) => (
        <button
          key={r}
          type="button"
          aria-pressed={radiusKm === r}
          onClick={() => setRadiusKm(r)}
          className={`inline-flex min-h-[44px] items-center gap-[var(--space-1)] rounded-[var(--radius-md)] border px-[var(--space-2)] text-[length:var(--text-sm)] ${radiusKm === r ? "border-accent bg-accent font-medium text-accent-ink" : "border-border text-text"}`}
        >
          <Icon name="target" size="sm" />
          {faNum(r)} کیلومتر
        </button>
      ))}
      <span className="text-[length:var(--text-sm)]" role="status">
        {center ? `${faNum(count)} مشتری در این شعاع` : "مرکزی انتخاب نشده است"}
      </span>
      {center && (
        <button type="button" onClick={onClear} aria-label="پاک‌کردن اندازه‌گیری" className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[var(--radius-md)] border border-border text-crit">
          <Icon name="x" size="sm" />
        </button>
      )}
    </div>
  );
}
