"use client";

import { useRef } from "react";
import { Icon } from "@/components/meridian/Icon";
import { ChipGroup } from "@/components/mobile/ChipGroup";
import KeypadField from "@/components/mobile/KeypadField";
import AmountSlider from "@/components/mobile/AmountSlider";
import { faNum, faToman } from "@/lib/format";
import { DISCOUNT_REASONS, isDiscountEntryKind, type DiscountReason } from "@/lib/discounts";
import {
  LEDGER_LABEL,
  emptyDraft,
  payerKey,
  setShare,
  summarize,
  togglePayer,
  type DiscountDraft,
  type Payer,
} from "@/lib/discountDraft";

const examples = {
  percent: "مثال: ۵٪ از سفارش ۲٬۰۰۰٬۰۰۰ تومانی، یعنی ۱۰۰٬۰۰۰ تومان تخفیف.",
  amount: "مثال: ۱۰۰٬۰۰۰ تومان را یک بار از مبلغ کل سفارش کم می‌کنیم.",
  target: "مثال: برای سفارش ۲٬۰۰۰٬۰۰۰ تومانی که روی ۱٬۹۰۰٬۰۰۰ توافق شده، مبلغ توافقی را وارد کنید.",
  pack_price: "مثال: برای توافق روی هر بسته ۹۵٬۰۰۰ تومان، عدد ۹۵٬۰۰۰ را وارد کنید.",
  pack_amount: "مثال: ۵٬۰۰۰ تومان تخفیف برای هر بسته در سفارش ۱۰ بسته‌ای، یعنی ۵۰٬۰۰۰ تومان تخفیف کل.",
  free_packs: "مثال: برای خرید ۱۰ بسته و هدیهٔ ۱ بسته، ۱۱ بسته در سفارش بگذارید و اینجا عدد ۱ را وارد کنید.",
};
const valueLabels = { percent: "درصد تخفیف", amount: "مبلغ تخفیف", target: "مبلغ نهایی توافق‌شده", pack_price: "قیمت توافقی هر بسته", pack_amount: "مبلغ تخفیف هر بسته", free_packs: "تعداد بستهٔ رایگان" };

/** «تخفیف» on the order form: one tap opens it, then the amount (percent or toman, on the keypad), the
 *  reason as chips, and whose commission pays for it. Nobody chosen means the company absorbs it.
 *
 *  What it says at the bottom is the promise: the manager or owner has to approve before the order is
 *  confirmed, unless the owner is the one asking. The rules and arithmetic are in lib/discountDraft.ts. */
export default function DiscountSection({
  draft,
  onChange,
  total,
  singleLinePacks,
  payers,
  needsApproval,
}: {
  draft: DiscountDraft;
  onChange: (d: DiscountDraft) => void;
  /** What the order's lines come to before the discount. */
  total: number;
  singleLinePacks: number;
  payers: Payer[];
  /** False for the owner, whose own discount applies at once. */
  needsApproval: boolean;
}) {
  if (!draft.open) {
    return (
      <section className="card p-[var(--space-4)]">
        <button
          type="button"
          onClick={() => onChange({ ...draft, open: true })}
          className="inline-flex min-h-[44px] w-full items-center justify-center gap-[var(--space-2)] rounded-[var(--radius-md)] border border-[var(--border-strong)] px-[var(--space-4)] text-[length:var(--text-sm)] text-[var(--foreground)]"
        >
          <Icon name="plus" size="sm" />
          افزودن تخفیف
        </button>
      </section>
    );
  }

  const s = summarize(draft, total, payers, singleLinePacks);

  return (
    <section className="card flex flex-col gap-[var(--space-3)] p-[var(--space-4)]" aria-label="تخفیف">
      <div className="flex items-center justify-between gap-[var(--space-2)]">
        <h2 className="sechead__title m-0">تخفیف</h2>
        <button
          type="button"
          onClick={() => onChange(emptyDraft())}
          className="inline-flex min-h-[44px] items-center gap-[var(--space-1)] px-[var(--space-2)] text-[length:var(--text-sm)] text-[var(--muted)]"
        >
          <Icon name="trash" size="sm" />
          حذف تخفیف
        </button>
      </div>

      <ChipGroup
        group={{
          id: "discount-kind",
          label: "نوع تخفیف",
          mode: "single",
          neutral: "none",
          options: [{ id: "percent", label: "درصد" }, { id: "amount", label: "مبلغ ثابت سفارش" }, { id: "target", label: "مبلغ توافقی سفارش" },
            ...(singleLinePacks ? [{ id: "pack_price", label: "قیمت هر بسته" }, { id: "pack_amount", label: "تخفیف ثابت هر بسته" }, { id: "free_packs", label: "بستهٔ رایگان" }] : [])],
          value: draft.kind,
          onChange: (v) => onChange({ ...draft, kind: isDiscountEntryKind(v) ? v : "percent", value: "" }),
        }}
      />
      <DiscountExample kind={draft.kind} />
      <p className="text-sm text-[var(--muted)]">
        اگر بهای کالا نامشخص باشد یا قیمت پس از تخفیف بهای یکی از کالاها را پوشش ندهد، تأیید مدیرعامل لازم است.
      </p>
      <KeypadField
        label={valueLabels[draft.kind]}
        value={draft.value}
        onChange={(v) => onChange({ ...draft, value: v })}
        unit={draft.kind === "percent" ? "٪" : draft.kind === "free_packs" ? "بسته" : "تومان"}
        decimal={draft.kind === "percent"}
      />
      {/* A quick coarse pick in 5 % notches up to 30 %; anything finer or higher is typed on the keypad above. */}
      {draft.kind === "percent" && <AmountSlider label="کشیدن برای درصد" min={0} max={30} step={5} ticks value={Number(draft.value) || 0}
        format={(n) => `${faNum(n)}٪`} onChange={(n) => onChange({ ...draft, value: n === 0 ? "" : String(n) })} />}

      <ChipGroup
        wrap
        group={{
          id: "discount-reason",
          label: "دلیل تخفیف",
          mode: "single",
          options: DISCOUNT_REASONS.map((r) => ({ id: r.id, label: r.label })),
          value: draft.reason,
          onChange: (v) => onChange({ ...draft, reason: v as DiscountReason | "" }),
        }}
      />

      <DiscountPayers draft={draft} onChange={onChange} payers={payers} />

      <div className="flex flex-col gap-[var(--space-1)] rounded-[var(--radius-md)] border border-[var(--border)] p-[var(--space-3)] text-[length:var(--text-sm)]" role="status">
        {s.problem ? (
          <span className="text-[var(--muted)]">{s.problem}</span>
        ) : (
          <>
            <span className="tabular-nums">تخفیف {faToman(s.amount)} ({faNum(Math.round(s.percent * 100) / 100)}٪)</span>
            <span className="tabular-nums text-[var(--muted)]">مبلغ بعد از تخفیف {faToman(s.net)}</span>
          </>
        )}
        <span className="text-[length:var(--text-xs)] text-[var(--muted)]">
          {needsApproval
            ? "اگر تخفیف از سقف شما بیشتر باشد، سفارش تا تأیید مسئول مربوط منتظر می‌ماند."
            : "تخفیف شما به‌عنوان مدیرعامل با ثبت دلیل اعمال می‌شود."}
        </span>
      </div>
    </section>
  );
}

