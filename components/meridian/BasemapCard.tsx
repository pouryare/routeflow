"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/meridian/Icon";
import { useToast } from "@/components/ToastProvider";
import { friendlyError } from "@/lib/userMessage";
import { IRAN_PROVINCES } from "@/lib/iranProvinces";
import { IRAN_PROVINCE_SHAPES, IRAN_SHAPE_VIEWBOX } from "@/lib/iranProvinceShapes";

const IRAN_PROVINCE_LIST = IRAN_PROVINCES.map((p) => ({ id: p.id, fa: p.fa }));

const BTN =
  "inline-flex min-h-[44px] items-center justify-center gap-[var(--space-2)] rounded-[var(--radius-md)] border border-[var(--border)] px-[var(--space-4)] text-[length:var(--text-sm)]";

interface ProvinceInfo {
  id: string;
  fa: string;
  name: string;
  version: string | null;
  size: number | null;
}
interface ProviderInfo {
  id: string;
  label: string;
  kind: "online" | "offline";
  clustered: boolean;
  tileTemplate: string;
  available: boolean;
}
interface StatusInfo {
  provider: string;
  providers: ProviderInfo[];
  latestVersion: string | null;
  offlineVersion?: string | null;
  provinces: ProvinceInfo[];
}
type MapKeySlot = "protomaps" | "stadia";
interface MapKeyState {
  configured: boolean;
  source: "db" | "env" | "broken" | "none";
  last4: string | null;
  updatedBy: number | null;
  updatedAt: string | null;
}
interface KeysInfo {
  keys: Record<MapKeySlot, MapKeyState>;
  contactEmail: string | null;
}
interface BuildLine {
  phase: string;
  percent?: number;
  message?: string;
  version?: string;
  path?: string;
  error?: string;
  upToDate?: boolean;
}

const PHASE_LABEL: Record<string, string> = {
  resolve: "یافتن آخرین نسخه",
  download: "دانلود منبع",
  extract: "استخراج کاشی‌ها",
  validate: "اعتبارسنجی فایل",
  install: "نصب فایل",
  sweep: "پاک‌کردن استان‌های انتخاب‌نشده",
  done: "ساخت شد",
  error: "خطا",
  log: "گزارش",
};

/** The settings patch for picking a provider. Online sources (OpenFreeMap, VersaTiles) switch
 *  the resolver to online-first and set the live tile template; the offline source (Protomaps)
 *  switches to local-first so the retained archive serves tiles with no network. */
function providerPatch(id: string, p: ProviderInfo | undefined): Record<string, unknown> {
  const patch: Record<string, unknown> = { provider: id };
  if (p && p.kind === "online" && p.tileTemplate) {
    patch.mode = "online-first";
    patch.onlineTiles = p.tileTemplate;
  } else if (p && p.kind === "offline") {
    patch.mode = "local-first";
  }
  return patch;
}

/** Run one streaming NDJSON build/refresh request, forwarding each line to `onLine` and
 *  returning whether it finished without an error line. Shared by build() and refreshWithSweep()
 *  so the component stays under the architecture function-length limit. */
async function runBuildStream(
  url: string,
  body: unknown,
  signal: AbortSignal,
  onLine: (line: BuildLine & { swept?: number }) => void
): Promise<boolean> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  }).catch(() => null);
  if (!res?.ok || !res.body) return false;
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let failed = false;
  const handle = (line: BuildLine & { swept?: number }) => {
    onLine(line);
    if (line.phase === "error") failed = true;
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    for (const t of lines) if (t.trim()) { try { handle(JSON.parse(t) as BuildLine & { swept?: number }); } catch { /* ignore */ } }
  }
  return !failed;
}

/** The platform owner's basemap controls, on /admin/status: provider, provinces, build progress.
 *  A replaced archive is only read after `systemctl restart routeflow`, so the page says so. */
