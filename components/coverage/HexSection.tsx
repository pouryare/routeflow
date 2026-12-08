"use client";

import { useState } from "react";
import CollapsibleSection from "@/components/CollapsibleSection";
import { ChipGroup } from "@/components/mobile/ChipGroup";
import { LayerHint } from "@/components/LayersPanel";
import { HEX_RAMP } from "./HexLayer";
import { faNum } from "@/lib/format";
import { HEX_RES_OPTIONS } from "@/lib/h3";
import type { HexMetric } from "@/lib/repo/hexMap";
import type { HexArea } from "@/lib/hexGrid";
import BottomSheet from "@/components/mobile/BottomSheet";
import { FieldInput } from "@/components/FieldInput";
import CheckField from "@/components/CheckField";
import { Icon } from "@/components/meridian/Icon";
import { useToast } from "@/components/ToastProvider";
import { absoluteMapLink } from "@/lib/deepLink";
import { copyText } from "@/lib/clipboard";

const METRICS: { id: HexMetric; label: string }[] = [
  { id: "revenue", label: "فروش" },
  { id: "customers", label: "مشتریان" },
  { id: "leads", label: "سرنخ‌ها" },
];
const DAYS = [30, 90, 180];

/** The saved-area list: load/unload for everyone who can see the area;
 *  rename/clone/merge/delete only for the area's creator; copy-link and the
 *  customer-coverage line for every row. */
