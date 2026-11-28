import Link from "next/link";
import { Icon } from "@/components/meridian/Icon";
import TaskRow from "./TaskRow";
import CallSnapshotRow from "./CallSnapshotRow";
import BriefingCardTile from "./BriefingCardTile";
import { cardFor, type BriefingCard } from "@/lib/repo/briefingCards";
import type { Briefing as BriefingData, BriefingItem } from "@/lib/repo/briefing";
import { faToman } from "@/lib/format";

/** "plain" is the driver's standalone /start (generic tokens, phone-width column).
 *  "meridian" is the /work/today tab — the same panels dressed in the workshop skin so it
 *  sits flush with every other sales screen. */
type Variant = "plain" | "meridian";

const TONE_PLAIN: Record<string, string> = {
  good: "var(--success)",
  warn: "var(--warning)",
  crit: "var(--danger)",
  info: "var(--info)",
};
const TONE_KARGAH: Record<string, string> = {
  good: "var(--sage)",
  warn: "var(--amber)",
  crit: "var(--danger)",
  info: "var(--serie-b)",
};

/** A task row keeps local state (hidden while its undo runs), so it is keyed by its task:
 *  keyed by position, the row after a finished task would inherit the finished one's state
 *  and disappear with it when the list refreshes. */
function itemKey(it: BriefingItem, i: number): string {
  return it.action?.kind === "task_outcome" ? `task-${it.action.task_id}` : `at-${i}`;
}

function Item({ item, variant }: { item: BriefingItem; variant: Variant }) {
  if (item.action?.kind === "task_outcome") {
    return <TaskRow taskId={item.action.task_id} customerId={item.action.customer_id} label={item.label} sub={item.sub} snoozable={item.action.snoozable} />;
  }
  if (item.action?.kind === "snapshot") return <CallSnapshotRow customerId={item.action.customer_id} label={item.label} sub={item.sub} />;
  const tone = variant === "meridian" ? TONE_KARGAH : TONE_PLAIN;
  const inner = (
    <span className="flex items-baseline justify-between gap-[var(--space-2)]">
      <span
        className={variant === "meridian" ? "text-[var(--foreground)]" : "text-[var(--foreground)]"}
        style={item.tone ? { color: tone[item.tone] } : undefined}
      >
        {item.label}
      </span>
      {item.sub && (
        <span
          className={
            variant === "meridian"
              ? "text-[length:12px] text-[var(--muted)]"
              : "text-[length:var(--text-xs)] text-[var(--text-faint)]"
          }
        >
          {item.sub}
        </span>
      )}
    </span>
  );
  return (
    <li
      className={
        variant === "meridian"
          ? "border-b border-[var(--border)] py-[10px] last:border-b-0"
          : "border-b border-[var(--border)] py-[var(--space-2)]"
      }
    >
      {item.href ? (
        <Link href={item.href} className="block min-h-11 no-underline hover:opacity-80">
          {inner}
        </Link>
      ) : (
        inner
      )}
    </li>
  );
}

/** The panel's header breakdown — «تأییدشده ۵ · تحویل‌شده ۲».
 *
 *  Deliberately NOT a list item. A summary row and a list row are identical in shape and mean
 *  different things — one counts the other — and giving them the same treatment is precisely
 *  how this panel ended up saying «تأییدشده» once per confirmed order instead of once, in the
 *  header, above the list. */
function Summary({ summary, variant }: { summary?: BriefingItem[]; variant: Variant }) {
  if (!summary || summary.length === 0) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
      {summary.map((s) => (
        <span
          key={s.label}
          className={
            variant === "meridian"
              ? "text-[length:12.5px] text-[var(--muted)]"
              : "text-[length:var(--text-xs)] text-[var(--muted)]"
          }
        >
          {s.label}
          <span className="text-[var(--ink-2)]"> {s.sub}</span>
        </span>
      ))}
    </div>
  );
}