export default function BasemapCard() {
  const router = useRouter();
  const toast = useToast();
  const [status, setStatus] = useState<StatusInfo | null>(null);
  // Tehran is the common case (the existing basemap covers it), so it starts selected.
  const [selected, setSelected] = useState<Set<string>>(() => new Set(["tehran"]));
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<string | null>(null);
  const [percent, setPercent] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  const [version, setVersion] = useState<string | null>(null);
  const [keys, setKeys] = useState<KeysInfo | null>(null);
  // Typed key material lives only here, only until a save succeeds; never prefilled.
  const [keyDrafts, setKeyDrafts] = useState<Record<MapKeySlot, string>>({ protomaps: "", stadia: "" });
  const [keyBusy, setKeyBusy] = useState<MapKeySlot | null>(null);
  const [keyMsg, setKeyMsg] = useState<Partial<Record<MapKeySlot, string>>>({});
  const [confirmClear, setConfirmClear] = useState<MapKeySlot | null>(null);
  const abort = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/map/status").catch(() => null);
    const j = (await res?.json().catch(() => ({}))) as StatusInfo | undefined;
    if (res?.ok && j) {
      setStatus(j);
      setVersion(j.latestVersion);
    }
    const kres = await fetch("/api/admin/map/keys").catch(() => null);
    const kj = (await kres?.json().catch(() => ({}))) as KeysInfo | undefined;
    if (kres?.ok && kj && kj.keys) setKeys(kj);
  }, []);

  async function applyKeysResponse(res: Response | null, slot: MapKeySlot, okMsg: string) {
    if (!res?.ok) {
      const j = (await res?.json().catch(() => ({}))) as { error?: string };
      setKeyMsg((m) => ({ ...m, [slot]: friendlyError(j?.error, "انجام نشد") }));
      return;
    }
    const j = (await res.json().catch(() => ({}))) as KeysInfo;
    if (j.keys) setKeys(j);
    setKeyDrafts((d) => ({ ...d, [slot]: "" }));
    setKeyMsg((m) => ({ ...m, [slot]: okMsg }));
    toast(okMsg, "success");
  }

  async function saveKey(slot: MapKeySlot) {
    const value = keyDrafts[slot].trim();
    if (!value || keyBusy) return;
    setKeyBusy(slot);
    const res = await fetch("/api/admin/map/keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slot, value }),
    }).catch(() => null);
    setKeyBusy(null);
    await applyKeysResponse(res, slot, "کلید ذخیره شد");
  }

  async function clearKey(slot: MapKeySlot) {
    if (keyBusy) return;
    setKeyBusy(slot);
    setConfirmClear(null);
    const res = await fetch("/api/admin/map/keys", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slot }),
    }).catch(() => null);
    setKeyBusy(null);
    await applyKeysResponse(res, slot, "کلید حذف شد");
  }

  async function testKey(slot: MapKeySlot) {
    if (keyBusy) return;
    setKeyBusy(slot);
    const typed = keyDrafts[slot].trim();
    const res = await fetch("/api/admin/map/keys/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(typed ? { slot, value: typed } : { slot }),
    }).catch(() => null);
    setKeyBusy(null);
    const j = (await res?.json().catch(() => ({}))) as { alive?: boolean; error?: string };
    if (!res?.ok) return setKeyMsg((m) => ({ ...m, [slot]: friendlyError(j?.error, "آزمایش انجام نشد") }));
    setKeyMsg((m) => ({
      ...m,
      [slot]: j.alive ? "اتصال برقرار است؛ کلید کار می‌کند" : "پاسخی از سرویس گرفته نشد؛ کلید را بررسی کنید",
    }));
  }

  useEffect(() => {
    // Deferred a tick so the async load's setState stays out of the effect body
    // (react-hooks/set-state-in-effect), the same pattern as VerifyVisits.
    const t = window.setTimeout(() => void load(), 0);
    return () => { window.clearTimeout(t); abort.current?.abort(); };
  }, [load]);

  function toggle(id: string) {
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function saveProvider(id: string) {
    setBusy(true);
    setMsg(null);
    const p = status?.providers.find((x) => x.id === id);
    const res = await fetch("/api/admin/map/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(providerPatch(id, p)),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      const j = (await res?.json().catch(() => ({}))) as { error?: string };
      return setMsg(friendlyError(j?.error, "انجام نشد"));
    }
    await load();
  }

  async function build() {
    if (selected.size === 0) return setMsg("اول یک یا چند استان را روی نقشه انتخاب کنید.");
    setBusy(true);
    setMsg(null);
    setPhase("resolve");
    setPercent(0);
    abort.current = new AbortController();
    const ok = await runBuildStream("/api/admin/map/build", { provinces: [...selected] }, abort.current.signal, (line) => {
      if (line.phase) setPhase(line.phase);
      if (typeof line.percent === "number") setPercent(line.percent);
      if (line.version) setVersion(line.version);
      if (line.phase === "done" && line.upToDate) setMsg(`این استان‌ها به‌روز هستند (نسخهٔ ${line.version}).`);
      if (line.phase === "done" && !line.upToDate) setMsg("نقشه ساخته شد؛ برای استفاده، سرویس routeflow را ری‌استارت کنید.");
      if (line.phase === "error") setMsg(friendlyError(line.error, "ساخت نقشه ناموفق بود"));
    });
    setBusy(false);
    setPhase(null);
    // Only a successful build refreshes the route; a failed one keeps the error message and
    // the user's selection intact instead of firing a misleading success toast.
    if (ok) {
      toast("نقشه ساخته شد", "success");
      await load();
      router.refresh();
    } else if (!msg) {
      setMsg(friendlyError(null, "ساخت نقشه ناموفق بود"));
    }
  }

  // Rebuild the offline archive for the selected provinces AND sweep the tiles of every
  // deselected province, so the on-disk set matches the selection exactly.
  async function refreshWithSweep() {
    setBusy(true);
    setMsg(null);
    setPhase("resolve");
    setPercent(0);
    let swept = 0;
    abort.current = new AbortController();
    const ok = await runBuildStream("/api/admin/map/refresh", { keep: [...selected] }, abort.current.signal, (line) => {
      if (line.phase) setPhase(line.phase);
      if (typeof line.percent === "number") setPercent(line.percent);
      if (line.version) setVersion(line.version);
      if (typeof line.swept === "number") swept = line.swept;
      if (line.phase === "done") setMsg(`منبع آفلاین به‌روز شد${swept ? ` · ${swept} استان پاک شد` : ""}؛ برای استفاده سرویس routeflow را ری‌استارت کنید.`);
      if (line.phase === "error") setMsg(friendlyError(line.error, "به‌روزرسانی ناموفق بود"));
    });
    setBusy(false);
    setPhase(null);
    if (ok) {
      toast("منبع آفلاین به‌روز شد", "success");
      await load();
      router.refresh();
    } else if (!msg) {
      setMsg(friendlyError(null, "به‌روزرسانی ناموفق بود"));
    }
  }

  const downloaded = new Set(status?.provinces.filter((p) => p.version).map((p) => p.id) ?? []);
  const provider = status?.provider ?? "openfreemap";
  const providers = status?.providers ?? [];
  const onlineProviders = providers.filter((p) => p.kind === "online");
  const offlineProvider = providers.find((p) => p.kind === "offline");
  // The province build panel is available whenever the offline (Protomaps) archive source
  // exists — independent of which online source is selected, since the cron keeps it fresh.
  const clustered = !!offlineProvider;

  return (
    <BasemapCardView
      status={status}
      provider={provider}
      onlineProviders={onlineProviders}
      offlineProvider={offlineProvider}
      clustered={clustered}
      downloaded={downloaded}
      selected={selected}
      busy={busy}
      phase={phase}
      percent={percent}
      msg={msg}
      version={version}
      onSaveProvider={(id) => void saveProvider(id)}
      onToggle={toggle}
      onSelectAll={() => setSelected(new Set(IRAN_PROVINCE_LIST.map((p) => p.id)))}
      onClearAll={() => setSelected(new Set())}
      onBuild={() => void build()}
      onRefreshSweep={() => void refreshWithSweep()}
      keys={keys}
      keyDrafts={keyDrafts}
      keyBusy={keyBusy}
      keyMsg={keyMsg}
      confirmClear={confirmClear}
      onKeyDraft={(slot, v) => setKeyDrafts((d) => ({ ...d, [slot]: v }))}
      onSaveKey={(slot) => void saveKey(slot)}
      onClearKey={(slot) => void clearKey(slot)}
      onTestKey={(slot) => void testKey(slot)}
      onAskClear={(slot) => setConfirmClear(slot)}
      onCancelClear={() => setConfirmClear(null)}
    />
  );
}

