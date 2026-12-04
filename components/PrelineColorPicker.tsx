"use client";

import { useEffect, useState } from "react";
import { Button } from "@heroui/react";
import BottomSheet from "@/components/mobile/BottomSheet";
import { Icon } from "@/components/meridian/Icon";
import { applyPrelineColor, DEFAULT_PRELINE_COLOR, PRELINE_COLORS, isPrelineColor, type PrelineColor } from "@/lib/prelineColors";
import { invalidatePrefs, PREFS_CHANGED_EVENT, prefsOnce } from "@/lib/prefsOnce";

type Personal = PrelineColor | "company";

export default function PrelineColorPicker() {
  const [company, setCompany] = useState<PrelineColor>(DEFAULT_PRELINE_COLOR);
  const [open, setOpen] = useState(false);
  const [personal, setPersonal] = useState<Personal>("company");
  const [owner, setOwner] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    let generation = 0;
    const refresh = () => {
      const current = ++generation;
      void prefsOnce().then(({ status, data }) => {
      if (!active || current !== generation) return;
      if (status < 200 || status >= 300 || !data?.ok) { setError("رنگ‌ها بارگذاری نشدند؛ صفحه را دوباره باز کنید."); return; }
      const prefs = data.prefs as { preline_color?: unknown } | undefined;
      setPersonal(isPrelineColor(prefs?.preline_color) ? prefs.preline_color : "company");
      setCompany(isPrelineColor(data.prelineColor) ? data.prelineColor : DEFAULT_PRELINE_COLOR);
      setOwner(data.canSetCompanyColor === true);
      setError("");
      setReady(true);
      }).catch(() => { if (active && current === generation) setError("رنگ‌ها بارگذاری نشدند؛ اتصال را بررسی کنید."); });
    };
    const onChange = () => { setReady(false); setOwner(false); refresh(); };
    refresh();
    window.addEventListener(PREFS_CHANGED_EVENT, onChange);
    return () => { active = false; window.removeEventListener(PREFS_CHANGED_EVENT, onChange); };
  }, []);

  async function save(color: Personal, scope: "personal" | "company") {
    if (busy) return;
    setBusy(true); setError("");
    const response = await fetch(scope === "company" ? "/api/admin/preline-color" : "/api/prefs", {
      method: scope === "company" ? "PUT" : "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(scope === "company" ? { color } : { preline_color: color }),
    }).catch(() => null);
    setBusy(false);
    if (!response?.ok) { setError("رنگ ذخیره نشد؛ اتصال را بررسی و دوباره تلاش کنید."); return; }
    const nextCompany = scope === "company" && color !== "company" ? color : company;
    const nextPersonal = scope === "personal" ? color : personal;
    setCompany(nextCompany); setPersonal(nextPersonal);
    applyPrelineColor(nextPersonal === "company" ? nextCompany : nextPersonal);
    invalidatePrefs();
  }

  const choices = (scope: "personal" | "company", value: Personal) => <div className="flex flex-wrap gap-2">
    {scope === "personal" && <button type="button" className="btn ghost touch" disabled={!ready || busy} aria-pressed={value === "company"} onClick={() => void save("company", scope)}><Icon name="building" size="sm" />پیش‌فرض شرکت</button>}
    {PRELINE_COLORS.map((color) => <button key={color.id} type="button" className="btn ghost touch" disabled={!ready || busy} aria-pressed={value === color.id} onClick={() => void save(color.id, scope)}>
      <span aria-hidden="true" className="size-4 rounded-full border border-border" style={{ backgroundColor: color.swatch }} />{color.label}{value === color.id && <Icon name="check" size="sm" />}
    </button>)}
  </div>;
  return <><Button isIconOnly variant="ghost" className="touch" aria-label="انتخاب رنگ ظاهر" aria-haspopup="dialog" aria-expanded={open} onPress={() => setOpen(true)}><span aria-hidden="true" className="grid size-6 place-items-center rounded-full bg-accent text-accent-ink"><Icon name="palette" size="sm" /></span></Button>
    {open && <BottomSheet open title="انتخاب رنگ ظاهر" closeLabel="بستن انتخاب رنگ" onClose={() => setOpen(false)}>
      <p>رنگ من</p>{choices("personal", personal)}
      {owner && <><p className="mt-3">رنگ پیش‌فرض شرکت</p>{choices("company", company)}</>}
      {busy && <p role="status">در حال ذخیرهٔ رنگ…</p>}{error && <p role="alert">{error}</p>}
    </BottomSheet>}
  </>;
}