function HexAreaList({
  areas,
  activeAreaId,
  groups,
  isOwnerRole,
  currentUserId,
  coverageCounts,
  onLoadArea,
  onDeleteArea,
  onAssignArea,
  onRenameArea,
  onCloneArea,
  onMergeArea,
}: {
  areas: HexArea[];
  activeAreaId: number | null;
  groups: { id: number; name: string }[];
  isOwnerRole: boolean;
  currentUserId: number;
  coverageCounts: ReadonlyMap<number, number>;
  onLoadArea: (area: HexArea) => void;
  onDeleteArea: (area: HexArea) => Promise<boolean>;
  onAssignArea: (area: HexArea) => Promise<{ moved: number } | null>;
  onRenameArea: (area: HexArea, name: string) => Promise<boolean>;
  onCloneArea: (area: HexArea) => Promise<number | null>;
  onMergeArea: (intoId: number, fromId: number) => Promise<boolean>;
}) {
  const toast = useToast();
  const [renameArea, setRenameArea] = useState<HexArea | null>(null);
  const [mergeInto, setMergeInto] = useState<HexArea | null>(null);
  const [renameName, setRenameName] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const [savingRename, setSavingRename] = useState(false);
  const [mergingId, setMergingId] = useState<number | null>(null);
  const [mergeError, setMergeError] = useState<string | null>(null);
  async function saveRename() {
    const area = renameArea;
    const trimmed = renameName.trim();
    if (!area) return;
    if (trimmed.length < 1 || trimmed.length > 80) {
      setRenameError("نام محدوده را بنویسید (تا ۸۰ حرف).");
      return;
    }
    setSavingRename(true);
    setRenameError(null);
    const ok = await onRenameArea(area, trimmed);
    setSavingRename(false);
    if (ok) {
      setRenameArea(null);
      toast(`نام محدوده به «${trimmed}» تغییر کرد.`, "success");
    } else {
      setRenameError("نام ذخیره نشد؛ دوباره تلاش کنید.");
    }
  }

  function openRename(area: HexArea) {
    setRenameArea(area);
    setRenameName(area.name);
    setRenameError(null);
  }

  function openMerge(area: HexArea) {
    setMergeInto(area);
    setMergeError(null);
    setMergingId(null);
  }

  async function doMerge(from: HexArea) {
    const into = mergeInto;
    if (!into) return;
    setMergingId(from.id);
    setMergeError(null);
    const ok = await onMergeArea(into.id, from.id);
    setMergingId(null);
    if (ok) {
      setMergeInto(null);
      toast(`«${from.name}» به «${into.name}» اضافه شد.`, "success");
    } else {
      setMergeError("ادغام انجام نشد؛ دوباره تلاش کنید.");
    }
  }

  async function copyAreaLink(area: HexArea) {
    const url = absoluteMapLink({ hexAreaId: area.id }, "/crm/coverage-map");
    const ok = await copyText(url);
    toast(ok ? "لینک محدوده کپی شد." : "کپی لینک ممکن نبود.", ok ? "success" : "error");
  }

  const rowBtn =
    "inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[var(--radius-md)] border border-border px-2.5 text-[length:var(--text-sm)] text-text";

  return (
    <>
    <ul className="m-0 flex list-none flex-col gap-[var(--space-1)] p-0">
      {areas.map((a) => {
        const mine = a.created_by === currentUserId;
        const coverage = coverageCounts.get(a.id);
        return (
          <li key={a.id} className="flex flex-col gap-[var(--space-2)] rounded-[var(--radius-md)] border border-border px-2 py-1.5">
            <span className="min-w-0">
              <span className="block truncate text-[length:var(--text-sm)] text-text">{a.name}</span>
              <span className="block text-[length:var(--text-xs)] text-text-faint">
                {faNum(a.cells.length)} خانه
                {a.visibility === "shared" ? " · همگانی" : " · فقط شما"}
                {a.group_id !== null ? ` · ${groups.find((g) => g.id === a.group_id)?.name ?? "گروه"}` : ""}
                {coverage !== undefined ? ` · ${faNum(coverage)} مشتری` : ""}
                {activeAreaId === a.id ? " · فعال" : ""}
              </span>
            </span>
            <span className="flex flex-wrap items-center gap-[var(--space-2)]">
              <button
                type="button"
                data-tour="hex:load-area"
                aria-pressed={activeAreaId === a.id}
                onClick={() => onLoadArea(a)}
                className={`inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[var(--radius-md)] border px-2.5 text-[length:var(--text-sm)] ${activeAreaId === a.id ? "border-accent bg-accent font-medium text-accent-ink" : "border-border text-text"}`}
              >
                <Icon name="eye" size="sm" />
                {activeAreaId === a.id ? "خاموش‌کردن" : "نمایش"}
              </button>
              <button
                type="button"
                aria-label={`پیوند محدودهٔ ${a.name}`}
                onClick={() => void copyAreaLink(a)}
                className={`${rowBtn} min-w-[44px] justify-center`}
              >
                <Icon name="link" size="sm" />
              </button>
              {mine && (
                <>
                  <button type="button" aria-label={`ویرایش نام محدودهٔ ${a.name}`} onClick={() => openRename(a)} className={`${rowBtn} min-w-[44px] justify-center`}>
                    <Icon name="edit" size="sm" />
                  </button>
                  <button
                    type="button"
                    aria-label={`کپی از محدودهٔ ${a.name}`}
                    onClick={async () => {
                      const id = await onCloneArea(a);
                      if (id !== null) toast(`کپی «${a.name}» ساخته شد.`, "success");
                    }}
                    className={`${rowBtn} min-w-[44px] justify-center`}
                  >
                    <Icon name="copy" size="sm" />
                  </button>
                  <button type="button" aria-label={`ادغام محدوده با ${a.name}`} onClick={() => openMerge(a)} className={`${rowBtn} min-w-[44px] justify-center`}>
                    <Icon name="grid" size="sm" />
                  </button>
                </>
              )}
              {a.group_id !== null && isOwnerRole && (
                <button
                  type="button"
                  onClick={async () => {
                    const r = await onAssignArea(a);
                    if (r) toast(`مشتری‌های «${a.name}» به گروه منتقل شدند — ${faNum(r.moved)} مشتری جابه‌جا شد.`, "success");
                  }}
                  className={rowBtn}
                >
                  <Icon name="refresh" size="sm" />
                  انتقال مشتری‌ها
                </button>
              )}
              {mine && (
                <button
                  type="button"
                  aria-label={`حذف محدودهٔ ${a.name}`}
                  onClick={async () => {
                    if (await onDeleteArea(a)) toast(`محدودهٔ «${a.name}» حذف شد.`, "success");
                  }}
                  className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[var(--radius-md)] border border-border text-crit"
                >
                  <Icon name="trash" size="sm" />
                </button>
              )}
            </span>
          </li>
        );
      })}
    </ul>

    <BottomSheet
      open={renameArea !== null}
      title="تغییر نام محدوده"
      closeLabel="بستن تغییر نام محدوده"
      onClose={() => setRenameArea(null)}
      dirty={renameArea !== null && renameName.trim() !== renameArea.name}
    >
      <div className="flex flex-col gap-[var(--space-3)]">
        <div>
          <label htmlFor="hex-area-rename" className="mb-1.5 block text-[length:var(--text-sm)] font-medium text-text">نام جدید</label>
          <FieldInput
            id="hex-area-rename"
            value={renameName}
            onChange={(e) => setRenameName(e.target.value)}
            placeholder="مثلاً: شمال شهر — هفتهٔ آینده"
            className="w-full text-[length:var(--text-base)] text-text"
          />
        </div>
        {renameError && <p className="m-0 text-[length:var(--text-sm)] text-crit" role="alert">{renameError}</p>}
        <button
          type="button"
          onClick={() => void saveRename()}
          disabled={savingRename}
          className="sheet-save inline-flex min-h-[52px] w-full items-center justify-center gap-[var(--space-2)] rounded-[var(--radius-md)] border border-accent bg-accent font-medium text-accent-ink disabled:opacity-40"
        >
          <Icon name="save" size="md" />
          {savingRename ? "در حال ذخیره…" : "ذخیرهٔ نام"}
        </button>
      </div>
    </BottomSheet>

    <BottomSheet
      open={mergeInto !== null}
      title={mergeInto ? `ادغام در «${mergeInto.name}»` : "ادغام محدوده"}
      closeLabel="بستن ادغام محدوده"
      onClose={() => setMergeInto(null)}
    >
      <div className="flex flex-col gap-[var(--space-3)]">
        <p className="m-0 text-[length:var(--text-xs)] leading-5 text-text-faint">
          محدوده‌ای را انتخاب کنید تا خانه‌هایش به این محدوده اضافه شود. فقط محدوده‌های خودتان با اندازهٔ خانهٔ یکسان قابل ادغام‌اند؛ محدودهٔ مبدأ حذف نمی‌شود.
        </p>
        {mergeError && <p className="m-0 text-[length:var(--text-sm)] text-crit" role="alert">{mergeError}</p>}
        <ul className="m-0 flex list-none flex-col gap-[var(--space-1)] p-0">
          {areas
            .filter((a) => mergeInto === null || a.id !== mergeInto.id)
            .map((a) => {
              const mine = a.created_by === currentUserId;
              const sameRes = mergeInto !== null && a.res === mergeInto.res;
              const eligible = mine && sameRes;
              return (
                <li key={a.id}>
                  <button
                    type="button"
                    disabled={!eligible || mergingId !== null}
                    aria-label={eligible ? `ادغام «${a.name}» در محدودهٔ هدف` : undefined}
                    onClick={() => void doMerge(a)}
                    className="inline-flex min-h-[44px] w-full items-center gap-[var(--space-2)] rounded-[var(--radius-md)] border border-border px-3 py-1.5 text-start text-[length:var(--text-sm)] text-text disabled:opacity-40"
                  >
                    <Icon name={eligible ? "grid" : "ban"} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{a.name}</span>
                      <span className="block text-[length:var(--text-xs)] text-text-faint">
                        {faNum(a.cells.length)} خانه
                        {!mine ? " · ساختهٔ همکار — قابل ادغام نیست" : !sameRes ? " · اندازهٔ خانه فرق دارد" : ""}
                      </span>
                    </span>
                    {mergingId === a.id && <span className="text-[length:var(--text-xs)] text-text-faint">در حال ادغام…</span>}
                  </button>
                </li>
              );
            })}
        </ul>
      </div>
    </BottomSheet>
    </>
  );
}