interface ViewProps {
  status: StatusInfo | null;
  provider: string;
  onlineProviders: ProviderInfo[];
  offlineProvider: ProviderInfo | undefined;
  clustered: boolean;
  downloaded: Set<string>;
  selected: Set<string>;
  busy: boolean;
  phase: string | null;
  percent: number;
  msg: string | null;
  version: string | null;
  onSaveProvider: (id: string) => void;
  onToggle: (id: string) => void;
  onSelectAll: () => void;
  onClearAll: () => void;
  onBuild: () => void;
  onRefreshSweep: () => void;
  keys: KeysInfo | null;
  keyDrafts: Record<MapKeySlot, string>;
  keyBusy: MapKeySlot | null;
  keyMsg: Partial<Record<MapKeySlot, string>>;
  confirmClear: MapKeySlot | null;
  onKeyDraft: (slot: MapKeySlot, v: string) => void;
  onSaveKey: (slot: MapKeySlot) => void;
  onClearKey: (slot: MapKeySlot) => void;
  onTestKey: (slot: MapKeySlot) => void;
  onAskClear: (slot: MapKeySlot) => void;
  onCancelClear: () => void;
}

/** The presentational body of the basemap card, split out so the stateful container stays
 *  under the architecture function-length limit. */
function BasemapCardView(props: ViewProps) {
  const { status, provider, onlineProviders, offlineProvider, clustered, downloaded, selected, busy, phase, percent, msg, version } = props;
  const anyDownloaded = downloaded.size > 0;
  const sourceOptions = [
    ...(onlineProviders.length ? onlineProviders : [{ id: "openfreemap", label: "OpenFreeMap", kind: "online" as const, available: true, clustered: false, tileTemplate: "" }]),
    ...(offlineProvider ? [offlineProvider] : []),
  ];

  return (
    <section className="card flex flex-col gap-[var(--space-3)] p-[var(--space-4)]" dir="rtl" data-preline-demo>
      <h2 className="sechead__title">مدیریت نقشهٔ پایه</h2>

      {/* Source — online (OpenFreeMap, VersaTiles) or offline (Protomaps). Selecting an online
          source uses online-first; selecting the offline source uses local-first. The offline
          archive is always kept fresh by cron as the fallback either way. */}
      <div className="flex flex-col gap-[var(--space-1)]">
        <span className="text-[length:var(--text-sm)] text-[var(--muted)]">منبع نقشه</span>
        <div className="inline-flex rounded-[var(--radius-md)] border border-[var(--border)] p-1">
          {sourceOptions.map((p) => (
            <label key={p.id} className={`cursor-pointer rounded-[var(--radius-sm)] px-[var(--space-4)] py-2 text-[length:var(--text-sm)] ${provider === p.id ? "bg-[var(--accent)] text-accent-ink" : "text-[var(--muted)]"}`}>
              <input
                type="radio"
                name="map-provider"
                className="peer sr-only"
                checked={provider === p.id}
                disabled={busy || !p.available}
                onChange={() => props.onSaveProvider(p.id)}
              />
              {p.label}
              {p.kind === "offline" ? <span className="text-[length:var(--text-xs)]"> (آفلاین)</span> : null}
            </label>
          ))}
        </div>
        {offlineProvider ? (
          <span className="text-[length:var(--text-xs)] text-[var(--muted)]">
            منبع آفلاین (پشتیبان): {offlineProvider.label}{status?.offlineVersion ? ` · نسخهٔ ${status.offlineVersion}` : ""} — همیشه به‌روز نگه داشته می‌شود.
          </span>
        ) : null}
      </div>


      {/* Map API keys — masked status + set/clear/test. The full key is never shown
          after saving; panel value wins over the server env copy (spec: docs/specs/map-api-keys-panel.md). */}
      <div className="flex flex-col gap-[var(--space-2)] border-t border-[var(--border)] pt-[var(--space-3)]">
        <span className="text-[length:var(--text-sm)] font-semibold text-text">کلیدهای سرویس نقشه</span>
        <MapKeyRow label="Protomaps — وکتور تا زوم ۱۵" state={props.keys?.keys.protomaps ?? null} draft={props.keyDrafts.protomaps} busy={props.keyBusy === "protomaps"} msg={props.keyMsg.protomaps ?? null} confirming={props.confirmClear === "protomaps"} onDraft={(v) => props.onKeyDraft("protomaps", v)} onSave={() => props.onSaveKey("protomaps")} onClear={() => props.onClearKey("protomaps")} onTest={() => props.onTestKey("protomaps")} onAskClear={() => props.onAskClear("protomaps")} onCancelClear={props.onCancelClear} />
        <MapKeyRow label="Stadia — رستر بالای زوم ۱۵" state={props.keys?.keys.stadia ?? null} draft={props.keyDrafts.stadia} busy={props.keyBusy === "stadia"} msg={props.keyMsg.stadia ?? null} confirming={props.confirmClear === "stadia"} onDraft={(v) => props.onKeyDraft("stadia", v)} onSave={() => props.onSaveKey("stadia")} onClear={() => props.onClearKey("stadia")} onTest={() => props.onTestKey("stadia")} onAskClear={() => props.onAskClear("stadia")} onCancelClear={props.onCancelClear} />
        <span className="text-[length:var(--text-xs)] text-[var(--muted)]">
          ایمیل تماس کاشی‌ها: {props.keys?.contactEmail ? <span dir="ltr">{props.keys.contactEmail}</span> : "تنظیم نشده"} — با routeflow secrets ست می‌شود.
        </span>
      </div>

      {/* Version line */}
      <p className="m-0 text-[length:var(--text-sm)] text-[var(--muted)]" role="status">
        {version ? `آخرین نسخهٔ موجود: ${version}` : "در حال یافتن آخرین نسخه…"}
        {anyDownloaded ? ` · ${downloaded.size} استان دانلود شده` : " · هنوز استانی دانلود نشده"}
      </p>

      {/* Province map — only for clustered (offline archive) providers */}
      {clustered ? (
        <div className="flex flex-col gap-[var(--space-1)]">
          <span className="text-[length:var(--text-sm)] text-[var(--muted)]">استان‌ها را روی نقشه انتخاب کنید</span>
          <ProvinceMap
            selected={selected}
            downloaded={downloaded}
            onToggle={props.onToggle}
            onSelectAll={props.onSelectAll}
            onClearAll={props.onClearAll}
          />
        </div>
      ) : (
        <p className="m-0 text-[length:var(--text-sm)] text-[var(--muted)]">
          این منبع آنلاین است و کاشی‌ها را زنده می‌دهد؛ نیازی به دانلود استان نیست.
        </p>
      )}

      {/* Progress */}
      {busy || phase ? (
        <div className="flex flex-col gap-[var(--space-1)]" role="status">
          <span className="text-[length:var(--text-sm)]">{PHASE_LABEL[phase ?? ""] ?? phase}</span>
          <div
            className="h-2 overflow-hidden rounded-full bg-surface-2"
            role="progressbar"
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="پیشرفت ساخت نقشه"
          >
            <div className="h-full rounded-full bg-[var(--accent)] transition-all" style={{ width: `${percent}%` }} />
          </div>
        </div>
      ) : null}

      {msg ? <p className="m-0 text-[length:var(--text-xs)] text-[var(--danger)]">{msg}</p> : null}

      <div className="flex flex-wrap gap-[var(--space-2)]">
        {clustered ? (
          <>
            <button type="button" disabled={busy} onClick={props.onBuild} className={`${BTN} bg-[var(--accent)] text-accent-ink`}>
              <Icon name="refresh" size="md" />
              {anyDownloaded ? "به‌روزرسانی نقشه" : "ساخت نقشه"}
            </button>
            <button type="button" disabled={busy} onClick={props.onRefreshSweep} className={BTN} title="استان‌های انتخاب‌نشده پاک می‌شوند">
              <Icon name="refresh" size="md" />
              به‌روزرسانی + پاک‌کردن انتخاب‌نشده‌ها
            </button>
          </>
        ) : null}
        {anyDownloaded ? (
          <a href="/api/admin/map/download" className={BTN}>
            <Icon name="download" size="md" />
            تهیهٔ نسخهٔ پشتیبان
          </a>
        ) : null}
      </div>
    </section>
  );
}


