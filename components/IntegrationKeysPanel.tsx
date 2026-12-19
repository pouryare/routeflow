"use client";

import { useBusinessFormDraft } from "@/lib/useFormDraft";

import { useState, type FormEvent } from "react";
import { Icon } from "@/components/meridian/Icon";
import SectionHead from "@/components/meridian/SectionHead";
import ToggleSwitch from "@/components/ToggleSwitch";
import { DEFAULT_INTEGRATION_KEY_DAYS, MAX_INTEGRATION_KEY_DAYS, INTEGRATION_SCOPES, PERMANENT_DELETE_SCOPE, type IntegrationScope } from "@/lib/integrationScopes";
import type { IntegrationKeySummary } from "@/lib/repo/integrationKeys";
import { faJalaliDate } from "@/lib/jalali";

const DURATIONS = [30, 60, 180, 365] as const;

export default function IntegrationKeysPanel({ owner = false, initialEnabled, initialKeys, scopes = [], mcpUrl }: {
  owner?: boolean; initialEnabled: boolean; initialKeys: IntegrationKeySummary[]; scopes?: IntegrationScope[]; mcpUrl?: string | null;
}) {
  const [enabled, setEnabled] = useState(initialEnabled);
  const [keys, setKeys] = useState(initialKeys);
  const issueDraft = useBusinessFormDraft("integration-key-settings.v1", "new", () => ({
    name: "", scopes: [] as IntegrationScope[], duration: DEFAULT_INTEGRATION_KEY_DAYS as number | "custom", customDays: "",
  }));
  const [name, setName] = issueDraft.field("name");
  const [selected, setSelected] = issueDraft.field("scopes");
  const [openedAt] = useState(() => Date.now());
  const [duration, setDuration] = issueDraft.field("duration");
  const [customDays, setCustomDays] = issueDraft.field("customDays");
  const [manualCopy, setManualCopy] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [secret, setSecret] = useState<{ key: string; expiresAt: string } | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const days = duration === "custom" ? Number(customDays) : duration;
  const validDuration = Number.isInteger(days) && days >= 1 && days <= MAX_INTEGRATION_KEY_DAYS;
  const expiryPreview = validDuration ? faJalaliDate(new Date(openedAt+days*86_400_000).toISOString()) : null;
  const canIssue = !busy && enabled && !!name.trim() && selected.length > 0 && validDuration;
  const regularScopes = scopes.filter(scope => scope !== PERMANENT_DELETE_SCOPE);
  const url = owner ? "/api/admin/api-keys" : "/api/me/api-keys";

  async function update(method: string, body: object) {
    const revision = issueDraft.revision();
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (typeof data.key === "string") {
        setManualCopy(false);
        setSecret({ key: data.key, expiresAt: data.expiresAt });
        issueDraft.clearSubmitted(revision);
      }
      if (typeof data.enabled === "boolean") setEnabled(data.enabled);
      if ("action" in body && body.action === "revoke" && "id" in body) {
        setKeys(current => current.filter(key => key.id !== body.id));
      }
      if ("key" in data || ("action" in body && body.action === "rename")) {
        setRenaming(null);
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

  async function copyKey() {
    if (!secret) return;
    try {
      await navigator.clipboard.writeText(secret.key);
      setManualCopy(false);
      setMessage("کلید API کپی شد");
    } catch {
      setManualCopy(true);
      setMessage("کلید را از فیلد انتخاب و کپی کنید");
    }
  }

  function chooseScope(scope: IntegrationScope, checked: boolean) {
    setSelected(current => checked ? [...current, scope] : current.filter(value => value !== scope));
  }

  function issue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canIssue) return;
    void update("POST", { action: "issue", name: name.trim(), scopes: selected, expiresInDays: days });
  }

  return <section className="card mb-3 grid gap-3 p-3">
    <SectionHead title={owner ? "دسترسی API شرکت" : "کلیدهای API من"} />
    {owner && <div className="flex items-center gap-2">
      <ToggleSwitch on={enabled} onChange={() => void update("PUT", { enabled: !enabled })} label="دسترسی API شرکت" disabled={busy} />
      <span>دسترسی API شرکت</span>
    </div>}
    {!owner && enabled && mcpUrl && <McpConnection url={mcpUrl} onMessage={setMessage} />}
    {!owner && (enabled ? <form onSubmit={issue} className="grid gap-2">
      <label className="grid gap-1">نام کلید<input value={name} maxLength={80} onChange={event => setName(event.target.value)} required /></label>
      <KeyAccessFields {...{ busy,duration,setDuration,customDays,setCustomDays,expiryPreview,scopes,regularScopes,selected,setSelected,chooseScope }} />
      <button type="submit" className="btn primary touch justify-self-start" disabled={!canIssue}>
        <Icon name="plus" /> ساخت کلید API
      </button>
    </form> : <p>دسترسی API شرکت خاموش است.</p>)}
    {secret && <div className="grid gap-2">
      <p>کلید فقط همین بار نمایش داده می‌شود. تاریخ انقضا {faJalaliDate(secret.expiresAt)}.</p>
      {manualCopy
        ? <input dir="ltr" className="select-all w-full" aria-label="کلید API" readOnly value={secret.key}
            onFocus={event => event.target.select()} />
        : <code dir="ltr" className="break-all">{secret.key}</code>}
      <button type="button" className="btn touch justify-self-start" onClick={() => void copyKey()}>
        <Icon name="copy" /> کپی کلید API
      </button>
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
        <div className="flex flex-wrap gap-2">
          {!owner && <button type="button" className="btn touch" disabled={busy}
            onClick={() => setRenaming({ id:key.id,name:key.name })}><Icon name="edit" /> تغییر نام کلید</button>}
          {!owner && <button type="button" className="btn touch" disabled={busy}
            onClick={() => void update("POST", { action:"rotate",id:key.id })}><Icon name="refresh" /> جایگزینی و لغو کلید قبلی</button>}
          <button type="button" className="btn touch" disabled={busy}
            onClick={() => void update("POST", { action: "revoke", id: key.id })}><Icon name="x" /> لغو کلید API</button>
        </div>
        {renaming?.id === key.id && <form className="grid w-full gap-2" onSubmit={event => {
          event.preventDefault();
          if (renaming.name.trim()) void update("POST", { action:"rename",id:key.id,name:renaming.name });
        }}>
          <label className="grid gap-1">نام جدید کلید
            <input required maxLength={80} value={renaming.name}
              onChange={event => setRenaming({id:key.id,name:event.target.value})} />
          </label>
          <button type="submit" className="btn touch justify-self-start" disabled={busy || !renaming.name.trim()}>
            <Icon name="save" /> ذخیرهٔ نام
          </button>
        </form>}
      </li>)}
    </ul>}
    <p role="status" className="m-0">{message}</p>
  </section>;
}