/** Sidebar controls for the hexagon grid: what each cell counts, its size, and
 *  (for sales) how far back — plus painting a selection and saving it as an area. */
export default function HexSection({
  on, onOpenLayers, metric, setMetric, res, setRes, days, setDays, loading, error, cellCount,
  selectedCount, onUndoStroke, onClearSelection, onSaveArea, onAssignAreaById, saveOpen, setSaveOpen,
  areas, areasLoading, areasError, activeAreaId, onLoadArea, onDeleteArea, onAssignArea,
  onRenameArea, onCloneArea, onMergeArea, currentUserId, coverageCounts,
  tooZoomedOut, groups, isOwnerRole,
}: {
  on: boolean; onOpenLayers: () => void;
  metric: HexMetric; setMetric: (m: HexMetric) => void;
  res: number; setRes: (r: number) => void;
  days: number; setDays: (d: number) => void;
  loading: boolean; error: string | null; cellCount: number;
  selectedCount: number;
  onUndoStroke: () => void;
  onClearSelection: () => void;
  onSaveArea: (input: { name: string; visibility: "private" | "shared"; group_id: number | null }) => Promise<number | null>;
  onAssignAreaById: (id: number) => Promise<{ moved: number } | null>;
  saveOpen: boolean; setSaveOpen: (open: boolean) => void;
  areas: HexArea[];
  areasLoading: boolean;
  areasError: string | null;
  activeAreaId: number | null;
  onLoadArea: (area: HexArea) => void;
  onDeleteArea: (area: HexArea) => Promise<boolean>;
  onAssignArea: (area: HexArea) => Promise<{ moved: number } | null>;
  onRenameArea: (area: HexArea, name: string) => Promise<boolean>;
  onCloneArea: (area: HexArea) => Promise<number | null>;
  onMergeArea: (intoId: number, fromId: number) => Promise<boolean>;
  currentUserId: number;
  coverageCounts: ReadonlyMap<number, number>;
  tooZoomedOut: boolean;
  groups: { id: number; name: string }[];
  isOwnerRole: boolean;
}) {
  return (
    <CollapsibleSection title="شبکهٔ شش‌ضلعی" icon="grid" storageKey="hex" keywords="شش‌ضلعی هگز فروش منطقه h3 تراکم محدوده">
      {!on ? (
        <LayerHint onOpen={onOpenLayers} what="شبکهٔ شش‌ضلعی" />
      ) : (
        <div className="flex flex-col gap-[var(--space-2)]">
          <ChipGroup group={{ id: "hex-metric", label: "هر خانه چه چیزی را نشان دهد", mode: "single", options: METRICS, value: metric, neutral: "__none", onChange: (v) => typeof v === "string" && v && setMetric(v as HexMetric) }} wrap />
          {metric === "revenue" && (
            <ChipGroup group={{ id: "hex-days", label: "بازهٔ فروش", mode: "single", options: DAYS.map((d) => ({ id: String(d), label: `${faNum(d)} روز` })), value: String(days), neutral: "__none", onChange: (v) => typeof v === "string" && v && setDays(Number(v)) }} wrap />
          )}
          <ChipGroup group={{ id: "hex-res", label: "اندازهٔ خانه", mode: "single", options: HEX_RES_OPTIONS.map((r) => ({ id: String(r), label: r === 8 ? "ریز (حدود ۰٫۷ کیلومتر مربع)" : "درشت (حدود ۵ کیلومتر مربع)" })), value: String(res), neutral: "__none", onChange: (v) => typeof v === "string" && v && setRes(Number(v)) }} wrap />
          <div className="flex items-center gap-[var(--space-2)] text-[length:var(--text-xs)] text-text-faint" aria-label="راهنمای رنگ">
            کم
            {HEX_RAMP.map((c) => <span key={c} className="inline-block h-3 w-6 rounded-sm" style={{ background: c }} />)}
            زیاد
          </div>
          <p className="m-0 text-[length:var(--text-xs)] text-text-muted" role="status">
            {error ?? (loading ? "در حال خواندن…" : tooZoomedOut ? "برای دیدن شبکه کمی بزرگ‌نمایی کنید." : cellCount === 0 ? "در این بازه داده‌ای برای نمایش نیست — مرز خانه‌ها را می‌بینید." : `${faNum(cellCount)} خانه؛ روی هر خانه بزنید تا عدد دقیقش را ببینید.`)}
          </p>

          <div className="flex flex-col gap-[var(--space-2)] border-t border-border pt-[var(--space-2)]">
            <p className="m-0 text-[length:var(--text-xs)] text-text-muted" role="status">
              {selectedCount > 0 ? `${faNum(selectedCount)} خانه انتخاب شده` : "روی خانه‌ای لمس کنید تا انتخاب شود؛ نگه دارید و بکشید تا چند خانه رنگ شود."}
            </p>
            {selectedCount > 0 && (
              <div className="flex flex-wrap items-center gap-[var(--space-2)]">
                <button type="button" data-tour="hex:save" onClick={() => setSaveOpen(true)} className="inline-flex min-h-[44px] items-center gap-[var(--space-2)] rounded-[var(--radius-md)] border border-accent bg-accent px-3 py-1.5 text-[length:var(--text-sm)] font-medium text-accent-ink">
                  <Icon name="save" size="sm" />
                  ذخیرهٔ محدوده
                </button>
                <button type="button" onClick={onUndoStroke} className="inline-flex min-h-[44px] items-center gap-[var(--space-2)] rounded-[var(--radius-md)] border border-border px-3 py-1.5 text-[length:var(--text-sm)] text-text-muted">
                  <Icon name="refresh" size="sm" />
                  واگرد آخرین ضربه
                </button>
                <button type="button" onClick={onClearSelection} className="inline-flex min-h-[44px] items-center gap-[var(--space-2)] rounded-[var(--radius-md)] border border-border px-3 py-1.5 text-[length:var(--text-sm)] text-crit">
                  <Icon name="x" size="sm" />
                  پاک‌کردن همه
                </button>
              </div>
            )}
            <p className="m-0 text-[length:var(--text-xs)] leading-5 text-text-faint">
              روی گوشی: لمس = انتخاب یک خانه، لمس نگه‌داشته و کشیدن = رنگ‌کردن چند خانه؛ کشیدن ساده نقشه را جابه‌جا می‌کند. در رایانه: Ctrl + کشیدن.
            </p>
          </div>

          <div className="flex flex-col gap-[var(--space-2)] border-t border-border pt-[var(--space-2)]">
            <span className="text-[length:var(--text-sm)] font-medium text-text">محدوده‌های ذخیره‌شدهٔ شما</span>
            {areasLoading ? (
              <p className="m-0 text-[length:var(--text-xs)] text-text-muted" role="status">در حال خواندن…</p>
            ) : areasError ? (
              <p className="m-0 text-[length:var(--text-xs)] text-crit" role="alert">{areasError}</p>
            ) : areas.length === 0 ? (
              <p className="m-0 text-[length:var(--text-xs)] text-text-muted">هنوز محدوده‌ای ذخیره نشده است. خانه‌ها را رنگ کنید و «ذخیرهٔ محدوده» را بزنید.</p>
            ) : (
              <HexAreaList areas={areas} activeAreaId={activeAreaId} groups={groups} isOwnerRole={isOwnerRole} currentUserId={currentUserId} coverageCounts={coverageCounts} onLoadArea={onLoadArea} onDeleteArea={onDeleteArea} onAssignArea={onAssignArea} onRenameArea={onRenameArea} onCloneArea={onCloneArea} onMergeArea={onMergeArea} />
            )}
            {activeAreaId !== null && areas.some((a) => a.id === activeAreaId) && (
              <p className="m-0 text-[length:var(--text-xs)] leading-5 text-text-muted" role="status">
                محدودهٔ فعال انتخاب شده است؛ مشتری‌های بیرون آن روی نقشه پنهان‌اند. «خاموش‌کردن» همه را برمی‌گرداند.
              </p>
            )}
          </div>
        </div>
      )}

      <SaveHexAreaSheet
        open={saveOpen}
        onClose={() => setSaveOpen(false)}
        groups={groups}
        isOwnerRole={isOwnerRole}
        onSave={async (input) => {
          const id = await onSaveArea(input);
          if (id !== null) setSaveOpen(false);
          return id;
        }}
        onAssignById={onAssignAreaById}
      />
    </CollapsibleSection>
  );
}

