"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/meridian/Icon";
import { useRouter } from "next/navigation";
import { ACTION_LABEL, needsAsk } from "@/lib/flows/orderAction";
import { useUndoableAction } from "@/components/tapflow/useUndoableAction";
import OrderActionFlow from "@/components/flows/OrderActionFlow";
import ActivityTimeline from "@/components/ActivityTimeline";
import {
  legalOrderActions,
  withinReopenWindow,
  ORDER_STATUS_LABEL,
  type OrderStatus,
  type OrderAction,
  type OrderRole,
} from "@/lib/orderStateMachine";

/** D31: «بازگشایی» shows only while the server would let it through: within the window after the
 *  last cancellation, and never for an order that was delivered. */
function canStillReopen(events: { to_status: string; created_at: string }[]): boolean {
  if (events.some((e) => e.to_status === "DELIVERED" || e.to_status === "PARTIALLY_DELIVERED")) return false;
  const cancelled = events.filter((e) => e.to_status === "CANCELLED").map((e) => e.created_at).sort().at(-1) ?? null;
  return withinReopenWindow(cancelled, new Date().toISOString());
}

interface OrderEvent {
  id: number;
  from_status: string | null;
  to_status: string;
  action: string;
  actor_name: string | null;
  reason_label: string | null;
  created_at: string;
}

export default function OrderStatusPanel({
  orderId,
  status,
  role,
}: {
  orderId: number;
  status: string;
  role: OrderRole;
}) {
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);
  const requestKey = `${orderId}:${status}:${attempt}`;
  const [history, setHistory] = useState<{ key: string; events: OrderEvent[]; failed: boolean } | null>(null);
  const recentHistory = history?.key === requestKey ? history : null;
  const events = recentHistory?.events ?? [];
  /* An action that ends something asks why first, in a sheet that remounts per opening (the
     key) and stays mounted after it closes so the undo can reopen it. Every other action is one
     tap with the 5 s undo and no "are you sure?". */
  const { run: runUndoable, pending } = useUndoableAction();
  const [ask, setAsk] = useState<{ key: number; open: boolean; action: OrderAction } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/sales/orders/${orderId}/events`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok || !data.ok || !Array.isArray(data.events)) throw new Error("Order history unavailable");
        if (!controller.signal.aborted) {
          const events = (data.events as OrderEvent[]).sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id);
          setHistory({ key: requestKey, events, failed: false });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setHistory({ key: requestKey, events: [], failed: true });
      });
    return () => controller.abort();
  }, [orderId, requestKey]);

  const actions = legalOrderActions(status as OrderStatus, role).filter(
    (a) => a !== "flagCredit" && (a !== "reopen" || canStillReopen(events)),
  );

  function run(action: OrderAction) {
    if (needsAsk(action)) {
      setAsk((a) => ({ key: (a?.key ?? 0) + 1, open: true, action }));
      return;
    }
    runUndoable({
      message: `${ACTION_LABEL[action]} ثبت شد`,
      failure: "وضعیت سفارش تغییر نکرد. اینترنت را بررسی کنید و دوباره تلاش کنید.",
      send: async () => {
        const res = await fetch(`/api/sales/orders/${orderId}/transition`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        });
        if (res.ok) return { ok: true };
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        return { ok: false, error: j.error };
      },
      onDone: () => router.refresh(),
    });
  }

  return (
    <section className="flex flex-col gap-[var(--space-3)]">
      <OrderTracker status={status} />
      <div className="flex flex-wrap items-center gap-[var(--space-2)]">
        <span className="text-[length:var(--text-sm)] font-medium text-[var(--foreground)]">
          وضعیت: {ORDER_STATUS_LABEL[status as OrderStatus] ?? status}
        </span>
        {actions.map((a) => (
          <button
            key={a}
            type="button"
            disabled={pending}
            onClick={() => run(a)}
            className="inline-flex min-h-[44px] items-center justify-center gap-[var(--space-2)] rounded-[var(--radius-md)] border border-[var(--border)] px-[var(--space-4)] text-[length:var(--text-sm)] text-[var(--foreground)] hover:bg-[var(--surface-secondary)] disabled:opacity-50"
          >
            <Icon name="package" size="sm" />
            {ACTION_LABEL[a]}
          </button>
        ))}
      </div>
      {ask && (
        <OrderActionFlow
          key={ask.key}
          open={ask.open}
          orderId={orderId}
          action={ask.action}
          onDone={() => router.refresh()}
          onClose={() => setAsk((a) => (a ? { ...a, open: false } : a))}
          onReopen={() => setAsk((a) => (a ? { ...a, open: true } : a))}
        />
      )}
      <details className="card p-3">
        <summary className="flex min-h-11 cursor-pointer items-center gap-2">
          <Icon name="clock" size="sm" /> سابقهٔ وضعیت سفارش
        </summary>
        {recentHistory === null ? (
          <p role="status">در حال بارگذاری سابقه…</p>
        ) : recentHistory.failed ? (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert">بارگذاری سابقه انجام نشد.</p>
            <button type="button" className="btn ghost touch" onClick={() => setAttempt((n) => n + 1)}>
              <Icon name="refresh" size="sm" /> تلاش دوباره
            </button>
          </div>
        ) : (
          <ActivityTimeline label="تاریخچهٔ وضعیت سفارش" entries={events.map((event) => ({
            id: event.id,
            at: event.created_at,
            title: event.action === "create" ? "ثبت سفارش" : ORDER_STATUS_LABEL[event.to_status as OrderStatus] ?? event.to_status,
            actor: event.actor_name,
            detail: [event.from_status && ORDER_STATUS_LABEL[event.from_status as OrderStatus], event.reason_label].filter(Boolean).join(" · "),
          }))} />
        )}
      </details>
    </section>
  );
}

const checkpoints = [
  { label: "ثبت و بررسی", states: ["DRAFT", "PENDING_REVIEW", "PENDING_CREDIT", "ON_HOLD"] },
  { label: "آماده‌سازی", states: ["CONFIRMED", "PLANNED", "READY"] },
  { label: "ارسال", states: ["OUT_FOR_DELIVERY"] },
  { label: "تحویل", states: ["DELIVERED", "PARTIALLY_DELIVERED", "CLOSED"] },
];

function OrderTracker({ status }: { status: string }) {
  const current = checkpoints.findIndex((step) => step.states.includes(status));
  const label = ORDER_STATUS_LABEL[status as OrderStatus];
  return (
    <section className="card p-3" aria-labelledby="order-tracker-title">
      <h3 id="order-tracker-title" className="sechead__title">پیشرفت سفارش</h3>
      {current < 0 ? (
        <p className="mt-2 flex items-center gap-2"><Icon name="warn" size="sm" />{label ?? "وضعیت نامشخص"}</p>
      ) : (
        <ol className="order-tracker">
          {checkpoints.map((step, index) => (
            <li key={step.label} aria-current={index === current ? "step" : undefined} data-done={index < current || undefined}>
              <Icon name={index < current ? "check" : index === current ? "flag" : "circle"} size="sm" />
              <span>{step.label}</span>
              {index === current && label !== step.label && <small>{label}</small>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