function KeyAccessFields({ busy, duration, setDuration, customDays, setCustomDays, expiryPreview, scopes, regularScopes, selected, setSelected, chooseScope }: {
  busy: boolean;
  duration: number | "custom";
  setDuration: (duration: number | "custom") => void;
  customDays: string;
  setCustomDays: (days: string) => void;
  expiryPreview: string | null;
  scopes: IntegrationScope[];
  regularScopes: IntegrationScope[];
  selected: IntegrationScope[];
  setSelected: (scopes: IntegrationScope[]) => void;
  chooseScope: (scope: IntegrationScope, checked: boolean) => void;
}) {
  return <>
    <fieldset className="grid gap-1" disabled={busy}>
      <legend>مدت اعتبار</legend>
      <div className="flex flex-wrap gap-2">
        {DURATIONS.map(value => <button type="button" key={value} className={`btn touch ${duration === value ? "primary" : ""}`}
          aria-pressed={duration === value} onClick={() => setDuration(value)}><Icon name="clock" /> {value.toLocaleString("fa-IR")} روز</button>)}
        <button type="button" className={`btn touch ${duration === "custom" ? "primary" : ""}`}
          aria-pressed={duration === "custom"} onClick={() => setDuration("custom")}><Icon name="edit" /> مدت دلخواه</button>
      </div>
      {expiryPreview && <p className="m-0">تاریخ انقضا {expiryPreview}</p>}
      {duration === "custom" && <label className="grid gap-1">تعداد روز از ۱ تا ۳۶۵
        <input type="number" inputMode="numeric" min={1} max={MAX_INTEGRATION_KEY_DAYS} step={1} required
          value={customDays} onChange={event => setCustomDays(event.target.value)} />
      </label>}
    </fieldset>
    <fieldset className="grid gap-1" disabled={busy}>
      <legend>دسترسی‌های کلید · {selected.length.toLocaleString("fa-IR")} از {scopes.length.toLocaleString("fa-IR")}</legend>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn touch" onClick={() => setSelected(regularScopes)}><Icon name="check" /> انتخاب همهٔ دسترسی‌های عادی</button>
        <button type="button" className="btn touch" onClick={() => setSelected([])}><Icon name="x" /> پاک کردن انتخاب‌ها</button>
      </div>
      {regularScopes.map(scope => <label className="flex min-h-11 items-center gap-2" key={scope}>
        <input type="checkbox" checked={selected.includes(scope)} onChange={event => chooseScope(scope, event.target.checked)} />
        {INTEGRATION_SCOPES[scope]}
      </label>)}
      {scopes.includes(PERMANENT_DELETE_SCOPE) && <div>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={selected.includes(PERMANENT_DELETE_SCOPE)}
            onChange={event => chooseScope(PERMANENT_DELETE_SCOPE, event.target.checked)} />
          حذف همیشگی رکوردها · فقط مالک
        </label>
        <p className="m-0">حذف همیشگی برگشت‌ناپذیر است و تأیید جداگانه می‌خواهد.</p>
      </div>}
    </fieldset>
  </>;
}


function McpConnection({ url, onMessage }: { url: string; onMessage: (message: string) => void }) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      onMessage("نشانی اتصال کپی شد");
    } catch {
      onMessage("نشانی را انتخاب و کپی کنید");
    }
  }
  return <div className="grid gap-2">
    <SectionHead as="h3" title="اتصال دستیار هوش مصنوعی" />
    <p className="m-0">این نشانی را در اتصال‌دهندهٔ دستیار وارد کنید و با حساب RouteFlow شرکت وارد شوید.</p>
    <code dir="ltr" className="select-all break-all">{url}</code>
    <button type="button" className="btn touch justify-self-start" onClick={() => void copy()}>
      <Icon name="copy" /> کپی نشانی اتصال
    </button>
  </div>;
}
