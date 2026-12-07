"use client";

import { useCallback, useState } from "react";
import { useToast } from "@/components/ToastProvider";
import { friendlyError } from "@/lib/userMessage";

/** The map-keys panel state for BasemapCard: masked status per slot plus draft/save/clear/
 *  test actions, split out of the container so it stays under the architecture function-length
 *  limit. Typed key material lives only here, only until a save succeeds; never prefilled.
 *  Spec: docs/specs/map-api-keys-panel.md. */

export type MapKeySlot = "protomaps" | "stadia";

export interface MapKeyState {
  configured: boolean;
  source: "db" | "env" | "broken" | "none";
  last4: string | null;
  updatedBy: number | null;
  updatedAt: string | null;
}
export interface KeysInfo {
  keys: Record<MapKeySlot, MapKeyState>;
  contactEmail: string | null;
}

export function useMapKeys() {
  const toast = useToast();
  const [keys, setKeys] = useState<KeysInfo | null>(null);
  const [keyDrafts, setKeyDrafts] = useState<Record<MapKeySlot, string>>({ protomaps: "", stadia: "" });
  const [keyBusy, setKeyBusy] = useState<MapKeySlot | null>(null);
  const [keyMsg, setKeyMsg] = useState<Partial<Record<MapKeySlot, string>>>({});
  const [confirmClear, setConfirmClear] = useState<MapKeySlot | null>(null);

  const loadKeys = useCallback(async () => {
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

  return {
    keys, keyDrafts, keyBusy, keyMsg, confirmClear,
    loadKeys,
    onKeyDraft: (slot: MapKeySlot, v: string) => setKeyDrafts((d) => ({ ...d, [slot]: v })),
    onSaveKey: (slot: MapKeySlot) => void saveKey(slot),
    onClearKey: (slot: MapKeySlot) => void clearKey(slot),
    onTestKey: (slot: MapKeySlot) => void testKey(slot),
    onAskClear: (slot: MapKeySlot) => setConfirmClear(slot),
    onCancelClear: () => setConfirmClear(null),
  };
}
