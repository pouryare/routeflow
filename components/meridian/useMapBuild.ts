"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/ToastProvider";
import { friendlyError } from "@/lib/userMessage";
import { IRAN_PROVINCES } from "@/lib/iranProvinces";

/** The basemap build/refresh actions for BasemapCard: province selection, the streaming
 *  build requests, and progress state, split out of the container so it stays under the
 *  architecture function-length limit. The status fetch is shared: this hook owns it and
 *  exposes load() for the settings save, while the container only renders. */

export interface ProvinceInfo {
  id: string;
  fa: string;
  name: string;
  version: string | null;
  size: number | null;
}
export interface ProviderInfo {
  id: string;
  label: string;
  kind: "online" | "offline";
  clustered: boolean;
  tileTemplate: string;
  available: boolean;
}
export interface StatusInfo {
  provider: string;
  providers: ProviderInfo[];
  latestVersion: string | null;
  offlineVersion?: string | null;
  provinces: ProvinceInfo[];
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

const IRAN_PROVINCE_IDS = IRAN_PROVINCES.map((p) => p.id);

export function useMapBuild() {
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
  const abort = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/map/status").catch(() => null);
    const j = (await res?.json().catch(() => ({}))) as StatusInfo | undefined;
    if (res?.ok && j) {
      setStatus(j);
      setVersion(j.latestVersion);
    }
  }, []);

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

  // One driver for both streaming actions (build, refresh+sweep): resets progress state,
  // runs the stream forwarding phase/percent/version (+swept count) lines, then settles
  // state the same way for both. Per-action done/error wording stays with the caller via
  // onLine; a stream failure without an error line still shows the action's fallback.
  async function runBuildAction(opts: {
    url: string;
    body: unknown;
    fallbackError: string;
    successToast: string;
    onLine: (line: BuildLine & { swept?: number }, swept: () => number) => void;
  }) {
    setBusy(true);
    setMsg(null);
    setPhase("resolve");
    setPercent(0);
    let swept = 0;
    abort.current = new AbortController();
    const ok = await runBuildStream(opts.url, opts.body, abort.current.signal, (line) => {
      if (line.phase) setPhase(line.phase);
      if (typeof line.percent === "number") setPercent(line.percent);
      if (line.version) setVersion(line.version);
      if (typeof line.swept === "number") swept = line.swept;
      opts.onLine(line, () => swept);
    });
    setBusy(false);
    setPhase(null);
    // Only a successful action refreshes the route; a failed one keeps the error message
    // and the user's selection intact instead of firing a misleading success toast.
    if (ok) {
      toast(opts.successToast, "success");
      await load();
      router.refresh();
    } else if (!msg) {
      setMsg(friendlyError(null, opts.fallbackError));
    }
  }

  async function build() {
    if (selected.size === 0) return setMsg("اول یک یا چند استان را روی نقشه انتخاب کنید.");
    await runBuildAction({
      url: "/api/admin/map/build",
      body: { provinces: [...selected] },
      fallbackError: "ساخت نقشه ناموفق بود",
      successToast: "نقشه ساخته شد",
      onLine: (line) => {
        if (line.phase === "done" && line.upToDate) setMsg(`این استان‌ها به‌روز هستند (نسخهٔ ${line.version}).`);
        if (line.phase === "done" && !line.upToDate) setMsg("نقشه ساخته شد؛ برای استفاده، سرویس routeflow را ری‌استارت کنید.");
        if (line.phase === "error") setMsg(friendlyError(line.error, "ساخت نقشه ناموفق بود"));
      },
    });
  }

  // Rebuild the offline archive for the selected provinces AND sweep the tiles of every
  // deselected province, so the on-disk set matches the selection exactly.
  async function refreshWithSweep() {
    await runBuildAction({
      url: "/api/admin/map/refresh",
      body: { keep: [...selected] },
      fallbackError: "به‌روزرسانی ناموفق بود",
      successToast: "منبع آفلاین به‌روز شد",
      onLine: (line, sweptNow) => {
        if (line.phase === "done") {
          const swept = sweptNow();
          setMsg(`منبع آفلاین به‌روز شد${swept ? ` · ${swept} استان پاک شد` : ""}؛ برای استفاده سرویس routeflow را ری‌استارت کنید.`);
        }
        if (line.phase === "error") setMsg(friendlyError(line.error, "به‌روزرسانی ناموفق بود"));
      },
    });
  }

  return {
    status, selected, busy, phase, percent, msg, version, load,
    onToggle: toggle,
    onSelectAll: () => setSelected(new Set(IRAN_PROVINCE_IDS)),
    onClearAll: () => setSelected(new Set()),
    onSaveProvider: (id: string) => void saveProvider(id),
    onBuild: () => void build(),
    onRefreshSweep: () => void refreshWithSweep(),
  };
}
