"use client";

import { FieldInput } from "@/components/FieldInput";
import { AnswerButton, GoButton } from "@/components/tapflow/Answer";
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { Icon } from "@/components/meridian/Icon";
import type { CustomStepApi } from "@/components/tapflow/TapFlow";
import { useToast } from "@/components/ToastProvider";
import { basicsOf, linkOf, pinOf } from "@/lib/crm/flows/addLead";
import { FOOD_APP_SOURCES, faDigits } from "@/lib/crm/vocab";
import { normPhone, sanitizePhoneInput } from "@/lib/crm/phone";
import { phoneHint } from "@/lib/fieldShape";
import FieldShapeHint from "@/components/FieldShapeHint";
import type { DupMatch } from "@/lib/repo/crm/dedupe";

/** Name + phone, with the duplicate check running as the rep types (spec D7).
 *  Phone UX: letters/other symbols are removed as they are typed or pasted, the red error
 *  waits for blur so an unfinished number is never flagged mid-entry, and Continue stays
 *  disabled until the duplicate check for the CURRENT input resolves — a failed lookup
 *  shows a retry card instead of silently passing. */
type BasicsInput = { name: string; phones: string[]; instagram: string; branchOf: number | null };

export default function BasicsStep({ api, prefillPhone, input, setInput, onOpenExisting, onRequested }: {
  api: CustomStepApi; prefillPhone?: string | null; input?: BasicsInput | null;
  setInput?: Dispatch<SetStateAction<BasicsInput | null>>; onOpenExisting: (id: number) => void; onRequested: () => void;
}) {
  const toast = useToast();
  const prior = basicsOf(api.state.values);
  const link = linkOf(api.state.values);
  const pin = pinOf(api.state.values);
  const lat = pin?.lat ?? null;
  const lng = pin?.lng ?? null;
  const fallback: BasicsInput = {
    name: prior?.name ?? link?.name ?? "",
    phones: [prior?.phone ?? prefillPhone ?? "", ...(prior?.extraPhones ?? [])],
    instagram: prior?.instagram ?? (link && /instagram\.com\//.test(link.maps_url) ? link.maps_url : ""),
    branchOf: prior?.branch_of ?? null,
  };
  const [local,setLocal] = useState<BasicsInput | null>(null);
  const { name, phones, instagram, branchOf } = (setInput ? input : local) ?? fallback;
  const updateInput = setInput ?? setLocal;
  const setName = (name: string) => updateInput(previous => ({ ...(previous ?? fallback), name }));
  const setPhones = (update: (phones: string[]) => string[]) => updateInput(previous => {
    const base = previous ?? fallback;
    return { ...base, phones: update(base.phones) };
  });
  const setInstagram = (instagram: string) => updateInput(previous => ({ ...(previous ?? fallback), instagram }));
  const setBranchOf = (branchOf: number | null) => updateInput(previous => ({ ...(previous ?? fallback), branchOf }));
  const [touched, setTouched] = useState<number[]>([]);
  const updatePhone = (index: number, value: string) => {
    setPhones((previous) => previous.map((phone, i) => i === index ? sanitizePhoneInput(value) : phone));
    setBranchOf(null);
  };
  const { shown, checkPending, checkFailedShown, retry } = useDuplicateCheck({ name, phones, instagram, lat, lng });
  const phoneHits = shown.filter((m) => m.kind === "phone" || m.kind === "instagram");
  const nameHits = shown.filter((m) => m.kind === "name");
  const matchKey = (match: DupMatch) => match.phone ?? match.kind;
  const accepted = new Set(phoneHits.filter((match) => match.reachable && match.id === branchOf).map(matchKey));
  const branchOk = phoneHits.length > 0 && phoneHits.every((match) => accepted.has(matchKey(match)));
  const invalid = phones.some((phone) => !!phone.trim() && !normPhone(phone));
  const blocked = (phoneHits.length > 0 && !branchOk) || invalid || checkPending || checkFailedShown;
  const request = async (phone: string | undefined) => {
    if (!phone) return;
    const res = await fetch("/api/crm/reassign-request", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phone }) });
    toast(res.ok ? "درخواست واگذاری برای مدیرتان فرستاده شد" : "درخواست فرستاده نشد", res.ok ? "success" : "error");
    if (res.ok) onRequested();
  };
  const clearMatch = (match: DupMatch) => {
    if (match.kind === "phone") setPhones((previous) => previous.map((phone) => normPhone(phone) === match.phone ? "" : phone));
    else setInstagram("");
    setBranchOf(null);
  };
  const foodApp = api.state.acc.source ? FOOD_APP_SOURCES.has(api.state.acc.source) : false;

  return (
    <>
      <FieldInput  value={name} onChange={(e) => setName(e.target.value)} placeholder="نام کسب‌وکار" aria-label="نام کسب‌وکار" autoFocus={!name} />
      {phones.map((phone, index) => {
        const showError = touched.includes(index) && !!phone.trim() && !normPhone(phone);
        const label = index === 0 ? "تلفن" : `تلفن ${faDigits(String(index + 1))}`;
        const errorId = `lead-phone-error-${index}`;
        return (
          <div key={index}>
            <FieldInput className="ltr" value={phone}
              onChange={(e) => updatePhone(index, e.target.value)}
              onBlur={() => setTouched((previous) => previous.includes(index) ? previous : [...previous, index])}
              placeholder={foodApp && index === 0 ? "تلفن (اگر دارید)" : "0912 ___ ____"} aria-label={label} type="tel" inputMode="tel"
              aria-invalid={showError} aria-describedby={showError ? errorId : undefined} />
            {showError ? <p id={errorId} role="alert" className="tf-error">شماره تلفن معتبر وارد کنید؛ فقط رقم و پیش‌شمارهٔ ایران مجاز است.</p> : <FieldShapeHint hint={phoneHint(phone)} />}
          </div>
        );
      })}
      <AnswerButton icon="plus" onPress={() => setPhones((previous) => [...previous, ""])}>افزودن شماره</AnswerButton>
      <FieldInput className="ltr" value={instagram} onChange={(e) => { setInstagram(e.target.value); setBranchOf(null); }} placeholder="اینستاگرام: ‎@page (اختیاری)" aria-label="صفحهٔ اینستاگرام" inputMode="url" autoCapitalize="none" />
      {checkFailedShown ? (
        <div className="tf-card block">
          <b>بررسی تکراری‌بودن انجام نشد</b>
          <span>اتصال برقرار نشد؛ پیش از ذخیره دوباره بررسی کنید.</span>
          <div className="acts"><button type="button" className="inline-flex items-center justify-center gap-[var(--space-2)] btn ghost" onClick={retry}>
          <Icon name="refresh" size="md" />
          بررسی دوباره</button></div>
        </div>
      ) : null}
      {branchOk ? (
        <div className="tf-card ok">به‌عنوان شعبهٔ دیگرِ «{phoneHits.find((match) => match.id === branchOf)?.name}» ثبت می‌شود.</div>
      ) : phoneHits.map((m, i) =>
        m.reachable ? (
            <div key={i} className="tf-card block">
              <b>{m.kind === "phone" ? `شمارهٔ ${faDigits(`0${m.phone ?? ""}`)}` : "این صفحهٔ اینستاگرام"} مال «{m.name}» است</b>
              <span>{[m.area, m.owner_name && `مسئول: ${m.owner_name}`].filter(Boolean).join(" · ")}</span>
              <div className="acts">
                <button type="button" className="inline-flex items-center justify-center gap-[var(--space-2)] btn solid" onClick={() => onOpenExisting(m.id!)}>
                <Icon name="external-link" size="md" />
                باز کردن همان</button>
                <button type="button" className="inline-flex items-center justify-center gap-[var(--space-2)] btn ghost" onClick={() => setBranchOf(m.id)}>
                <Icon name="building" size="md" />
                شعبهٔ دیگری است</button>
                <button type="button" className="inline-flex items-center justify-center gap-[var(--space-2)] btn ghost" onClick={() => { clearMatch(m); }}>
                <Icon name="edit" size="md" />
                {m.kind === "phone" ? "شماره را اصلاح کنم" : "صفحه را اصلاح کنم"}</button>
              </div>
            </div>
        ) : (
          <div key={i} className="tf-card block">
            <b>این کسب‌وکار قبلاً ثبت شده</b>
            <span>{[m.owner_name && `مسئول: ${m.owner_name}`, m.area].filter(Boolean).join(" · ")}</span>
            <div className="acts">
              {m.kind === "phone" && <button type="button" className="inline-flex items-center justify-center gap-[var(--space-2)] btn solid" onClick={() => void request(m.phone)}>
              <Icon name="handshake" size="md" />
              درخواست واگذاری</button>}
              <button type="button" className="inline-flex items-center justify-center gap-[var(--space-2)] btn ghost" onClick={() => { clearMatch(m); }}>
              <Icon name="edit" size="md" />
              {m.kind === "phone" ? "شماره را اصلاح کنم" : "صفحه را اصلاح کنم"}</button>
            </div>
          </div>
        )
      )}
      {nameHits.map((m, i) => (
        <div key={`n${i}`} className="tf-card warn">
          <b>نام مشابه: {m.name ?? "کسب‌وکار ثبت‌شده"}</b>
          <span>{m.distance_km !== null ? `${faDigits(String(Math.round(m.distance_km * 1000)))} متر دورتر · ` : ""}اگر همان نیست، ادامه دهید</span>
          {m.reachable && m.id ? <div className="acts"><button type="button" className="inline-flex items-center justify-center gap-[var(--space-2)] btn ghost" onClick={() => onOpenExisting(m.id!)}>
          <Icon name="external-link" size="md" />
          باز کن</button></div> : null}
        </div>
      ))}
      <GoButton icon="arrow-left" isDisabled={name.trim().length < 2 || blocked} onPress={() => {
        const [phone, ...extraPhones] = phones.map((value) => value.trim()).filter(Boolean);
        api.submit("ok", JSON.stringify({ name: name.trim(), phone: phone ?? null, ...(extraPhones.length ? { extraPhones } : {}),
          instagram: instagram.trim() || null, branch_of: branchOk ? branchOf : null }));
      }}>ادامه به سؤال بعد</GoButton>
    </>
  );
}


