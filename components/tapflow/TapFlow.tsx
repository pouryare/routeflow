"use client";

import { FieldInput } from "@/components/FieldInput";
import { type ReactNode } from "react";
import { Button } from "@heroui/react";
import BottomSheet from "@/components/mobile/BottomSheet";
import { Icon } from "@/components/meridian/Icon";
import { faNum } from "@/lib/format";
import { PersianCalendar } from "@/components/PersianDateField";
import { answerStep, backStep, SKIP, viewStep } from "@/lib/crm/flows/machine";
import type { FlowConfig, FlowContext, FlowState, FlowStepDraft, ResolvedOption, ResolvedStep } from "@/lib/crm/flows/types";
import { labelDue, resolveDue } from "@/lib/crm/due";
import { nextOpenAt, type WorkingHours } from "@/lib/crm/hours";
import { useChoiceFeedback } from "./useChoiceFeedback";
import SuggestChips from "./SuggestChips";
import AmountStep from "./AmountStep";
import SlideConfirm from "@/components/mobile/SlideConfirm";
import FieldShapeHint from "@/components/FieldShapeHint";
import CharCount from "@/components/CharCount";
import { phoneHint } from "@/lib/fieldShape";
import { AnswerButton, SkipButton } from "./Answer";
import PickStep from "./PickStep";
import FlowProgress from "./FlowProgress";
import StepperStep from "./StepperStep";
import type { FlowItem } from "@/lib/flows/item";

export interface CustomStepApi { step: ResolvedStep; state: FlowState; submit: (optionId: string, value?: string) => void }

export interface TapFlowProps {
  open: boolean;
  title: string;
  subtitle?: string;
  config: FlowConfig;
  ctx: FlowContext;
  state: FlowState;
  onState: (s: FlowState) => void;
  onSaved: (s: FlowState) => void;
  onClose: () => void;
  /** Renders the basics / link / pin / hours steps; each calls submit(optionId, value). */
  renderCustom?: (api: CustomStepApi) => ReactNode;
  renderAfterStep?: (step: ResolvedStep) => ReactNode;
  /** Shown in place of the question once the flow has saved. */
  done?: ReactNode;
  /** Known working hours: time answers show the moved time when it changes. */
  hours?: WorkingHours;
  /** Called when an option has a navigation URL — opens it instead of advancing. */
  onNavigate?: (url: string) => void;
  /** URL passed to onNavigate when the navigate step option is tapped. */
  navigateUrl?: string;
  /** The person's own earlier wording; on a free-text step it is offered as the rest of what they type. */
  suggest?: string[];
}

/** Steps the host renders itself via `renderCustom`, rather than TapFlow's own body.
 *  `driver` / `date` are the lead-run planner's picker steps. */
const CUSTOM = new Set(["referral", "basics", "link", "pin", "hours", "stars", "driver", "date", "photo"]);

/** One question per screen, in the shared BottomSheet (a HeroUI Drawer; docs/tap-flow-principles.md).
 *  Controlled: the host owns FlowState, which is what lets undo reopen the last question.
 *  Drag-down works from the handle or header only, never from the scrolling body (rule 9). */
export default function TapFlow(p: TapFlowProps) {
  return (
    <BottomSheet open={p.open} title={p.title} subtitle={p.subtitle} onClose={p.onClose} closeLabel="بستن فرم" scrollKey={p.state.saved ? "done" : p.state.stack.at(-1)} live>
      <TapFlowBody {...p} />
    </BottomSheet>
  );
}

