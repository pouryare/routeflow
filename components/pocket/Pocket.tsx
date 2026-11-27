"use client";

import { CardHelp } from "@/components/meridian/CardHelp";
import { TASK_KIND_TONE } from "@/lib/tasks/labels";
import { useCallback, useEffect, useRef, useState } from "react";
import { Disclosure } from "@heroui/react";
import Link from "next/link";
import { faNum } from "@/lib/format";
import type { Pocket as PocketData, PocketTeamMember } from "@/lib/repo/pocket";
import type { TaskCard } from "@/lib/repo/taskCard";
import CustomerSheet from "@/components/meridian/CustomerSheet";
import QuickAdd from "./QuickAdd";
import SwipeRow from "@/components/mobile/SwipeRow";
import ReminderFlow from "@/components/flows/ReminderFlow";
import { useIsNarrow } from "@/lib/useIsNarrow";
import AfterCallFlow from "@/components/crm/AfterCallFlow";
import { Icon, type IconName } from "@/components/meridian/Icon";
import { tehranTodayIso } from "@/lib/jalali";
import SnoozeChoices from "@/components/today/SnoozeChoices";

const KIND_TONE = TASK_KIND_TONE as Record<string, string>;
const DUE_LABEL = (c: TaskCard, now = tehranTodayIso()) =>
  c.status === "done"
    ? "انجام‌شده"
    : !c.due_at
      ? "بی‌موعد"
      : c.due_at.slice(0, 10) <= now
        ? "امروز"
        : "این هفته";

const TILE_WASH = ["sand", "mint", "peach", "sky"] as const;
const TILE_ICON: Record<string, IconName> = {
  reminders_today: "bell",
  tasks_today: "check",
  orders_open: "package",
  visits_week: "map-pin",
};

