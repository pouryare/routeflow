"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { friendlyError } from "@/lib/userMessage";
import { Icon } from "@/components/meridian/Icon";
import { useRouter } from "next/navigation";
import { TapFlowBody, type CustomStepApi } from "@/components/tapflow/TapFlow";
import BottomSheet from "@/components/mobile/BottomSheet";
import { GoButton } from "@/components/tapflow/Answer";
import FlowDone from "@/components/tapflow/FlowDone";
import { useToast } from "@/components/ToastProvider";
import { useHeldSave } from "./useHeldSave";
import PinStep from "./PinStep";
import type { FlowHostProps } from "./flowHost";
import { afterCallFlow } from "@/lib/crm/flows/afterCall";
import { backStep, interpolate, startFlow } from "@/lib/crm/flows/machine";
import type { FlowContext, FlowState } from "@/lib/crm/flows/types";
import type { BusinessRow } from "@/lib/repo/crm/businesses";
import { labelDue, resolveDue } from "@/lib/crm/due";
import { nextOpenAt, parseHours } from "@/lib/crm/hours";
import { OUTCOMES } from "@/lib/crm/outcomes";
import { normPhone } from "@/lib/crm/phone";
import { priceListText, shareUrl } from "@/lib/crm/share";
import { CONTACT_ROLE_LABEL, TEMPERATURE_LABEL, VERIFICATION_LABEL } from "@/lib/crm/vocab";
import { outcomeLabel } from "@/lib/tasks/labels";

/** "تماس دوباره · فردا ۱۲:۰۰" -- the next action as the server will save it. */
function nextLabelFor(data: { business: BusinessRow; ctx: FlowContext }, st: FlowState): string | null {
  const acc = st.acc;
  if (acc.invalid) return "از همهٔ فهرست‌ها بیرون رفت";
  if (!acc.due || acc.due.kind === "none") return "بدون کار بعدی";
  const now = new Date().toISOString();
  const picked = [...st.answers].reverse().find((a) => a.value && /^\d{4}-\d{2}-\d{2}$/.test(a.value))?.value ?? null;
  const raw = resolveDue(acc.due, now, picked);
  if (!raw) return null;
  return `${interpolate(acc.next_title ?? "پیگیری", data.ctx, acc)} · ${labelDue(nextOpenAt(parseHours(data.business.working_hours_json), raw), now)}`;
}