function useDuplicateCheck({ name, phones, instagram, lat, lng }: {
  name: string; phones: string[]; instagram: string; lat: number | null; lng: number | null;
}) {
  const [matches, setMatches] = useState<DupMatch[]>([]);
  const [checkedKey, setCheckedKey] = useState("");
  const [checkFailed, setCheckFailed] = useState(false);

  const [checkAttempt, setCheckAttempt] = useState(0);
  const params = new URLSearchParams();
  for (const phone of new Set(phones.map(normPhone))) {
    if (phone) params.append("phone", phone);
  }
  if (instagram.trim()) params.set("instagram", instagram.trim());
  if (name.trim()) params.set("name", name.trim());
  if (lat !== null && lng !== null) { params.set("lat", String(lat)); params.set("lng", String(lng)); }
  const query = params.toString();
  const emptyKey = !query;
  const queryKey = `${checkAttempt}:${query}`;
  useEffect(() => {
    if (!query) return;
    let cancelled = false;
    const t = window.setTimeout(async () => {
      const j = (await fetch(`/api/crm/businesses/dedupe?${query}`).then((r) => r.json()).catch(() => null)) as { ok?: boolean; matches?: DupMatch[] } | null;
      if (cancelled) return;
      if (j?.ok) { setMatches(j.matches ?? []); setCheckedKey(queryKey); setCheckFailed(false); }
      else setCheckFailed(true);
    }, 400);
    return () => { cancelled = true; window.clearTimeout(t); };
  }, [query, queryKey]);
  // Derived, not set: an empty query shows no results, and results from a previous query
  // stay hidden (and non-blocking) while the new check is in flight.
  const checkPending = !emptyKey && checkedKey !== queryKey;
  const checkFailedShown = !emptyKey && checkFailed;

  return { shown: emptyKey || checkPending ? [] : matches, checkPending, checkFailedShown, retry: () => {
    setCheckFailed(false);
    setCheckAttempt(attempt => attempt + 1);
  } };
}