/** One masked key row: status chip, password draft, save/test/clear. Clear asks inline
 *  (no modal) so the card stays one surface; the typed value survives a failed save. */
function MapKeyRow({
  label, state, draft, busy, msg, confirming, onDraft, onSave, onClear, onTest, onAskClear, onCancelClear,
}: {
  label: string;
  state: MapKeyState | null;
  draft: string;
  busy: boolean;
  msg: string | null;
  confirming: boolean;
  onDraft: (v: string) => void;
  onSave: () => void;
  onClear: () => void;
  onTest: () => void;
  onAskClear: () => void;
  onCancelClear: () => void;
}) {
  const statusText = !state
    ? "در حال بارگذاری…"
    : state.source === "broken"
      ? "کلید ذخیره‌شده خوانا نیست — دوباره وارد کنید"
      : state.configured
        ? `تنظیم شده ••••${state.last4 ?? ""}${state.source === "env" ? " · از سرور" : " · از پنل"}`
        : "تنظیم نشده";
  const clearable = state?.source === "db" || state?.source === "broken";
  return (
    <div className="flex flex-col gap-[var(--space-1)]">
      <div className="flex flex-wrap items-center gap-[var(--space-2)]">
        <span className="text-[length:var(--text-sm)] text-[var(--muted)]">{label}</span>
        <span className="text-[length:var(--text-xs)]" role="status">{statusText}</span>
      </div>
      <div className="flex flex-wrap items-center gap-[var(--space-2)]">
        <input
          type="password"
          dir="ltr"
          autoComplete="off"
          value={draft}
          disabled={busy}
          onChange={(e) => onDraft(e.target.value)}
          placeholder="کلید جدید…"
          aria-label={`${label}: کلید جدید`}
          className="min-h-[44px] min-w-[12rem] flex-1 rounded-[var(--radius-md)] border border-[var(--border)] bg-surface px-[var(--space-3)] text-[length:var(--text-sm)]"
        />
        <button type="button" disabled={busy || !draft.trim()} onClick={onSave} className={`${BTN} bg-[var(--accent)] text-accent-ink`}>ثبت</button>
        <button type="button" disabled={busy} onClick={onTest} className={BTN}>آزمایش اتصال</button>
        {clearable && !confirming ? (
          <button type="button" disabled={busy} onClick={onAskClear} className={BTN}>حذف</button>
        ) : null}
      </div>
      {confirming ? (
        <div className="flex flex-wrap items-center gap-[var(--space-2)] text-[length:var(--text-sm)]">
          <span>کلید این سرویس حذف شود؟ (نسخهٔ سرور، اگر باشد، فعال می‌ماند)</span>
          <button type="button" disabled={busy} onClick={onClear} className={`${BTN} border-[var(--danger)] text-[var(--danger)]`}>بله، حذف</button>
          <button type="button" disabled={busy} onClick={onCancelClear} className={BTN}>انصراف</button>
        </div>
      ) : null}
      {msg ? <p className="m-0 text-[length:var(--text-xs)] text-[var(--muted)]" role="status">{msg}</p> : null}
    </div>
  );
}

