"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useBusinessFormDraft } from "@/lib/useFormDraft";
import type { DraftRevision } from "@/lib/offline/draftStorage";
import { friendlyError } from "@/lib/userMessage";
import { useToast } from "@/components/ToastProvider";
import { useHeldSave } from "@/components/crm/useHeldSave";
import { backStep, replayAnswers, startFlow } from "@/lib/crm/flows/machine";
import type { FlowAnswer, FlowConfig, FlowContext, FlowState } from "@/lib/crm/flows/types";

export interface FlowHostOptions {
  draft?: { form: string; record: string; replay?: boolean };
  send: (s: FlowState, submission?: DraftRevision) => Promise<{ ok: boolean; error?: string; queued?: boolean }>;
  summary: (s: FlowState) => string;
  failure: string;
  onFinished?: () => void;
  onReopen?: () => void;
  start?: FlowAnswer[];
}

export function useFlowHost(cfg: FlowConfig, ctx: FlowContext, opts: FlowHostOptions) {
  const toast = useToast();
  const { hold, cancel, flush } = useHeldSave();
  const [volatile,setVolatile] = useState<FlowState>(() => opts.start?.length ? replayAnswers(cfg,ctx,opts.start) : startFlow(cfg,ctx));
  const draft = useBusinessFormDraft(opts.draft?.form ?? "",opts.draft?.record ?? "",() => ({ flow:volatile }));
  const [progress,setProgress] = draft.field("flow");
  const [acknowledged,setAcknowledged] = useState<{ key: string; flow: FlowState } | null>(null);
  const state = opts.draft ? (acknowledged && acknowledged.key === draft.key ? acknowledged.flow : progress) : volatile;
  const setState = (flow: FlowState) => {
    setAcknowledged(null);
    if (opts.draft) setProgress(flow);
    else setVolatile(flow);
  };
  const refs = useRef({ opts,draft,setState });
  const [saveFailed,setSaveFailed] = useState(false);
  const sending = useRef<string | null>(null);
  const holding = useRef(false);
  useEffect(() => { refs.current = { opts,draft,setState }; });

  const send = useCallback(async (flow:FlowState,submission?:DraftRevision) => {
    const { opts:current } = refs.current;
    const key = submission?.revision ?? "current";
    if (sending.current !== null) return;
    sending.current = key;
    setSaveFailed(false);
    try {
      const result = await current.send(flow,submission).catch((): { ok:boolean; error?:string; queued?:boolean } => ({ ok:false }));
      if (!result.ok) {
        setSaveFailed(true);
        toast(friendlyError(result.error,current.failure),"error");
      } else {
        const local = refs.current.draft;
        if (submission && !result.queued && local.key === submission.key && local.revision() === submission.revision) {
          setAcknowledged({ key: submission.key, flow });
          local.clearSubmitted(submission.revision);
        }
        current.onFinished?.();
      }
    } finally { sending.current = null; }
  },[toast]);

  const enabled = Boolean(opts.draft?.replay);
  const retry = useCallback(() => {
    const current = refs.current.draft;
    const revision = current.revision();
    if (revision && current.key && !holding.current && navigator.onLine) void send(progress,{ key:current.key,revision });
  }, [progress,send]);
  useEffect(() => {
    if (!enabled || !progress.saved || acknowledged) return;
    const timer = draft.status === "restored" ? window.setTimeout(retry,0) : undefined;
    window.addEventListener("online",retry);
    return () => { window.clearTimeout(timer); window.removeEventListener("online",retry); };
  },[acknowledged,draft.status,enabled,retry,progress.saved]);

  useEffect(() => {
    if (!opts.draft || opts.draft.replay !== undefined || draft.status !== "restored" || !progress.saved) return;
    const timer = window.setTimeout(() => {
      try {
        refs.current.setState(backStep(cfg, ctx, progress));
        toast("پیش‌نویس بازیابی شد. پیش از ثبت دوباره، نتیجهٔ ثبت قبلی را بررسی کنید.", "info");
      } catch {
        toast("مرحلهٔ این پیش‌نویس تغییر کرده است. اطلاعات ثبت‌شده را بررسی کنید.", "error");
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [cfg, ctx, draft.status, opts.draft, progress, toast]);

  const onSaved = useCallback((flow:FlowState) => {
    const { draft:current,opts:options } = refs.current;
    const revision = current.revision();
    const submission = revision && current.key && options.draft ? { key:current.key,revision } : undefined;
    holding.current = true;
    hold(async () => { holding.current = false; await send(flow,submission); });
    toast(options.summary(flow),"success",{
      label:"بازگردانی ثبت",icon:"undo",
      onClick:() => {
        if (!cancel()) return;
        holding.current = false;
        refs.current.setState(backStep(cfg,ctx,flow));
        refs.current.opts.onReopen?.();
      },
    });
  },[cancel,cfg,ctx,hold,send,toast]);
  const restart = useCallback(() => refs.current.setState(startFlow(cfg,ctx)),[cfg,ctx]);
  return { state,setState,onSaved,flush,restart,draft,saveFailed,retry };
}
