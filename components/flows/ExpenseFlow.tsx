"use client";

import { sendUpload } from "@/lib/uploads/send";
import { shrinkPhoto } from "@/lib/shrinkPhoto";
import { useMyPosition } from "@/components/MyPositionProvider";
import { withPlace } from "@/lib/entryPlace";
import { Button } from "@heroui/react";
import { FileTrigger } from "react-aria-components";
import { GoButton, SkipButton } from "@/components/tapflow/Answer";
import { useMemo, useState } from "react";
import { idemKeeper } from "@/lib/idemKey";
import { useDraftScope } from "@/lib/useFormDraft";
import { useToast } from "@/components/ToastProvider";
import { useDraftFile } from "@/lib/useDraftFile";
import { useRouter } from "next/navigation";
import TapFlow, { type CustomStepApi } from "@/components/tapflow/TapFlow";
import { Icon } from "@/components/meridian/Icon";
import FlowDone from "@/components/tapflow/FlowDone";
import { useFlowHost } from "@/components/tapflow/useFlowHost";
import { EMPTY_CONTEXT, type FlowContext, type FlowState } from "@/lib/crm/flows/types";
import { expenseChips, expenseFlow, expenseRequest, hasPhoto, repeatAnswers } from "@/lib/flows/expense";
import { tehranTodayIso } from "@/lib/jalali";
import { readLastMethod, writeLastMethod } from "@/lib/lastMethod";

export interface ExpenseCategory {
  id: number;
  nameFa: string;
}

/** An earlier expense to enter again (A10): same category, amount and supplier, today's date. */
export interface ExpenseRepeat {
  accountId: number;
  amountToman: number;
  supplier: string | null;
}

const FAILURE = "هزینه ثبت نشد. اینترنت را بررسی کنید و دوباره تلاش کنید.";

/** An expense, as a tap flow. Mount it with a fresh `key` each time it opens. */
export default function ExpenseFlow({
  open,
  categories,
  suppliers,
  onClose,
  onReopen,
  repeat,
  historical,
}: {
  open: boolean;
  repeat?: ExpenseRepeat;
  historical?: { date: string; source: string };
  categories: ExpenseCategory[];
  /** Recent supplier names, offered as answers. */
  suppliers: string[];
  onClose: () => void;
  onReopen?: () => void;
}) {
  const [idem] = useState(idemKeeper);
  const router = useRouter();
  const today = useMemo(() => tehranTodayIso(), []);
  const repeatSupplier = repeat?.supplier ?? null;
  const [lastMethod] = useState(() => readLastMethod("expense"));
  const ctx = useMemo<FlowContext>(() => {
    // A repeated expense's supplier is offered even when it is not among the recent names.
    const names = repeatSupplier && !suppliers.includes(repeatSupplier) ? [repeatSupplier, ...suppliers] : suppliers;
    return {
      ...EMPTY_CONTEXT,
      entry: "expense",
      lists: {
        category: categories.map((c) => ({ id: c.id, label: c.nameFa })),
        supplier: names.map((s, i) => ({ id: i + 1, label: s })),
      },
      vars: { today, ...(lastMethod ? { last_method: lastMethod } : {}) },
    };
  }, [categories, suppliers, today, repeatSupplier, lastMethod]);

  const record = historical?.date ?? "new";
  const receipt = useDraftFile("expense-receipt.v1", record);
  const scope = useDraftScope();
  const toast = useToast();
  const { position } = useMyPosition();
  const { state, setState, onSaved, restart, saveFailed, retry } = useFlowHost(expenseFlow, ctx, {
    draft: { form: "expense-entry.v1", record, replay: receipt.ready },
    send: async (st, submission) => {
      if (!st.values.expenseRequest) return { ok: false, error: "برای ثبت هزینه دوباره مرحلهٔ آخر را تأیید کنید." };
      if (hasPhoto(st) && !receipt.ready) return { ok: false, error: "رسید در حال بازیابی است." };
      writeLastMethod("expense", st.values.method);
      const res = await fetch("/api/accounting/expenses", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(submission ? { "Idempotency-Key": submission.revision } : idem.headers()),
          ...(scope ? { "x-routeflow-sync-scope": scope } : {}),
        },
        body: st.values.expenseRequest,
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; id?: number };
      if (!res.ok) return { ok: false, error: json.error };
      idem.renew();
      const photo = hasPhoto(st) ? receipt.selection : null;
      if (photo && typeof json.id === "number") {
        const form = new FormData();
        form.append("file", photo.file);
        const up = await sendUpload(`/api/accounting/expenses/${json.id}/receipt`, form).catch(() => null);
        if (!up?.ok) return { ok: false, error: "هزینه ثبت شد ولی عکس رسید ارسال نشد؛ دوباره تلاش کنید." };
        await receipt.clear(photo.revision);
      } else if (hasPhoto(st)) toast("هزینه ثبت شد. عکس رسید را در دفتر هزینه دوباره پیوست کنید.", "info");
      return { ok: true };
    },
    summary: (st) => `هزینه ثبت شد · ${expenseChips(ctx, st).join(" · ")}`,
    failure: FAILURE,
    onFinished: () => router.refresh(),
    onReopen,
    start: repeat ? repeatAnswers(ctx, repeat) : undefined,
  });

  function submit(flow: FlowState) {
    const entry = expenseRequest(ctx, flow);
    const body = historical ? { ...entry, incurred_at: historical.date, memo: [entry.memo, historical.source].filter(Boolean).join(" · ") } : entry;
    const staged = { ...flow, values: { ...flow.values, expenseRequest: JSON.stringify(withPlace({ body }, historical ? null : position).body) } };
    setState(staged);
    onSaved(staged);
  }

  const renderCustom = (api: CustomStepApi) => api.step.kind === "photo"
    ? <ExpensePhoto choose={async file => {
      await receipt.choose(await shrinkPhoto(file));
      api.submit("take");
    }} skip={() => api.submit("none")} />
    : null;

  return (
    <TapFlow
      open={open}
      title="ثبت هزینه"
      renderCustom={renderCustom}
      config={expenseFlow}
      ctx={ctx}
      state={state}
      onState={setState}
      onSaved={submit}
      onClose={onClose}
      done={saveFailed ? <GoButton icon="refresh" onPress={retry}>تلاش دوباره برای ثبت</GoButton>
        : <FlowDone key={state.answers.length} chips={expenseChips(ctx, state)} onReturn={onClose} onAnother={restart} />}
    />
  );
}


function ExpensePhoto({ choose, skip }: { choose: (file: File) => Promise<void>; skip: () => void }) {
  return <div className="tf-grid one">
    <FileTrigger acceptedFileTypes={["image/*"]} defaultCamera="environment" onSelect={files => {
      const file = files?.[0];
      if (file) void choose(file);
    }}>
      <Button variant="secondary" className="tf-opt rec">
        <Icon name="camera" size="md" /> عکس رسید
      </Button>
    </FileTrigger>
    <SkipButton icon="arrow-left" onPress={skip}>بدون عکس</SkipButton>
  </div>;
}