function SaveHexAreaSheet({
  open,
  onClose,
  groups,
  isOwnerRole,
  onSave,
  onAssignById,
}: {
  open: boolean;
  onClose: () => void;
  groups: { id: number; name: string }[];
  isOwnerRole: boolean;
  onSave: (input: { name: string; visibility: "private" | "shared"; group_id: number | null }) => Promise<number | null>;
  onAssignById: (id: number) => Promise<{ moved: number } | null>;
}) {
  const [name, setName] = useState("");
  const [visibility, setVisibility] = useState<"private" | "shared">("private");
  const [groupId, setGroupId] = useState<string>("");
  const [moveCustomers, setMoveCustomers] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();

  async function save() {
    const trimmed = name.trim();
    if (trimmed.length < 1 || trimmed.length > 80) {
      setError("نام محدوده را بنویسید (تا ۸۰ حرف).");
      return;
    }
    setSaving(true);
    setError(null);
    const id = await onSave({
      name: trimmed,
      visibility,
      group_id: groupId === "" ? null : Number(groupId),
    });
    if (id === null) {
      setSaving(false);
      return;
    }
    if (moveCustomers && groupId !== "") {
      const assigned = await onAssignById(id);
      setSaving(false);
      if (assigned) toast(`محدوده ذخیره و مشتری‌ها منتقل شدند — ${faNum(assigned.moved)} مشتری جابه‌جا شد.`, "success");
      else toast("محدوده ذخیره شد ولی انتقال انجام نشد؛ از کنار محدوده دوباره تلاش کنید", "error");
      return;
    }
    setSaving(false);
    toast("محدوده ذخیره شد.", "success");
  }

  return (
    <BottomSheet open={open} title="ذخیرهٔ محدوده" closeLabel="بستن ذخیرهٔ محدوده" onClose={onClose} dirty={name.trim().length > 0}>
      <div className="flex flex-col gap-[var(--space-3)]">
        <div>
          <label htmlFor="hex-area-name" className="mb-1.5 block text-[length:var(--text-sm)] font-medium text-text">نام محدوده</label>
          <FieldInput
            id="hex-area-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="مثلاً: شمال شهر — هفتهٔ آینده"
            className="w-full text-[length:var(--text-base)] text-text"
          />
        </div>
        <ChipGroup
          group={{
            id: "hex-area-visibility",
            label: "چه کسی این محدوده را ببیند؟",
            mode: "single",
            neutral: "__none",
            value: visibility,
            onChange: (v) => { if (v === "private" || v === "shared") setVisibility(v); },
            options: [
              { id: "private", label: "فقط شما" },
              { id: "shared", label: "همهٔ مدیران سازمان" },
            ],
          }}
          wrap
        />
        {groups.length > 0 && (
          <ChipGroup
            group={{
              id: "hex-area-group",
              label: "برچسب گروه (اختیاری)",
              mode: "single",
              neutral: "__none",
              value: groupId === "" ? "__none" : groupId,
              onChange: (v) => setGroupId(v === "__none" ? "" : String(v)),
              options: [
                { id: "__none", label: "بدون گروه" },
                ...groups.map((g) => ({ id: String(g.id), label: g.name })),
              ],
            }}
            wrap
          />
        )}
        {groupId !== "" && isOwnerRole && (
          <CheckField checked={moveCustomers} onChange={setMoveCustomers} className="text-[length:var(--text-sm)] text-text-muted">
            بعد از ذخیره، مشتری‌های این محدوده به همین گروه منتقل شوند
          </CheckField>
        )}
        {groupId !== "" && !isOwnerRole && (
          <p className="m-0 text-[length:var(--text-xs)] leading-5 text-text-faint">
            برچسب گروه فقط برای نظم است؛ انتقال مشتری‌ها کار owner است و از کنار محدوده انجام می‌شود.
          </p>
        )}
        {error && <p className="m-0 text-[length:var(--text-sm)] text-crit" role="alert">{error}</p>}
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="sheet-save inline-flex min-h-[52px] w-full items-center justify-center gap-[var(--space-2)] rounded-[var(--radius-md)] border border-accent bg-accent font-medium text-accent-ink disabled:opacity-40"
        >
          <Icon name="save" size="md" />
          {saving ? "در حال ذخیره…" : "ذخیرهٔ محدوده"}
        </button>
      </div>
    </BottomSheet>
  );
}