/** The Iran province picker: an interactive SVG map (Preline regional-map pattern) with a
 *  checkbox-list fallback. Each province is a focusable region — hover/focus shows its name
 *  and downloaded state, Enter/Space or click toggles it. The downloaded styling is disk
 *  truth (status), never local guesswork. No WebGL or tile server is needed, so it works on
 *  every browser; when the inline shapes are missing the checkbox list takes over. */
function ProvinceMap({
  selected,
  downloaded,
  onToggle,
  onSelectAll,
  onClearAll,
}: {
  selected: Set<string>;
  downloaded: Set<string>;
  onToggle: (id: string) => void;
  onSelectAll: () => void;
  onClearAll: () => void;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const hasShapes = Object.keys(IRAN_PROVINCE_SHAPES).length > 0;
  const active = hover ? IRAN_PROVINCE_LIST.find((p) => p.id === hover) : null;

  const controls = (
    <div className="flex flex-wrap gap-[var(--space-2)] text-[length:var(--text-xs)]">
      <button type="button" onClick={onSelectAll} className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] border border-[var(--border)] px-[var(--space-2)] py-1 text-[var(--muted)]">
        <Icon name="check" size="sm" /> انتخاب همه
      </button>
      <button type="button" onClick={onClearAll} className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] border border-[var(--border)] px-[var(--space-2)] py-1 text-[var(--muted)]">
        <Icon name="x" size="sm" /> پاک‌کردن همه
      </button>
      <span className="self-center text-[var(--muted)]">{selected.size} استان انتخاب شده</span>
    </div>
  );

  const selectedList = selected.size > 0 ? (
    <div className="flex flex-wrap gap-[var(--space-1)] text-[length:var(--text-xs)]" aria-label="استان‌های انتخاب‌شده">
      {IRAN_PROVINCE_LIST.filter((p) => selected.has(p.id)).map((p) => (
        <span key={p.id} className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] bg-[var(--accent)] px-[var(--space-2)] py-1 text-accent-ink">
          {p.fa}
          {downloaded.has(p.id) ? <Icon name="check" size="sm" /> : null}
        </span>
      ))}
    </div>
  ) : null;

  const legend = (
    <div className="flex flex-wrap gap-[var(--space-3)] text-[length:var(--text-xs)] text-[var(--muted)]">
      <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm border border-[var(--border)]" /> دانلود نشده</span>
      <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm bg-[var(--accent)]" /> دانلود شده</span>
      <span className="inline-flex items-center gap-1"><span className="inline-block h-3 w-3 rounded-sm border-2 border-[var(--accent)]" /> انتخاب‌شده</span>
    </div>
  );

  // Fallback: a plain checkbox list, used when the inline map cannot render.
  if (!hasShapes) {
    return (
      <div className="flex flex-col gap-[var(--space-2)]">
        {controls}
        {selectedList}
        <div className="grid max-h-64 grid-cols-2 gap-[var(--space-1)] overflow-y-auto sm:grid-cols-3">
          {IRAN_PROVINCE_LIST.map((p) => {
            const isSel = selected.has(p.id);
            const isDown = downloaded.has(p.id);
            return (
              <label
                key={p.id}
                className={`inline-flex min-h-[44px] cursor-pointer items-center justify-between gap-1 rounded-[var(--radius-sm)] border px-[var(--space-2)] text-[length:var(--text-sm)] ${
                  isDown ? "border-transparent bg-[var(--accent)] text-accent-ink" : "border-[var(--border)] text-[var(--muted)]"
                } ${isSel ? "ring-2 ring-[var(--accent)]" : ""}`}
              >
                <span>{p.fa}</span>
                <input type="checkbox" className="sr-only" checked={isSel} onChange={() => onToggle(p.id)} />
                {isDown ? <Icon name="check" size="sm" /> : null}
              </label>
            );
          })}
        </div>
        {legend}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-[var(--space-2)]">
      {controls}
      {selectedList}
      <div className="relative mx-auto w-full max-w-md">
        <svg
          viewBox={`0 0 ${IRAN_SHAPE_VIEWBOX} ${IRAN_SHAPE_VIEWBOX}`}
          className="h-auto w-full"
          role="group"
          aria-label="نقشهٔ استان‌های ایران"
        >
          {IRAN_PROVINCE_LIST.map((p) => {
            const d = IRAN_PROVINCE_SHAPES[p.id];
            if (!d) return null;
            const isSel = selected.has(p.id);
            const isDown = downloaded.has(p.id);
            return (
              <path
                key={p.id}
                d={d}
                tabIndex={0}
                role="button"
                aria-pressed={isSel}
                aria-label={`${p.fa}${isDown ? "، دانلود شده" : ""}`}
                onMouseEnter={() => setHover(p.id)}
                onMouseLeave={() => setHover((h) => (h === p.id ? null : h))}
                onFocus={() => setHover(p.id)}
                onBlur={() => setHover((h) => (h === p.id ? null : h))}
                onClick={() => onToggle(p.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onToggle(p.id);
                  }
                }}
                className={`cursor-pointer outline-none transition-colors ${
                  isDown ? "fill-[var(--accent)]" : "fill-[var(--surface-2)]"
                } ${isSel ? "stroke-[var(--accent)]" : "stroke-[var(--border)]"}`}
                strokeWidth={isSel ? 6 : 2}
                style={{ vectorEffect: "non-scaling-stroke" }}
              />
            );
          })}
        </svg>
        {active ? (
          <div className="pointer-events-none absolute left-2 top-2 rounded-[var(--radius-sm)] bg-[var(--surface)] px-[var(--space-2)] py-1 text-[length:var(--text-xs)] shadow">
            <span className="font-medium">{active.fa}</span>
            <span className="text-[var(--muted)]">{downloaded.has(active.id) ? " · دانلود شده" : " · دانلود نشده"}</span>
          </div>
        ) : null}
      </div>
      {legend}
    </div>
  );
}