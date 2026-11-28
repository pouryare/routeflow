"use client";

import { useSyncExternalStore } from "react";
import { Radio, RadioGroup } from "@heroui/react";
import { FocusScope } from "react-aria";
import MapButton from "@/components/map/MapButton";
import {
  BASEMAPS,
  OVERLAYS,
  OVERLAY_GROUPS,
  basemapDef,
  isBasemapId,
  type BasemapId,
  type LayerPrefs,
  type OverlayId,
} from "@/lib/mapLayers";
import { faDigits } from "@/lib/format";
import type { ZoneKind, ZoneStatus } from "@/lib/trafficZones";
import type { IconName } from "@/components/meridian/icon-map";
import { Icon } from "@/components/meridian/Icon";
import CheckField from "@/components/CheckField";

const MOBILE = "(max-width: 767px)";
function subscribeMobile(change: () => void) {
  const mq = window.matchMedia?.(MOBILE);
  if (!mq) return () => {};
  mq.addEventListener("change", change);
  return () => mq.removeEventListener("change", change);
}

/** The layers button, sitting with the map's own controls. The panel it opens is
 *  ordinary React rendered outside the map, so it can be a bottom sheet on a phone like
 *  every other panel in this app. No count badge: the number of layers that differ from
 *  their defaults is not something anyone keeps in their head. */
export function LayersControl({ open, onClick }: { open: boolean; onClick: () => void }) {
  return (
    <MapButton label="لایه‌های نقشه" expanded={open} controls="coverage-layers" className={`layers-toggle${open ? " is-open" : ""}`} onClick={onClick}>
      <Icon name="layers" size="md" />
    </MapButton>
  );
}

function Row({
  checked,
  onChange,
  icon,
  label,
  hint,
  disabled = false,
  suffix,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  icon: IconName;
  label: string;
  hint: string;
  disabled?: boolean;
  suffix?: React.ReactNode;
}) {
  return (
    <CheckField
      checked={checked}
      disabled={disabled}
      onChange={onChange}
      className={`coverage-layer-option${disabled ? " opacity-45" : ""}`}
    >
      <span className="grid min-w-0 flex-1 gap-1">
        <span className="flex flex-wrap items-center gap-1.5 text-[length:var(--text-sm)] text-text">
          <span className="coverage-layer-option__icon"><Icon name={icon} size="sm" /></span>
          <span>{label}</span>
          {suffix}
        </span>
        <span className="mt-0.5 block text-[length:var(--text-xs)] leading-5 text-text-faint">{hint}</span>
      </span>
    </CheckField>
  );
}

/** A zone's own line in the panel says whether you may drive in right now, because the
 *  boundary alone does not answer the question anyone actually has.
 *
 *  A permit zone in force reads as شد/نشد and is drawn in the critical colour; a quota
 *  zone in force is a price, not a wall, so it gets the warning colour and says what it
 *  spends. Giving both the same red would have the app shout equally at "turn around" and
 *  at "this is one of your twenty days". */
function ZoneNow({ status, kind }: { status: ZoneStatus; kind: ZoneKind }) {
  if (status.state === "unknown") {
    return <span className="rounded-full bg-white/10 px-1.5 py-px text-[10px] text-text-faint">ساعت نامعلوم</span>;
  }
  if (status.state === "restricted") {
    const until = status.until ? ` تا ${faDigits(status.until)}` : "";
    return kind === "permit" ? (
      <span className="rounded-full bg-crit/20 px-1.5 py-px text-[10px] text-crit">الان محدود{until}</span>
    ) : (
      <span className="rounded-full bg-warn/20 px-1.5 py-px text-[10px] text-warn">الان طرح است{until}</span>
    );
  }
  return (
    <span className="rounded-full bg-good/20 px-1.5 py-px text-[10px] text-good">
      الان آزاد{status.until ? ` تا ${faDigits(status.until)}` : ""}
    </span>
  );
}

