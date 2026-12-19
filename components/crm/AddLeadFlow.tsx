"use client";

import { useBusinessFormDraft } from "@/lib/useFormDraft";

import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import { FieldInput } from "@/components/FieldInput";
import { AnswerButton, GoButton } from "@/components/tapflow/Answer";
import { friendlyError } from "@/lib/userMessage";
import { Icon } from "@/components/meridian/Icon";
import BottomSheet from "@/components/mobile/BottomSheet";
import { TapFlowBody, type CustomStepApi } from "@/components/tapflow/TapFlow";
import FlowDone from "@/components/tapflow/FlowDone";
import { useToast } from "@/components/ToastProvider";
import { useMyPosition } from "@/components/MyPositionProvider";
import { useHeldSave } from "./useHeldSave";
import PinStep from "./PinStep";
import LinkStep from "./LinkStep";
import BasicsStep from "./BasicsStep";
import HoursPicker from "./HoursPicker";
import type { FlowHostProps } from "./flowHost";
import { crmIntakeFlow, basicsOf, hasPhone, hoursOf, pinOf } from "@/lib/crm/flows/addLead";
import { backStep, interpolate, startFlow } from "@/lib/crm/flows/machine";
import type { FlowContext, FlowState } from "@/lib/crm/flows/types";
import { labelDue, resolveDue } from "@/lib/crm/due";
import { formatHours, nextOpenAt } from "@/lib/crm/hours";
import { normPhone } from "@/lib/crm/phone";
import { BUSINESS_TYPE_LABEL, LEAD_SOURCE_LABEL, PRICE_TIER_LABEL, VERIFICATION_LABEL } from "@/lib/crm/vocab";

const TITLE = "افزودن سرنخ یا مشتری";

function nextLabelFor(ctx: FlowContext, st: FlowState): string | null {
  const acc = st.acc;
  if (!acc.due || acc.due.kind === "none") return null;
  const now = new Date().toISOString();
  const raw = resolveDue(acc.due, now);
  return raw ? `${interpolate(acc.next_title ?? "پیگیری", ctx, acc)} · ${labelDue(nextOpenAt(hoursOf(st.values), raw), now)}` : null;
}

function summaryChips({ acc, values }: FlowState) {
  return [
    basicsOf(values)?.name,
    acc.business_type ? BUSINESS_TYPE_LABEL[acc.business_type] : null,
    acc.source ? `منبع: ${LEAD_SOURCE_LABEL[acc.source]}` : null,
    acc.price_tier && acc.price_tier !== "unknown" ? `قیمت: ${PRICE_TIER_LABEL[acc.price_tier]}` : null,
    hoursOf(values).length ? formatHours(hoursOf(values)) : null,
    acc.current_customer ? "مشتری فعلی" : VERIFICATION_LABEL[acc.verification ?? "unverified"],
    pinOf(values)?.precision === "approx" ? "مکان تقریبی" : null,
    hasPhone(values) ? null : "بدون تلفن",
  ].filter((x): x is string => !!x);
}

function ReferralStep({ api, name, setName }: { api: CustomStepApi; name: string; setName: (name: string) => void }) {
  return (
    <>
      {api.step.options.filter((option) => option.id !== "name").map((option) => (
        <AnswerButton key={option.id} onPress={() => api.submit(option.id)}>{option.label}</AnswerButton>
      ))}
      <FieldInput value={name} onChange={(e) => setName(e.target.value)} placeholder="نام معرف" aria-label="نام معرف" />
      <GoButton icon="arrow-left" isDisabled={!name.trim()} onPress={() => api.submit("name", name.trim())}>ادامه به سؤال بعد</GoButton>
    </>
  );
}