function DiscountPayers({ draft, onChange, payers }: {
  draft: DiscountDraft; onChange: (draft: DiscountDraft) => void; payers: Payer[];
}) {
  const payerHeading = useRef<HTMLSpanElement>(null);
  const picked = new Set(draft.payers.map((payer) => payer.key));
  const sharesShown = draft.payers.length > 1;
  return <>
      {payers.length > 0 && (
        <div className="flex flex-col gap-[var(--space-2)]">
          <span ref={payerHeading} tabIndex={-1} className="text-[length:var(--text-xs)] text-[var(--muted)]">
            از پورسانت چه کسی کم شود؟ اگر کسی را انتخاب نکنید، شرکت تحمل می‌کند.
          </span>
          <ChipGroup
            wrap
            group={{
              id: "discount-payers",
              label: "کسر از پورسانت",
              mode: "multi",
              options: payers.map((p) => ({ id: payerKey(p), label: `${p.name} · ${LEDGER_LABEL[p.ledger]}` })),
              value: [...picked],
              onChange: (v) => {
                const next = new Set(v as string[]);
                // The group reports the whole new set; apply the one difference so shares re-split once.
                const added = [...next].find((k) => !picked.has(k));
                const removed = [...picked].find((k) => !next.has(k));
                const key = added ?? removed;
                if (key) onChange(togglePayer(draft, key));
              },
            }}
          />
        </div>
      )}

      {sharesShown && (
        <ul className="m-0 flex list-none flex-col gap-[var(--space-2)] p-0">
          {draft.payers.map((p) => {
            const who = payers.find((x) => payerKey(x) === p.key);
            return (
              <li key={p.key} className="flex items-center justify-between gap-[var(--space-2)]">
                <span className="min-w-0 truncate text-[length:var(--text-sm)]">{who?.name ?? "—"}</span>
                <div className="w-[9rem] shrink-0">
                  <KeypadField label={`سهم ${who?.name ?? ""}`} value={p.share} onChange={(v) => onChange(setShare(draft, p.key, v))} unit="٪" decimal />
                </div>
                <button type="button" className="btn ghost touch" aria-label={`حذف سهم ${who?.name ?? "انتخاب‌شده"}`}
                  onClick={() => { payerHeading.current?.focus(); onChange(togglePayer(draft, p.key)); }}>
                  <Icon name="minus" size="sm" /> برداشتن سهم
                </button>
              </li>
            );
          })}
        </ul>
      )}

  </>;
}

function DiscountExample({ kind }: { kind: keyof typeof examples }) {
  return <p className="text-sm text-[var(--muted)]">{examples[kind]}</p>;
}