export function TapFlowBody(p: Omit<TapFlowProps, "open" | "title" | "subtitle" | "onClose">) {
  const view = p.state.saved ? null : viewStep(p.config, p.ctx, p.state);
  // A flow with a mis-set budget should still render one mark rather than none.
  const totalSteps = Math.max(1, p.config.budget?.longest ?? 1);
  const stepKey = view ? `${view.id}-${p.state.answers.length}` : "";
  const draft = p.state.stepDrafts?.[stepKey] ?? {};
  const changeDraft = (update: FlowStepDraft) => p.onState({
    ...p.state,
    stepDrafts: { ...p.state.stepDrafts, [stepKey]: { ...draft, ...update } },
  });
  const submit = (optionId: string, value?: string) => {
    const next = answerStep(p.config, p.ctx, p.state, optionId, value);
    p.onState(next);
    if (next.saved) p.onSaved(next);
  };
  const navigate = (url: string) => {
    p.onNavigate?.(url);
  };

  return (
    <>
      {p.state.saved
        ? p.done
        : view && (
            <>
              <div className="tf-nav">
                {p.state.answers.length > 0 ? (
                  <Button variant="tertiary" size="sm" className="flow-drawer__back" onPress={() => p.onState(backStep(p.config, p.ctx, p.state))}>
                    <Icon name="chevron-right" size="sm" /> سؤال قبلی
                  </Button>
                ) : <span />}
                {p.config.fixedSteps && totalSteps > 1 ? (
                  <span className="text-sm text-text-muted">مرحلهٔ {faNum(Math.min(totalSteps, p.state.stack.length + 1))} از {faNum(totalSteps)}</span>
                ) : (
                  <FlowProgress done={p.state.stack.length} total={totalSteps} />
                )}
              </div>
              <p className="tf-q">{view.q}</p>
              {view.sub ? <p className="tf-sub">{view.sub}</p> : null}
              {CUSTOM.has(view.kind)
                ? p.renderCustom?.({ step: view, state: p.state, submit })
                : <StepBody flow={p.config.id} key={stepKey} view={view} draft={draft} changeDraft={changeDraft} submit={submit} hours={p.hours} onNavigate={navigate} navigateUrl={p.navigateUrl} vars={p.ctx.vars} items={p.ctx.items ?? []} suggest={p.suggest} />}
              {p.renderAfterStep?.(view)}
              {view && (view.skipable || view.timeStep) ? (
                  <Button variant="ghost" className="flow-drawer__skip" onPress={() => submit(SKIP)}>
                    <Icon name="arrow-left" size="md" />
                    {view.id === "navigate" ? "رد کردن" : "بدون کار بعدی…"}
                  </Button>
                ) : null}
            </>
          )}
    </>
  );
}