export default function LayersPanel({
  open,
  onClose,
  basemap,
  onBasemap,
  layers,
  onLayer,
  zoneStatus,
  hasCorridor,
  hidden = [],
}: {
  open: boolean;
  onClose: () => void;
  basemap: BasemapId;
  onBasemap: (id: BasemapId) => void;
  layers: LayerPrefs;
  onLayer: (id: OverlayId, on: boolean) => void;
  /** Live "may I drive in" per zone id, or null while the zone file is still loading. */
  zoneStatus: Record<string, ZoneStatus> | null;
  /** False when there are fewer than two of our own sites, so there is no corridor to
   *  draw and the row would be a switch that does nothing. */
  hasCorridor: boolean;
  /** Layers this viewer may not use at all (the hexagon grid is a manager's tool). */
  hidden?: OverlayId[];
}) {
  const mobile = useSyncExternalStore(subscribeMobile, () => window.matchMedia?.(MOBILE)?.matches ?? false, () => false);
  if (!open) return null;

  const base = basemapDef(basemap);

  return (
    <FocusScope autoFocus restoreFocus contain={mobile}>
    {mobile && <div onClick={onClose} className="coverage-layer-backdrop" aria-hidden="true" />}
    <div
      id="coverage-layers"
      dir="rtl"
      role="dialog"
      aria-labelledby="coverage-layers-title"
      aria-modal={mobile || undefined}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
      className="modal-card-enter sheet-on-mobile absolute bottom-4 left-4 top-20 z-[var(--z-panel)] flex w-80 flex-col overflow-y-auto rounded-[var(--radius-lg)] border border-border bg-surface-raised/97 backdrop-blur elevate-accent"
    >
      <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-border bg-surface-raised/97 px-3 py-2.5 backdrop-blur">
        <h2 id="coverage-layers-title" className="text-[length:var(--text-md)] font-bold text-text">لایه‌های نقشه</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="بستن لایه‌ها"
          className="touch inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-[var(--radius-sm)] px-2 py-1 text-text-muted hover:bg-surface hover:text-text"
        >
          <Icon name="x" size="sm" />
          <span className="text-[length:var(--text-xs)]">بستن لایه‌ها</span>
        </button>
      </div>

      <div className="flex flex-col gap-3 p-3">
        <section>
          <h3 id="coverage-basemap-title" className="mb-1.5 text-sm font-semibold text-text">
            نقشه پایه
          </h3>
          <RadioGroup aria-labelledby="coverage-basemap-title" aria-describedby="coverage-basemap-hint"
            value={basemap} className="coverage-basemap" onChange={(value) => { if (isBasemapId(value)) onBasemap(value); }}>
            {BASEMAPS.map((b) => (
              <Radio key={b.id} value={b.id}>
                <Radio.Content className="coverage-basemap__option" title={b.hint}>
                  <Icon name={b.icon} size="sm" />
                  <span>{b.label}</span>
                  <Radio.Control><Radio.Indicator /></Radio.Control>
                </Radio.Content>
              </Radio>
            ))}
          </RadioGroup>
          <p id="coverage-basemap-hint" className="mt-1.5 text-xs leading-5 text-text-muted">{base.hint}</p>
        </section>

        {OVERLAY_GROUPS.map((group) => {
          const rows = OVERLAYS.filter((o) => o.group === group.id && !hidden.includes(o.id));
          if (rows.length === 0) return null;
          return (
            <section key={group.id}>
              <h3 className="mb-0.5 font-mono text-[length:var(--text-xs)] uppercase tracking-[0.12em] text-text-faint">
                {group.label}
              </h3>
              {rows.map((o) => {
                const missing = o.id === "corridor" && !hasCorridor;
                const status = zoneStatus?.[o.id === "traffic_zone" ? "limited_traffic" : "low_emission"];
                return (
                  <Row
                    key={o.id}
                    checked={layers[o.id]}
                    onChange={(next) => onLayer(o.id, next)}
                    icon={o.icon}
                    label={o.label}
                    disabled={missing}
                    hint={missing ? "برای این لایه باید دست‌کم دو انبار ثبت شده باشد." : o.hint}
                    suffix={
                      (o.id === "traffic_zone" || o.id === "low_emission") && status ? (
                        <ZoneNow status={status} kind={o.id === "traffic_zone" ? "permit" : "quota"} />
                      ) : undefined
                    }
                  />
                );
              })}
            </section>
          );
        })}

        <p className="border-t border-border px-1 pt-2 text-[length:var(--text-xs)] leading-5 text-text-faint">
          هیچ‌کدام از این دو، تعطیلات رسمی را نمی‌دانند — در تعطیلات هر دو محدوده آزادند ولی
          اینجا فعال نشان داده می‌شوند. جمعه‌ها درست حساب می‌شود.
        </p>
      </div>
    </div>
    </FocusScope>
  );
}

/** Stands in for a switch that used to live in the sidebar.
 *
 *  The settings for a layer stay next to the data they describe -- the corridor's width,
 *  the heatmap's weighting -- but switching the layer on is now one job done in one place.
 *  A section that just went blank would read as broken, so it says where the switch went
 *  and offers to open it.
 */
export function LayerHint({
  onOpen,
  what,
  compact = false,
}: {
  onOpen: () => void;
  what: string;
  compact?: boolean;
}) {
  return (
    <button
      onClick={onOpen}
      className={`rounded-[var(--radius-sm)] border border-border text-[length:var(--text-xs)] text-text-muted transition-colors duration-[var(--dur-base)] ease-[var(--ease-out)] hover:border-accent hover:text-accent ${
        compact ? "inline-flex shrink-0 items-center gap-1.5 px-2 py-1" : "flex w-full items-center gap-1.5 px-2 py-2 text-right"
      }`}
    >
      <Icon name="layers" size="sm" /> {compact ? "روشن کردن" : `${what} خاموش است — از دکمه لایه‌ها روشنش کنید`}
    </button>
  );
}