export default function AfterCallFlow({
  customerId, taskId = null, entry = "call", open, onHide, onReopen, onFinished, onRedial, onSpawnLead,
}: FlowHostProps & {
  customerId: number;
  taskId?: number | null;
  entry?: "call" | "talked_now";
  onRedial?: (customerId: number, phoneNorm: string) => void;
  onSpawnLead?: (phoneNorm: string | null) => void;
}) {
  const toast = useToast();
  const router = useRouter();
  const { hold, cancel, flush } = useHeldSave();
  const [data, setData] = useState<{ business: BusinessRow; ctx: FlowContext } | null>(null);
  const [state, setState] = useState<FlowState | null>(null);

  const [contextError, setContextError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const saveId = useRef<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/crm/businesses/${customerId}/context?entry=${entry}`, { signal: controller.signal })
      .then((r) => r.json())
      .then((j: { ok: boolean; business?: BusinessRow; ctx?: FlowContext; error?: string }) => {
        if (controller.signal.aborted) return;
        if (!j.ok || !j.business || !j.ctx) throw new Error(friendlyError(j.error, "اطلاعات مشتری خوانده نشد"));
        setData({ business: j.business, ctx: j.ctx });
        setState(startFlow(afterCallFlow, j.ctx));
      })
      .catch((error) => {
        if (!controller.signal.aborted) setContextError(friendlyError(error.message, "اطلاعات مشتری خوانده نشد"));
      });
    return () => controller.abort();
  }, [customerId, entry, attempt]);

  const persist = useCallback(async (st: FlowState, uuid: string) => {
    setSaving(true);
    setSaveError("");
    try {
      const res = await fetch(`/api/crm/businesses/${customerId}/flow`, {
        method: "POST", keepalive: true, headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers: st.answers, entry, task_id: taskId, client_uuid: uuid }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !j.ok) throw new Error(friendlyError(j.error, "نتیجهٔ تماس ثبت نشد"));
      toast("نتیجهٔ تماس ثبت شد", "success");
      if (!st.acc.redial || !onRedial) onFinished(customerId);
    } catch (error) {
      const message = friendlyError(error instanceof Error ? error.message : null, "نتیجهٔ تماس ثبت نشد");
      setSaveError(message);
      toast(message, "error");
    } finally { setSaving(false); }
  }, [customerId, entry, taskId, onFinished, onRedial, toast]);

  const onSaved = useCallback((st: FlowState) => {
    if (!data) return;
    const acc = st.acc;
    // Opened inside the tap, so the browser treats it as the user's own navigation.
    if (acc.share) {
      const ids = (st.values.prods ?? "").split(",").filter(Boolean);
      window.open(shareUrl(acc.share, data.business.phone_norm, priceListText(data.ctx.products, ids)), "_blank", "noopener");
    }
    const uuid = crypto.randomUUID();
    saveId.current = uuid;
    setSaving(true);
    const phone = normPhone(st.values.new_phone);
    if (acc.redial && phone && onRedial) {
      // Keep the tel: navigation inside the tap. An awaited save loses activation on some phones.
      void persist(st, uuid);
      onRedial(customerId, phone);
      return;
    }
    hold(() => persist(st, uuid));
    toast(`در انتظار ثبت نتیجهٔ تماس · ${nextLabelFor(data, st) ?? ""}`, "info", {
      label: "بازگردانی ثبت",
      onClick: () => {
        if (cancel()) { setSaving(false); setState(backStep(afterCallFlow, data.ctx, st)); onReopen(); }
      },
    });
  }, [data, customerId, hold, cancel, toast, onReopen, onRedial, persist]);

  if (!data || !state) return (
    <BottomSheet open={open} title="ثبت نتیجهٔ تماس" closeLabel="بستن فرم" onClose={onHide} live scrollKey="loading">
      {contextError ? <>
        <p role="alert">{contextError}</p>
        <GoButton icon="refresh" onPress={() => { setContextError(""); setAttempt((value) => value + 1); }}>تلاش دوباره</GoButton>
      </> : <p role="status">در حال دریافت اطلاعات مشتری…</p>}
    </BottomSheet>
  );
  const acc = state.acc;
  const o = acc.outcome ? OUTCOMES[acc.outcome] : null;
  const chips = [
    acc.outcome ? outcomeLabel(acc.outcome) : null,
    acc.verification ? VERIFICATION_LABEL[acc.verification] : null,
    acc.contact_role ? CONTACT_ROLE_LABEL[acc.contact_role] : null,
    o?.signal ? `دما: ${TEMPERATURE_LABEL[o.signal]}` : null,
  ].filter((x): x is string => !!x);
  const actions = acc.open_order ? (
    <button type="button" className="inline-flex items-center justify-center gap-[var(--space-2)] btn solid" onClick={async () => { await flush(); router.push(`/sales/orders?customer=${customerId}`); }}>
    <Icon name="receipt" size="md" />
    ثبت سفارش</button>
  ) : acc.spawn_lead ? (
    <button type="button" className="inline-flex items-center justify-center gap-[var(--space-2)] btn solid" onClick={async () => { await flush(); onSpawnLead?.(data.business.phone_norm); }}>
    <Icon name="plus" size="md" />
    افزودن سرنخ با این شماره</button>
  ) : undefined;

  return (
    <BottomSheet open={open} title={data.business.business_name}
      subtitle={[data.business.area_label, data.ctx.vars.contact].filter(Boolean).join(" · ")}
      closeLabel="بستن فرم" onClose={onHide} live scrollKey={state.saved ? "done" : state.stack.at(-1)}>
      <TapFlowBody
        config={afterCallFlow}
        ctx={data.ctx}
        state={state}
        onState={setState}
        onSaved={onSaved}
        hours={parseHours(data.business.working_hours_json)}
        renderCustom={(api: CustomStepApi) =>
          api.step.kind === "pin" ? (
            <PinStep api={api} allowApprox={false}
              initial={data.business.lat !== null && data.business.lng !== null ? { lat: data.business.lat, lng: data.business.lng } : null} />
          ) : null}
        done={saveError ? <>
          <p role="alert">{saveError}</p>
          <GoButton icon="refresh" isDisabled={saving} onPress={() => {
            if (saveId.current) void persist(state, saveId.current);
          }}>تلاش دوباره برای ثبت</GoButton>
        </> : <FlowDone key={state.answers.length} chips={chips} next={nextLabelFor(data, state)}
          actions={actions} onReturn={onHide} />}
      />
    </BottomSheet>
  );
}
