"use client";

import { useState, type FormEvent } from "react";
import { Icon } from "@/components/meridian/Icon";
import SectionHead from "@/components/meridian/SectionHead";
import ToggleSwitch from "@/components/ToggleSwitch";
import { DEFAULT_INTEGRATION_KEY_DAYS, MAX_INTEGRATION_KEY_DAYS, INTEGRATION_SCOPES, type IntegrationScope } from "@/lib/integrationScopes";
import type { IntegrationKeySummary } from "@/lib/repo/integrationKeys";
import { faJalaliDate } from "@/lib/jalali";

export default function IntegrationKeysPanel({ owner = false, initialEnabled, initialKeys, scopes = [], mcpUrl }: {
  owner?: boolean; initialEnabled: boolean; initialKeys: IntegrationKeySummary[]; scopes?: IntegrationScope[]; mcpUrl?: string | null;
}) {
  const [enabled, setEnabled] = useState(initialEnabled);
  const [keys, setKeys] = useState(initialKeys);
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<IntegrationScope[]>([]);
  const [days, setDays] = useState(String(DEFAULT_INTEGRATION_KEY_DAYS));
  const [secret, setSecret] = useState<{ key: string; expiresAt: string } | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const url = owner ? "/api/admin/api-keys" : "/api/me/api-keys";

  async function update(method: string, body: object) {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (typeof data.key === "string") {
        setSecret({ key: data.key, expiresAt: data.expiresAt });
        setName("");
        setSelected([]);
      }
      if (typeof data.enabled === "boolean") setEnabled(data.enabled);
      if ("id" in body && !("key" in data)) setKeys(current => current.filter(key => key.id !== body.id));
      if ("key" in data) {
        const updated = await fetch(url, { cache: "no-store" });
        if (updated.ok) setKeys((await updated.json()).keys);
      }
      setMessage("تغییر ذخیره شد");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "تغییر ذخیره نشد");
    } finally {
      setBusy(false);
    }
  }

  async function copyMcpUrl() {
    if (!mcpUrl) return;
    try {
      await navigator.clipboard.writeText(mcpUrl);
      setMessage("نشانی اتصال کپی شد");
    } catch {
      setMessage("نشانی را انتخاب و کپی کنید");
    }
  }

  function issue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void update("POST", { action: "issue", name, scopes: selected, expiresInDays: Number(days) });
  }

  return <section className="card mb-3 grid gap-3 p-3">
    <SectionHead title={owner ? "دسترسی API شرکت" : "کلیدهای API من"} />
    {owner && <div className="flex items-center gap-2">
      <ToggleSwitch on={enabled} onChange={() => void update("PUT", { enabled: !enabled })} label="دسترسی API شرکت" disabled={busy} />
      <span>دسترسی API شرکت</span>
    </div>}
    {!owner && enabled && mcpUrl && <div className="grid gap-2">
      <SectionHead as="h3" title="اتصال دستیار هوش مصنوعی" />
      <p className="m-0">این نشانی را در اتصال‌دهندهٔ دستیار وارد کنید و با حساب RouteFlow شرکت وارد شوید.</p>
      <code dir="ltr" className="select-all break-all">{mcpUrl}</code>
      <button type="button" className="btn touch justify-self-start" onClick={() => void copyMcpUrl()}>
        <Icon name="copy" /> کپی نشانی اتصال
      </button>
    </div>}
    {!owner && (enabled ? <form onSubmit={issue} className="grid gap-2">
      <label className="grid gap-1">نام کلید<input value={name} maxLength={80} onChange={event => setName(event.target.value)} required /></label>
      <label className="grid gap-1">مدت اعتبار (روز)
        <input type="number" inputMode="numeric" min={1} max={MAX_INTEGRATION_KEY_DAYS} required
          value={days} onChange={event => setDays(event.target.value)} />
      </label>
      <fieldset className="grid gap-1" disabled={busy}>
        <legend>دسترسی‌های کلید</legend>
        {scopes.map(scope => <label className="flex min-h-11 items-center gap-2" key={scope}>
          <input type="checkbox" checked={selected.includes(scope)} onChange={event => {
            setSelected(current => event.target.checked ? [...current, scope] : current.filter(value => value !== scope));
          }} />
          {INTEGRATION_SCOPES[scope]}
        </label>)}
      </fieldset>
      <button type="submit" className="btn primary touch justify-self-start" disabled={busy || !name.trim() || !selected.length}>
        <Icon name="plus" /> ساخت کلید API
      </button>
    </form> : <p>دسترسی API شرکت خاموش است.</p>)}
    {secret && <div className="grid gap-2">
      <p>کلید فقط همین بار نمایش داده می‌شود. تاریخ انقضا {faJalaliDate(secret.expiresAt)}.</p>
      <code dir="ltr" className="select-all break-all">{secret.key}</code>
      <button type="button" className="btn touch justify-self-start" onClick={() => setSecret(null)}>
        <Icon name="x" /> بستن نمایش کلید
      </button>
    </div>}
    {keys.length > 0 && <ul className="grid gap-2">
      {keys.map(key => <li key={key.id} className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
        <div>
          <p className="m-0">{key.name}{owner && ` · ${key.username}`}</p>
          <p className="m-0">{key.scopes.map(scope => INTEGRATION_SCOPES[scope]).join("، ")}</p>
          <p className="m-0">انقضا {faJalaliDate(key.expires_at)}{key.last_used_at && ` · آخرین استفاده ${faJalaliDate(key.last_used_at)}`}</p>
        </div>
        <button type="button" className="btn touch" disabled={busy}
          onClick={() => void update("POST", { action: "revoke", id: key.id })}>
          <Icon name="x" /> لغو کلید API
        </button>
      </li>)}
    </ul>}
    <p role="status" className="m-0">{message}</p>
  </section>;
}