export default function AddLeadFlow({
  open, onHide, onReopen, onFinished, prefillPhone, onOpenExisting, onCallNow, onOpenBusiness, onTalkedNow,
}: FlowHostProps & {
  prefillPhone?: string | null;
  onOpenExisting: (id: number) => void;
  onCallNow: (id: number, phoneNorm: string) => void;
  onOpenBusiness: (id: number) => void;
  onTalkedNow: (id: number) => void;
}) {
  const toast = useToast();
  const { position } = useMyPosition();
  const { hold, cancel, flush } = useHeldSave();
  const { ctx, initial, contextFailed, retryContext } = useIntakeContext();
  const draft = useBusinessFormDraft("crm-intake.v1",prefillPhone ?? "new",() => ({
    flow: null as FlowState | null, basics: null as NonNullable<ComponentProps<typeof BasicsStep>["input"]> | null, referral: "", link: "",
  }));
  const [progress,setState] = draft.field("flow");
  const [basicsInput,setBasicsInput] = draft.field("basics");
  const [referral,setReferral] = draft.field("referral");
  const [url,setUrl] = draft.field("link");
  const [saved,setSaved] = useState<FlowState | null>(null);
  const state = saved ?? progress ?? initial;
  const localDraft = useRef(draft);
  useEffect(() => { localDraft.current = draft; });
  const [created, setCreated] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const saveId = useRef<string | null>(null);
  const inFlight = useRef(false);
  useEffect(() => () => { void flush(); }, [flush]);



  const post = useCallback(async (st: FlowState, clientUuid: string): Promise<number | null> => {
    try {
      const scope = localDraft.current.scope;
      const res = await fetch("/api/crm/businesses", {
        method: "POST", keepalive: true, headers: {
          "Content-Type": "application/json", "Idempotency-Key": clientUuid, ...(scope ? { "x-routeflow-sync-scope": scope } : {}),
        },
        body: JSON.stringify({ answers: st.answers, client_uuid: clientUuid }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; id?: number; error?: string };
      if (res.ok && j.ok && j.id) return j.id;
      toast(friendlyError(j.error, "پرونده ذخیره نشد؛ دوباره تلاش کنید"), "error");
    } catch {
      toast("اتصال برقرار نشد؛ دوباره تلاش کنید", "error");
    }
    return null;
  }, [toast]);

  const persist = useCallback(async (st: FlowState, uuid: string) => {
    if (inFlight.current) return;
    inFlight.current = true;
    const id = await post(st, uuid).finally(() => { inFlight.current = false; });
    if (!id) { setFailed(true); return; }
    setSaved(st);
    localDraft.current.clearSubmitted(uuid);
    setCreated(id);
    onFinished(id);
    if (st.acc.handoff === "talked_now") { onHide(); onTalkedNow(id); }
  }, [post, onFinished, onHide, onTalkedNow]);

  useEffect(() => {
    if (!progress?.saved || created !== null) return;
    const retry = () => {
      const uuid = localDraft.current.revision();
      if (!uuid || !navigator.onLine) return;
      saveId.current = uuid;
      void persist(progress, uuid);
    };
    const timer = draft.status === "restored" ? window.setTimeout(retry, 0) : undefined;
    window.addEventListener("online", retry);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", retry);
    };
  }, [created, draft.status, persist, progress]);

  const onSaved = (st: FlowState) => {
    const uuid = draft.revision() ?? crypto.randomUUID();
    saveId.current = uuid;
    setFailed(false);
    if (st.acc.handoff === "talked_now") {
      void persist(st, uuid);
      return;
    }
    hold(() => persist(st, uuid));
    toast("در انتظار ثبت پرونده", "info", {
      label: "بازگردانی ثبت",
      onClick: () => { if (cancel() && ctx) { setState(backStep(crmIntakeFlow, ctx, st)); onReopen(); } },
    });
  };

  if (!ctx || !state) return <IntakeLoading open={open} onHide={onHide} failed={contextFailed} retry={retryContext} />;
  const v = state.values;
  const acc = state.acc;
  const title = acc.current_customer === undefined ? TITLE : acc.current_customer ? "افزودن مشتری فعلی" : "افزودن سرنخ تازه";
  const basics = basicsOf(v);
  const phone = normPhone(basics?.phone) ?? normPhone(basics?.extraPhones?.find(normPhone));
  const after = (then: (id: number) => void) => {
    if (created !== null) { onHide(); then(created); }
  };
  const actions = <IntakeActions phone={phone} lead={!acc.current_customer}
    call={() => { if (phone) after(id => onCallNow(id, phone)); }} open={() => after(onOpenBusiness)} />;
  const here = position ? { lat: position.lat, lng: position.lng } : null;

  const renderCustom = (api: CustomStepApi) => {
    switch (api.step.kind) {
      case "referral": return <ReferralStep api={api} name={referral} setName={setReferral} />;
      case "link": return <LinkStep api={api} url={url} setUrl={setUrl} />;
      case "basics": return <BasicsStep api={api} prefillPhone={prefillPhone} input={basicsInput} setInput={setBasicsInput} onOpenExisting={(id) => { onHide(); onOpenExisting(id); }} onRequested={onHide} />;
      case "hours": return <HoursPicker api={api} />;
      case "pin": return <PinStep api={api} allowApprox={api.step.id === "pin"} initial={pinOf(api.state.values) ?? (api.step.id === "here" || api.state.acc.pin_mode === "gps" ? here : null)} />;
      default: return null;
    }
  };

  return (
    // Keep the loading drawer mounted. Its browser-back entry belongs to the entire flow.
    <BottomSheet open={open} title={title} subtitle={basics?.name} onClose={onHide} closeLabel="بستن فرم" scrollKey={state.saved ? "done" : state.stack.at(-1)} live>
      <TapFlowBody
        config={crmIntakeFlow}
        ctx={ctx}
        state={state}
        onState={setState}
        onSaved={onSaved}
        hours={hoursOf(v)}
        renderCustom={renderCustom}
        done={created !== null ? (
          <FlowDone key={created} chips={summaryChips(state)} next={nextLabelFor(ctx, state)} actions={actions} onReturn={onHide}
            onAnother={() => { setSaved(null); setCreated(null); setState(startFlow(crmIntakeFlow, ctx)); }} />
        ) : failed || draft.status === "restored" ? (
          <>
            <p role="alert">پرونده ذخیره نشد.</p>
            <GoButton icon="refresh" onPress={() => {
              const uuid = saveId.current ?? draft.revision();
              if (!uuid) return;
              setFailed(false);
              void persist(state, uuid);
            }}>تلاش دوباره</GoButton>
            <AnswerButton onPress={() => setState(backStep(crmIntakeFlow, ctx, state))}>بازگشت به فرم</AnswerButton>
          </>
        ) : <p role="status">در حال ثبت پرونده…</p>}
      />
    </BottomSheet>
  );
}


function useIntakeContext() {
  const [contextAttempt,setContextAttempt] = useState(0);
  const [contextFailed,setContextFailed] = useState(false);
  const [ctx,setCtx] = useState<FlowContext | null>(null);
  useEffect(() => {
    let alive = true;
    fetch("/api/crm/add-lead/context")
      .then((r) => r.json())
      .then((j: { ok: boolean; ctx?: FlowContext }) => {
        if (!j.ok || !j.ctx) throw new Error("Could not load the CRM flow");
        if (alive) setCtx(j.ctx);
      })
      .catch(() => { if (alive) setContextFailed(true); });
    return () => { alive = false; };
  }, [contextAttempt]);
  return { ctx, initial: ctx && startFlow(crmIntakeFlow, ctx), contextFailed, retryContext: () => {
    setContextFailed(false);
    setContextAttempt(attempt => attempt + 1);
  } };
}

function IntakeActions({ phone, lead, call, open }: { phone: string | null; lead: boolean; call: () => void; open: () => void }) {
  return <>
    {phone && lead && <button type="button" className="btn solid inline-flex items-center gap-[var(--space-2)]" onClick={call}>
      <Icon name="phone" size="md" /> تماس همین حالا
    </button>}
    <button type="button" className="btn ghost inline-flex items-center gap-[var(--space-2)]" onClick={open}>
      <Icon name="external-link" size="md" /> باز کردن پرونده
    </button>
  </>;
}

function IntakeLoading({ open,onHide,failed,retry }: { open:boolean;onHide:() => void;failed:boolean;retry:() => void }) {
  return <BottomSheet open={open} title={TITLE} onClose={onHide} closeLabel="بستن فرم" scrollKey="loading" live>
    {failed ? <>
      <p role="alert">فرم باز نشد. اتصال را بررسی کنید.</p>
      <GoButton icon="refresh" onPress={retry}>تلاش دوباره</GoButton>
    </> : <p role="status">در حال باز کردن فرم…</p>}
  </BottomSheet>;
}