export default function Pocket({
  initial,
  team,
  viewerName,
  canOrder,
  canPlan,
}: {
  initial: PocketData;
  team: PocketTeamMember[];
  viewerName: string;
  /** Offer only what the viewer can open, decided by the page that has the session: a rep
   *  manager cannot record a sale (lib/roles canSell), and only the managers reach the
   *  planner (appNav's `ready`, mirrored by proxy.ts). */
  canOrder: boolean;
  canPlan: boolean;
}) {
  const [data, setData] = useState<PocketData>(initial);
  const [scopeId, setScopeId] = useState<number | null>(null);
  const [custId, setCustId] = useState<number | null>(null);
  const [quick, setQuick] = useState<"reminder" | "note" | null>(null);
  /* On a phone the same two actions open the tap flow instead of the inline form. It stays
     mounted after it closes (`open` false) so «بازگردانی ثبت» can reopen it with its answers;
     a new opening gets a new key and so a fresh set of questions. */
  const narrow = useIsNarrow();
  const [qflow, setQflow] = useState<{ key: number; open: boolean; kind: "reminder" | "note" } | null>(null);
  const openQuick = (kind: "reminder" | "note") => {
    if (narrow) setQflow((f) => ({ key: (f?.key ?? 0) + 1, open: true, kind }));
    else setQuick(kind);
  };
  const [flow, setFlow] = useState<{ customerId: number; taskId: number; open: boolean } | null>(null);

  /* A task that was just finished stays in its place struck through for a moment, then folds into the
     «N انجام‌شده» line (which opens to show the done ones). */
  const [justDone, setJustDone] = useState<TaskCard[]>([]);
  const openIds = useRef(new Set<number>());
  useEffect(() => {
    openIds.current = new Set([...data.today, ...data.week].map((c) => c.id));
  }, [data]);
  const refetch = useCallback(async (userId: number | null) => {
    const qs = userId ? `?user_id=${userId}` : "";
    const res = await fetch(`/api/pocket${qs}`);
    const j = (await res.json()) as { ok: boolean; pocket?: PocketData };
    if (!j.ok || !j.pocket) return;
    const moved = j.pocket.done.filter((c) => openIds.current.has(c.id));
    setData(j.pocket);
    if (moved.length) {
      setJustDone(moved);
      window.setTimeout(() => setJustDone([]), 900);
    }
  }, []);

  function pickScope(id: number | null) {
    setScopeId(id);
    void refetch(id);
  }

  const row = (c: TaskCard) => (
    <SwipeRow
      key={c.id}
      peek="tasks"
      ownButtons={false}
      start={
        c.customer && c.status === "open" && c.kind !== "order" && c.kind !== "delivery_retry"
          ? { label: "ثبت نتیجه", icon: "check", run: () => setFlow({ customerId: c.customer!.id, taskId: c.id, open: true }) }
          : undefined
      }
    >
    <div
      style={{
        display: "flex",
        gap: 11,
        alignItems: "flex-start",
        padding: "10px 2px",
        borderBottom: "1px solid var(--border)",
        fontSize: 12.5,
      }}
    >
      <span
        style={{
          width: 22,
          height: 22,
          borderRadius: 6,
          flex: "none",
          marginTop: 1,
          display: "grid",
          placeItems: "center",
          background: `color-mix(in srgb, var(--${KIND_TONE[c.kind] ?? "muted"}) 18%, transparent)`,
        }}
      >
        <i
          style={{
            width: 8,
            height: 8,
            borderRadius: "50%",
            display: "block",
            background: `var(--${KIND_TONE[c.kind] ?? "muted"})`,
          }}
        />
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        {c.title}
        <div
          style={{
            fontSize: 11,
            color: "var(--muted)",
            marginTop: 3,
            display: "flex",
            gap: 8,
            flexWrap: "wrap",
            alignItems: "center",
          }}
        >
          <span
            style={{
              fontSize: 10.5,
              padding: "2px 8px",
              borderRadius: 999,
              background: "var(--surface-tertiary)",
            }}
          >
            {DUE_LABEL(c)}
          </span>
          {c.recur ? <Icon name="repeat" size="sm" label="تکرارشونده" /> : null}
          {c.customer && c.status === "open" && c.kind !== "order" && c.kind !== "delivery_retry" ? (
            <button data-tour="task-result" type="button" className="inline-flex items-center justify-center gap-[var(--space-2)] btn solid" style={{ padding: "2px 10px", fontSize: 11 }}
              onClick={() => setFlow({ customerId: c.customer!.id, taskId: c.id, open: true })}>
              <Icon name="check" size="md" />
              ثبت نتیجه
            </button>
          ) : null}
          {c.snoozable ? <SnoozeChoices taskId={c.id} onDone={() => void refetch(scopeId)} /> : null}
          {c.customer ? (
            <button
              type="button"
              onClick={() => setCustId(c.customer!.id)}
              style={{
                border: 0,
                background: "none",
                padding: 0,
                cursor: "pointer",
                color: "var(--accent)",
                borderBottom: "1px dashed color-mix(in srgb, var(--accent) 45%, transparent)",
              }}
            >
              <Icon name="package" size="md" />
              {c.customer.name}
            </button>
          ) : null}
        </div>
      </div>
    </div>
    </SwipeRow>
  );

  const group = (title: string, cards: TaskCard[]) =>
    cards.length > 0 ? (
      <div key={title}>
        <div
          style={{
            fontSize: 11.5,
            fontWeight: 600,
            color: "var(--muted)",
            margin: "14px 0 6px",
            textTransform: "uppercase",
            letterSpacing: ".05em",
          }}
        >
          {title} · {faNum(cards.length)}
        </div>
        {cards.map(row)}
      </div>
    ) : null;

  return (
    <div style={{ marginTop: 14 }}>
      <h2 style={{ fontSize: 18 }}>
        کارهای {scopeId ? data.scopeName : viewerName}
      </h2>

      {team.length > 0 ? (
        <div
          style={{
            display: "flex",
            gap: 8,
            overflowX: "auto",
            padding: "10px 0 4px",
          }}
        >
          <button
            type="button"
            className={`choicechip${scopeId === null ? " on" : ""}`}
            onClick={() => pickScope(null)}
            style={scopeId === null ? { borderColor: "var(--accent)" } : undefined}
          >
            <Icon name="user" size="md" />
            خودم
          </button>
          {team.map((m) => (
            <button
              key={m.id}
              type="button"
              className="inline-flex items-center justify-center gap-[var(--space-2)] choicechip"
              onClick={() => pickScope(m.id)}
              style={{
                whiteSpace: "nowrap",
                ...(scopeId === m.id ? { borderColor: "var(--accent)" } : {}),
              }}
            >
              <Icon name="user" size="md" />
              {m.name} <span style={{ color: "var(--muted)" }}>{faNum(m.open)}</span>
            </button>
          ))}
        </div>
      ) : null}

      <div className="acts" style={{ margin: "14px 0 8px" }}>
        <button data-tour="pocket:reminder" type="button" className="inline-flex items-center justify-center gap-[var(--space-2)] btn ghost" onClick={() => openQuick("reminder")}>
          <Icon name="alarm" size="md" />
          ثبت یادآوری
        </button>
        <button data-tour="pocket:note" type="button" className="inline-flex items-center justify-center gap-[var(--space-2)] btn ghost" onClick={() => openQuick("note")}>
          <Icon name="note" size="md" />
          ثبت یادداشت
        </button>
        {canOrder && (
          <Link className="btn ghost" href="/sales/orders/new">
            <Icon name="plus" size="md" />
            ثبت سفارش تازه
          </Link>
        )}
        {canPlan && <Link className="btn ghost" href="/operations/route-planner">
          <Icon name="calendar-plus" size="md" />
          برنامه‌ریزی بازدید
        </Link>}
      </div>

      {quick ? (
        <QuickAdd kind={quick} onClose={() => setQuick(null)} onAdded={() => void refetch(scopeId)} />
      ) : null}
      {qflow ? (
        <ReminderFlow
          key={qflow.key}
          open={qflow.open}
          kind={qflow.kind}
          onAdded={() => void refetch(scopeId)}
          onClose={() => setQflow((f) => (f ? { ...f, open: false } : f))}
          onReopen={() => setQflow((f) => (f ? { ...f, open: true } : f))}
        />
      ) : null}

      <div className="statrow" style={{ marginTop: 14 }}>
        {data.tiles.map((t, i) => (
          <div key={t.key} className={`gcard ${TILE_WASH[i]}`}>
            <div className="ico">
              <Icon name={TILE_ICON[t.key]} size="md" />
            </div>
            <div className="k">{t.label}</div>
            <div className="v">{faNum(t.n)}</div>
            <div className="d">{t.hint}</div>
          </div>
        ))}
      </div>

      <div className="kblock" style={{ marginTop: 16 }}>
        <div className="bhead">
          <div>
            <h2>کارهای من</h2>
            <div className="n">
              {faNum(data.today.length + data.week.length)} کار باز
            </div>
          </div>
          <CardHelp id="card.pocket" />
        </div>
        <div className="kblock__body">
          {group("امروز", data.today)}
          {group("این هفته", data.week)}
          {justDone.map((c) => (
            <div key={c.id} className="strikerow">{row(c)}</div>
          ))}
          {(() => {
            const folded = data.done.filter((c) => !justDone.some((j) => j.id === c.id));
            return folded.length ? (
              <Disclosure className="donefold">
                <Disclosure.Heading>
                  <Disclosure.Trigger className="donefold__btn">
                    <Icon name="check" size="sm" />
                    <span key={folded.length} className="donefold__n">{faNum(folded.length)} انجام‌شده</span>
                    <Icon name="chevron-down" size="sm" className="donefold__chev" />
                  </Disclosure.Trigger>
                </Disclosure.Heading>
                <Disclosure.Content>
                  <div className="donefold__list">{folded.map(row)}</div>
                </Disclosure.Content>
              </Disclosure>
            ) : null;
          })()}
          {data.today.length + data.week.length + data.done.length === 0 ? (
            <p style={{ fontSize: 12, color: "var(--muted)", padding: "14px 0" }}>
              هنوز کاری ندارید. با «ثبت یادآوری» یا «ثبت یادداشت» شروع کنید.
            </p>
          ) : null}
        </div>
      </div>

      {flow ? (
        <AfterCallFlow key={flow.taskId} customerId={flow.customerId} taskId={flow.taskId} open={flow.open}
          onHide={() => setFlow((f) => (f ? { ...f, open: false } : f))}
          onReopen={() => setFlow((f) => (f ? { ...f, open: true } : f))}
          onFinished={() => { setFlow(null); void refetch(scopeId); }} />
      ) : null}
      <CustomerSheet customerId={custId} onClose={() => setCustId(null)} />
    </div>
  );
}