function StepBody({ flow, view, draft, changeDraft, submit, hours, onNavigate, navigateUrl, vars, items, suggest }: {
  flow: string; view: ResolvedStep; draft: FlowStepDraft; changeDraft: (update: FlowStepDraft) => void;
  submit: (id: string, value?: string) => void; hours?: WorkingHours; onNavigate?: (url: string) => void;
  navigateUrl?: string; vars: Record<string, string>; items: FlowItem[]; suggest?: string[];
}) {
  const { text = "", picked = [], pickFor = null, date = "" } = draft;
  const setText = (value: string) => changeDraft({ text: value });
  const feedback = useChoiceFeedback();
  const now = new Date().toISOString();

  /* The generic kinds draw their own body, including the one option that moves on, so the
     option grid and the shared text input below must not also render for them. */
  if (view.kind === "amount") {
    const raw = view.input ? vars[view.input.field] : undefined;
    const unit = (view.input && vars[`${view.input.field}_unit`]) || view.input?.unit;
    return (
      <div data-tour={`${flow}:${view.id}`}>
      <AmountStep
        prefill={raw ? Number(raw) : null}
        input={draft.text}
        onInput={setText}
        option={view.options[0]}
        label={view.input?.placeholder ?? "مبلغ"}
        unit={unit}
        decimal={view.input?.decimal}
        allowZero={view.input?.allowZero}
        submit={submit}
      />
      </div>
    );
  }
  /* Tutorials point at a whole step of these kinds (`flow:step`) and move on with «ادامه». */
  if (view.kind === "pick") return <div data-tour={`${flow}:${view.id}`}><PickStep choices={view.choices} optionId={view.options[0].id} extras={view.options.slice(1)} submit={submit} /></div>;
  if (view.kind === "stepper") return <div data-tour={`${flow}:${view.id}`}><StepperStep items={items} option={view.options[0]} submit={submit} /></div>;

  if (pickFor) {
    return (
      <div className="tf-grid one">
        <PersianCalendar value={date} onChange={value => changeDraft({ date: value })} ariaLabel="روز" />
        <Button variant="primary" size="lg" fullWidth isDisabled={!date} onPress={() => submit(pickFor, date)}>
          <Icon name="calendar" size="md" />
          همین روز
        </Button>
        <SkipButton icon="arrow-right" onPress={() => changeDraft({ pickFor: null })}>برگشت</SkipButton>
      </div>
    );
  }

  const tooLong = !!view.input?.max && Array.from(text.trim()).length > view.input.max;
  const needsText = (view.kind === "input" && !!view.input && !view.input.optional && !text.trim()) || tooLong || picked.length < (view.minChoices ?? 0);
  const subFor = (o: ResolvedOption): string | undefined => {
    if (!o.due || o.due.kind === "pick" || o.due.kind === "none" || !hours?.length) return o.sub;
    const raw = resolveDue(o.due, now);
    if (!raw) return o.sub;
    const moved = nextOpenAt(hours, raw);
    return moved === raw ? o.sub : `ساعت باز شدن: ${labelDue(moved, now)}`;
  };
  const tap = (o: ResolvedOption) => {
    if (view.id === "navigate" && onNavigate && navigateUrl) { onNavigate(navigateUrl); submit(o.id); return; }
    if (o.due?.kind === "pick") { changeDraft({ pickFor: o.id }); return; }
    const value = view.kind === "multi" ? picked.join(",") : view.input ? text.trim() : "";
    feedback.choose(o.id, (id) => submit(id, value || undefined));
  };
  const button = (o: ResolvedOption) => {
    const sub = subFor(o);
    const isSelected = feedback.selected === o.id;
    if (o.slide === true) {
      return (
        <SlideConfirm key={o.id} tour={`${flow}:${view.id}:${o.id}`} sub={sub} isDisabled={needsText || feedback.selected !== null} onConfirm={() => tap(o)}>
          {o.label}
        </SlideConfirm>
      );
    }
    return (
      <AnswerButton key={o.id} tour={`${flow}:${view.id}:${o.id}`} selected={isSelected} tone={o.tone} isDisabled={needsText || feedback.selected !== null} onPress={() => tap(o)}>
        {o.label}
        {sub ? <small>{sub}</small> : null}
        {isSelected ? <span className="tick" aria-hidden><Icon name="check" size="sm" /></span> : null}
      </AnswerButton>
    );
  };

  const groups: { label: string | null; items: ResolvedOption[] }[] = [];
  for (const o of view.options) {
    const label = o.group ?? null;
    const g = groups.find((x) => x.label === label);
    if (g) g.items.push(o);
    else groups.push({ label, items: [o] });
  }

  return (
    <>
      {view.input ? (
        <FieldInput
          className={`tf-input${view.input.ltr ? " ltr" : ""}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={view.input.placeholder}
          inputMode={view.input.ltr ? "tel" : undefined}
          autoFocus={!view.input.optional}
          aria-label={view.input.placeholder}
        />
      ) : null}
      {view.input?.shape === "phone" ? <FieldShapeHint hint={phoneHint(text)} /> : null}
      {view.input?.max ? <CharCount text={text} max={view.input.max} /> : null}
      {view.input?.field === "text" && suggest ? <SuggestChips typed={text} past={suggest} onPick={setText} /> : null}
      {view.kind === "multi" ? (
        <div className={`tf-grid one${view.id === "tags" ? " tf-popin" : ""}`}>
          {view.choices.map((c) => (
            <AnswerButton key={c.id} icon="check" selected={picked.includes(c.id)}
              onPress={() => changeDraft({ picked: picked.includes(c.id) ? picked.filter(id => id !== c.id) : [...picked, c.id] })}>
              {c.label}
            </AnswerButton>
          ))}
        </div>
      ) : null}
      {view.kind === "choice" ? (
        <div className="tf-grid one">
          {view.choices.map((c) => (
            <AnswerButton key={c.id} icon="check"
              onPress={() => { if (view.id === "navigate" && onNavigate && navigateUrl) { onNavigate(navigateUrl); } else { submit(c.id); } }}>
              {c.label}
            </AnswerButton>
          ))}
        </div>
      ) : null}
      {groups.map((g) => (
        <div key={g.label ?? "_"} style={{ display: "grid", gap: 8 }}>
          {g.label ? <div className="tf-group">{g.label}</div> : null}
          <div className={`tf-grid${g.items.length > 8 ? " three" : g.items.length === 1 ? " one" : ""}`}>{g.items.map(button)}</div>
        </div>
      ))}
    </>
  );
}
