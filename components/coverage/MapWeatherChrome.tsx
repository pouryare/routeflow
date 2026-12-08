"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/meridian/Icon";
import { CONDITION_LABEL, worstCondition } from "@/lib/weather/calendarForecast";
import { AIR_BAND_LABEL_FA, type AirBand } from "@/lib/weather/openMeteoAir";
import type { ConditionCode } from "@/lib/weather/conditions";
import { faNum } from "@/lib/format";

export interface WeatherChipData {
  worst: ConditionCode | null;
  airBand: AirBand | null;
  fetchedAt: string | null;
  /** When this chip's data arrived, for the staleness check (render stays pure). */
  loadedAt: number;
  hasData: boolean;
}

const DAY_OFFSETS: Array<{ offset: number; label: string }> = [
  { offset: 0, label: "امروز" },
  { offset: 1, label: "فردا" },
  { offset: 3, label: "+۳ روز" },
  { offset: 6, label: "+۶ روز" },
];

export function isoPlusDays(offset: number): string {
  const d = new Date(Date.now() + offset * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/** Today chip + day scrubber over the map. The chip names the worst stored
 *  condition for the selected day in words (never colour alone) and stamps
 *  when the data was fetched; air is labelled a model estimate. */
export default function MapWeatherChrome({
  dateIso,
  setDateIso,
  canRefresh,
  onRefresh,
}: {
  dateIso: string;
  setDateIso: (iso: string) => void;
  canRefresh: boolean;
  onRefresh: () => Promise<void>;
}) {
  const [chip, setChip] = useState<WeatherChipData>({ worst: null, airBand: null, fetchedAt: null, loadedAt: 0, hasData: false });
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      const [w, a] = await Promise.all([
        fetch(`/api/map/weather?date=${dateIso}`).then((r) => r.json()).catch(() => null),
        fetch(`/api/map/air?date=${dateIso}`).then((r) => r.json()).catch(() => null),
      ]);
      if (!live) return;
      const rows: Array<{ conditions?: ConditionCode[] }> = Array.isArray(w?.rows) ? w.rows : [];
      let worst: ConditionCode | null = null;
      for (const r of rows) {
        const c = r.conditions ? worstCondition(r.conditions) : null;
        if (c && (!worst || worstCondition([worst, c]) === c)) worst = c;
      }
      const airBand = (Array.isArray(a?.rows) && a.rows[0]?.band) || null;
      setChip({
        worst,
        airBand,
        fetchedAt: (w?.fetchedAt as string | null) ?? null,
        loadedAt: Date.now(),
        hasData: rows.length > 0 || (Array.isArray(a?.rows) && a.rows.length > 0),
      });
    })();
    return () => {
      live = false;
    };
  }, [dateIso]);

  const stale = chip.fetchedAt ? chip.loadedAt - Date.parse(chip.fetchedAt) > 6 * 3600_000 : false;

  return (
    <div className="pointer-events-auto flex flex-col items-start gap-[var(--space-2)]">
      <div
        data-tour="map:weather-chip"
        className="flex max-w-full flex-wrap items-center gap-[var(--space-2)] rounded-[var(--radius-md)] border border-border bg-surface px-[var(--space-3)] py-[var(--space-2)] text-[length:var(--text-sm)] shadow-lg"
        role="status"
      >
        <Icon name="weather" size="sm" />
        {!chip.hasData ? (
          <span className="text-text-muted">برای این روز دادهٔ هواشناسی ذخیره نشده است.</span>
        ) : (
          <>
            <span>{chip.worst ? CONDITION_LABEL[chip.worst] : "هوای امروز آرام است"}</span>
            {chip.airBand && <span className="text-text-muted">· {AIR_BAND_LABEL_FA[chip.airBand]}</span>}
            {stale && <span className="text-text-faint">· اطلاعات قدیمی است</span>}
          </>
        )}
        {canRefresh && (
          <button
            type="button"
            disabled={refreshing}
            onClick={async () => {
              setRefreshing(true);
              await onRefresh().catch(() => null);
              setRefreshing(false);
            }}
            className="inline-flex min-h-[44px] items-center gap-[var(--space-1)] rounded-[var(--radius-md)] border border-border px-[var(--space-2)] text-[length:var(--text-sm)] disabled:opacity-40"
          >
            <Icon name="refresh" size="sm" />
            {refreshing ? "در حال بروزرسانی…" : "بروزرسانی هواشناسی"}
          </button>
        )}
      </div>
      <div
        data-tour="map:day-scrubber"
        className="flex flex-wrap items-center gap-[var(--space-1)] rounded-[var(--radius-md)] border border-border bg-surface p-[var(--space-1)] shadow-lg"
        role="group"
        aria-label="انتخاب روز هواشناسی"
      >
        {DAY_OFFSETS.map(({ offset, label }) => {
          const iso = isoPlusDays(offset);
          const active = iso === dateIso;
          return (
            <button
              key={iso}
              type="button"
              aria-pressed={active}
              onClick={() => setDateIso(iso)}
              className={`inline-flex min-h-[44px] items-center gap-[var(--space-1)] rounded-[var(--radius-md)] px-[var(--space-2)] text-[length:var(--text-sm)] ${active ? "border border-accent bg-accent font-medium text-accent-ink" : "border border-border text-text"}`}
            >
              <Icon name="weather" size="sm" />
              {offset === 0 ? label : `${label} · ${faNum(offset)}`}
            </button>
          );
        })}
      </div>
    </div>
  );
}