function GoalIndicator({ actual, target, href }: { actual: number; target: number; href?: string }) {
  const limit = Math.max(1, target * 1.2, actual);
  const filled = Math.max(0, actual * 100 / limit);
  return (
    <figure className="goal-indicator">
      <div className="goal-indicator__track" aria-hidden="true">
        <span className="goal-indicator__fill" style={{ inlineSize: `${filled}%` }} />
        <span className="goal-indicator__marker" style={{ insetInlineStart: `${target * 100 / limit}%` }} />
      </div>
      <figcaption><span>فروش ثبت‌شده {faToman(actual)}</span><span>هدف {faToman(target)}</span></figcaption>
      {href && <Link href={href} className="btn ghost touch"><Icon name="wallet" size="sm" /> مشاهدهٔ پورسانت</Link>}
    </figure>
  );
}
const CARD_KEYS = ["credit_waiting"] as const;

export default function Briefing({
  data,
  variant = "plain",
  showCards = true,
}: {
  data: BriefingData;
  variant?: Variant;
  /** Both call sites want the cards; the prop exists so a future embed can opt out. */
  showCards?: boolean;
}) {
  /* `cardFor` is the SAME function the hero uses, so the count on a card and the count in
   * the hero can never disagree. The title travels on the card object rather than being
   * re-derived from the panel key — a card whose title drifts from its own panel is worse
   * than no card at all. */
  const cards: Array<{ title: string; card: BriefingCard }> = showCards
    ? data.panels
        .filter((p) => (CARD_KEYS as readonly string[]).includes(p.key))
        .map((p) => ({ title: p.title, card: cardFor([p]) }))
        .filter((c): c is { title: string; card: BriefingCard } => c.card !== null)
    : [];
  const cardRow =
    cards.length > 0 ? (
      <div className="tiles">
        {cards.map((c) => (
          <BriefingCardTile key={c.title} title={c.title} card={c.card} />
        ))}
      </div>
    ) : null;

  if (data.panels.length === 0) {
    return variant === "meridian" ? (
      <p
        style={{
          fontSize: 13,
          color: "var(--muted)",
          padding: "28px 22px",
          border: "1px dashed var(--border-strong)",
          borderRadius: 14,
        }}
      >
        امروز چیزی نیاز به اقدام شما ندارد.
      </p>
    ) : (
      <p className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border)] p-[var(--space-6)] text-center text-[length:var(--text-sm)] text-[var(--text-faint)]">
        امروز چیزی نیاز به اقدام شما ندارد.
      </p>
    );
  }

  if (variant === "meridian") {
    return (
      <>
        {cardRow}
      <div className="briefing-grid" dir="rtl">
        {data.panels.map((p) => (
          <div key={p.key} className="kblock">
            <div className="bhead">
              <div>
                <h2>{p.title}</h2>
                <Summary summary={p.summary} variant="meridian" />
                {p.more ? <div className="n">+ {p.more} مورد بیشتر</div> : null}
              </div>
            </div>
            {p.monthlyGoal ? <GoalIndicator {...p.monthlyGoal} href={p.items[0]?.href} /> : <ul className="kblock__body m-0 list-none">
              {p.items.map((it, i) => (
                <Item key={itemKey(it, i)} item={it} variant="meridian" />
              ))}
            </ul>}
          </div>
        ))}
      </div>
      </>
    );
  }

  return (
    <div className="flex flex-col gap-[var(--space-4)]" dir="rtl">
      {cardRow}
      {data.panels.map((p) => (
        <section key={p.key} className="rounded-[var(--radius-lg)] border border-[var(--border)] p-[var(--space-3)]">
          <h3 className="sechead__title sechead__title--minor mb-[var(--space-1)]">
            {p.title}
          </h3>
          <Summary summary={p.summary} variant="plain" />
          {p.monthlyGoal ? <GoalIndicator {...p.monthlyGoal} href={p.items[0]?.href} /> : <ul className="m-0 list-none p-0">
            {p.items.map((it, i) => (
              <Item key={itemKey(it, i)} item={it} variant="plain" />
            ))}
          </ul>}
          {p.more ? (
            <p className="m-0 mt-[var(--space-1)] text-[length:var(--text-xs)] text-[var(--muted)]">
              + {p.more} مورد بیشتر
            </p>
          ) : null}
        </section>
      ))}
    </div>
  );
}
