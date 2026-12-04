"use client";

import { CardHelp } from "@/components/meridian/CardHelp";
import { Icon } from "@/components/meridian/Icon";
import { TASK_KIND_TONE, taskKindLabel } from "@/lib/tasks/labels";
import { useCallback, useRef, useState } from "react";
import { faNum } from "@/lib/format";
import type { Board as BoardData } from "@/lib/repo/board";
import type { TaskCard } from "@/lib/repo/taskCard";
import { lanesFor, movePatch, type BoardView } from "@/lib/tasks/lenses";
import CustomerSheet from "@/components/meridian/CustomerSheet";
import OutcomeFlow from "@/components/flows/OutcomeFlow";
import { useCardDrag } from "./useCardDrag";
import BoardMobile from "./BoardMobile";
import Avatar from "@/components/meridian/Avatar";
import Pocketed from "@/components/meridian/Pocketed";
import SmartPicker from "@/components/mobile/SmartPicker";

const KIND_TONE = TASK_KIND_TONE as Record<string, string>;
const WF_KINDS: { key: string; label: string }[] = [
  { key: "outreach", label: "پیگیری تماس" },
  { key: "order", label: "سفارش" },
  { key: "visit", label: "بازدید" },
];

export default function Board({
  initialBoard,
  initialView,
  mobileMode,
}: {
  initialBoard: BoardData;
  initialView: BoardView;
  mobileMode: "pager" | "stack";
}) {
  const [view, setView] = useState<BoardView>(initialView);
  const [wfKind, setWfKind] = useState<string>(initialBoard.kind ?? "outreach");
  const [board, setBoard] = useState<BoardData>(initialBoard);
  const [custId, setCustId] = useState<number | null>(null);
  const [menuId, setMenuId] = useState<number | null>(null);
  /* The card whose closing is waiting for an outcome. `key` remounts the sheet per ask so each
     starts on its question; `open` only slides it in and out. */
  const [outcomeFor, setOutcomeFor] = useState<{ cardId: number; toLane: string; key: number; open: boolean } | null>(null);
  const outcomeKey = useRef(0);
  const [log, setLog] = useState<string>("");
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const activeView = useRef({ view: initialView, kind: initialBoard.kind ?? "outreach" });
  const latestLoad = useRef(0);
  const pendingMoves = useRef(new Set<number>());

  const refetch = useCallback(
    async (v: BoardView, k: string) => {
      const request = ++latestLoad.current;
      const qs = new URLSearchParams({ view: v });
      if (v === "workflow") qs.set("kind", k);
      try {
        const response = await fetch(`/api/board?${qs}`);
        const data = await response.json() as { ok: boolean; board?: BoardData };
        if (!response.ok || !data.ok || !data.board) throw new Error("Board unavailable");
        if (request === latestLoad.current) setBoard(data.board);
      } catch {
        if (request === latestLoad.current) setLog("تابلو به‌روز نشد؛ نما را دوباره انتخاب کنید.");
      }
    },
    []
  );

  /* A view or workflow switch refetches from the handler that made it, not from an effect
     watching the state: the effect set state on every render that followed it, and the
     first board already arrives from the server, so there is nothing to fetch on mount. */
  const pickView = (v: BoardView) => {
    activeView.current = { view: v, kind: wfKind };
    setView(v);
    void refetch(v, wfKind);
  };
  const pickKind = (k: string) => {
    activeView.current = { view: "workflow", kind: k };
    setWfKind(k);
    void refetch("workflow", k);
  };

  const commitMove = useCallback(
    async (card: TaskCard, toLane: string, outcomeCode?: string) => {
      if (pendingMoves.current.has(card.id)) return;
      pendingMoves.current.add(card.id);
      setMenuId(null);
      setOutcomeFor(null);
      setLog("در حال انتقال کار…");
      try {
        const response = await fetch(`/api/tasks/${card.id}/move`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ view, to_lane: toLane, outcome_code: outcomeCode }),
        });
        const data = await response.json() as { ok?: boolean };
        if (!response.ok || !data.ok) throw new Error("Move failed");
        const label = lanesFor(view, card.kind).find((lane) => lane.id === toLane)?.label ?? toLane;
        setLog(`«${card.title}» به «${label}» منتقل شد.`);
      } catch {
        setLog(`انتقال «${card.title}» انجام نشد؛ دوباره تلاش کنید.`);
      } finally {
        pendingMoves.current.delete(card.id);
        await refetch(activeView.current.view, activeView.current.kind);
      }
    },
    [view, refetch]
  );

  /** A drop into a lane that closes an outreach task asks for an outcome first (reusing
   *  the /start chips); every other move commits straight away. */
  const move = useCallback(
    (card: TaskCard, toLane: string) => {
      const patch = movePatch(card, view, toLane, new Date().toISOString());
      if (patch.status === "done" && card.kind === "outreach") {
        setMenuId(null);
        outcomeKey.current += 1;
        setOutcomeFor({ cardId: card.id, toLane, key: outcomeKey.current, open: true });
        return;
      }
      void commitMove(card, toLane);
    },
    [view, commitMove]
  );

  const drag = useCardDrag<TaskCard>({
    resolveLane: (x, y) =>
      (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>("[data-lane]")
        ?.dataset.lane ?? null,
    onDrop: (card, _from, to) => void move(card, to),
  });

  const cards = board.lanes.flatMap((lane) => lane.cards);
  const people = [...new Map(cards.flatMap((card) => card.assignee
    ? [[String(card.assignee.id), { id: String(card.assignee.id), label: card.assignee.name }] as const] : [])).values()];
  const lanes = assigneeIds.length === 0 ? board.lanes : board.lanes.map((lane) => {
    const visible = lane.cards.filter((card) => card.assignee && assigneeIds.includes(String(card.assignee.id)));
    return { ...lane, cards: visible, total: visible.length };
  });
  const outcomeCard = outcomeFor ? cards.find((card) => card.id === outcomeFor.cardId) ?? null : null;
  const boardCls = `board${lanes.length >= 4 ? " pipe" : ""}`;

  const toolbar = (
    <div className="bhead" style={{ paddingBottom: 8 }}>
      <div className="acts">
        {(["status", "time", "workflow"] as BoardView[]).map((v) => (
          <button
            key={v}
            type="button"
            className={`btn ${view === v ? "solid" : "ghost"}`}
            aria-pressed={view === v}
            onClick={() => pickView(v)}
          >
            <Icon name="grip-vertical" size="md" />
            {v === "status" ? "وضعیت" : v === "time" ? "زمان" : "گردش‌کار"}
          </button>
        ))}
      </div>
      {view === "workflow" ? (
        <div className="acts">
          {WF_KINDS.map((k) => (
            <button
              key={k.key}
              type="button"
              className={`btn ${wfKind === k.key ? "solid" : "ghost"}`}
              aria-pressed={wfKind === k.key}
              onClick={() => pickKind(k.key)}
            >
              <Icon name="package" size="md" />
              {k.label}
            </button>
          ))}
        </div>
      ) : (
        <span className="n" style={{ fontFamily: "var(--fa)" }}>
          بکشید و رها کنید — یا از منوی هر کارت
        </span>
      )}
    </div>
  );

  return (
    <div className="kblock" style={{ marginTop: 16 }} data-preline-demo>
      <div className="bhead">
        <div>
          <h2>تختهٔ کارها</h2>
          <div className="n">
            {faNum(lanes.reduce((s, l) => s + l.total, 0))} کار
            {view === "workflow" && board.hiddenCount > 0
              ? ` · ${faNum(board.hiddenCount)} کار از نوع‌های دیگر پنهان است`
              : ""}
          </div>
        </div>
        <CardHelp id="card.board" />
      </div>
      {toolbar}
      {(people.length > 0 || assigneeIds.length > 0) && <div className="flex flex-wrap items-center gap-2 px-3 pb-2">
        <SmartPicker scope="task-board-participants" label="مسئولان کارها" items={people} multiple={assigneeIds} value=""
          onChange={(id) => setAssigneeIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])}
          renderLabel={(person) => <span className="flex items-center gap-2">
            <Avatar userId={Number(person.id)} name={person.label} size={26} /> {person.label}
          </span>} />
        {people.filter((person) => assigneeIds.includes(person.id)).map((person) => (
          <button key={person.id} className="btn ghost touch" type="button" aria-label={`برداشتن فیلتر ${person.label}`}
            onClick={() => setAssigneeIds((current) => current.filter((id) => id !== person.id))}>
            <Icon name="x" size="sm" />{person.label}
          </button>
        ))}
        {assigneeIds.length > 0 && <button className="btn ghost touch" type="button" onClick={() => setAssigneeIds([])}>
          <Icon name="x" size="sm" /> پاک کردن فیلتر
        </button>}
      </div>}

      {/* Both layouts are in the markup and a media query picks one (see `.board-mobile` /
          `.board-desktop` in globals.css). Choosing in JS meant a phone first painted the desk
          board and swapped after hydration. */}
      <div className="board-mobile">
        <BoardMobile
          lanes={lanes}
          view={view}
          initialMode={mobileMode}
          onMove={move}
          onCustomer={setCustId}
        />
      </div>
      <div className="board-desktop">
        <>
          <div className={boardCls} style={{ padding: "6px 24px 20px" }}>
            {lanes.map((lane) => (
              <section
                key={lane.id}
                data-lane={lane.id}
                aria-label={lane.label}
                className={`col${drag.hoverLane === lane.id && drag.drag ? " over" : ""}`}
              >
                <div className="colhead">
                  <div className="t">
                    <span
                      className="st"
                      style={{
                        background:
                          lane.id === "done" || lane.id === "delivered"
                            ? "var(--sage)"
                            : "var(--accent)",
                      }}
                      aria-hidden
                    />
                    {lane.label}
                  </div>
                  <span className="c">{faNum(lane.total)}</span>
                </div>

                {lane.cards.map((card) => (
                  <Pocketed
                    key={card.id}
                    papers={card.customer ? 1 : 0}
                    tone={lane.id === "done" || lane.id === "delivered" ? "good" : undefined}
                    fan={false}
                  >
                  <div
                    className={`task${drag.drag?.item.id === card.id ? " dragging" : ""}`}
                    {...drag.bind(card, lane.id)}
                  >
                    <div className="top">
                      <span
                        className="n"
                        style={{ color: `var(--${KIND_TONE[card.kind] ?? "muted"})`, fontSize: 11 }}
                      >
                        {taskKindLabel(card.kind)}
                        {card.recur ? <Icon name="repeat" size="sm" label="تکرارشونده" /> : null}
                      </span>
                      {card.priority === "CRITICAL" || card.priority === "HIGH" ? (
                        <span
                          className="st"
                          style={{
                            background:
                              card.priority === "CRITICAL" ? "var(--danger)" : "var(--amber)",
                          }}
                          aria-hidden
                        />
                      ) : null}
                    </div>
                    <div className="n" style={{ marginTop: 4 }}>
                      {card.title}
                    </div>
                    <div className="m">
                      {card.customer ? (
                        <button
                          type="button"
                          className="inline-flex items-center justify-center gap-[var(--space-2)] more"
                          style={{ border: 0, background: "none", padding: 0, cursor: "pointer" }}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!drag.isSuppressed()) setCustId(card.customer!.id);
                          }}
                        >
                          <Icon name="package" size="md" />
                          {card.customer.name}
                        </button>
                      ) : null}
                      {card.assignee ? (
                        <span className="asg" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                          <Avatar userId={card.assignee.id} name={card.assignee.name} size={18} />
                          {card.assignee.name}
                        </span>
                      ) : null}
                    </div>

                    <div className="top" style={{ marginTop: 8 }}>
                      <span style={{ color: "var(--border-strong)", letterSpacing: -2 }} aria-hidden>
                        ⋮⋮
                      </span>
                      <button
                        type="button"
                        aria-label={`انتقال ${card.title}`}
                        aria-expanded={menuId === card.id}
                        aria-controls={menuId === card.id ? `move-task-${card.id}` : undefined}
                        id={`move-task-trigger-${card.id}`}
                        className="touch inline-flex items-center gap-2"
                        style={{
                          border: "1px solid var(--border-strong)",
                          background: "var(--surface-secondary)",
                          color: "var(--muted)",
                          borderRadius: 7,
                          padding: "2px 8px",
                          cursor: "pointer",
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!drag.isSuppressed())
                            setMenuId(menuId === card.id ? null : card.id);
                        }}
                      >
                        <Icon name="more" size="sm" /> انتقال
                      </button>
                    </div>

                    {menuId === card.id ? (
                      <div
                        id={`move-task-${card.id}`}
                        role="group"
                        aria-label="مقصد انتقال"
                        onKeyDown={(event) => {
                          if (event.key !== "Escape") return;
                          event.preventDefault();
                          event.stopPropagation();
                          document.getElementById(`move-task-trigger-${card.id}`)?.focus();
                          setMenuId(null);
                        }}
                        style={{
                          marginTop: 8,
                          borderTop: "1px dashed var(--border-strong)",
                          paddingTop: 8,
                        }}
                      >
                        <div style={{ fontSize: 10.5, color: "var(--muted)", marginBottom: 5 }}>
                          انتقال به:
                        </div>
                        {lanesFor(view, card.kind)
                          .filter((l) => l.id !== lane.id)
                          .map((l) => (
                            <button
                              key={l.id}
                              type="button"
                              className="touch"
                              onClick={(e) => {
                                e.stopPropagation();
                                document.getElementById(`move-task-trigger-${card.id}`)?.focus();
                                void move(card, l.id);
                              }}
                              style={{
                                display: "block",
                                width: "100%",
                                textAlign: "start",
                                border: "1px solid var(--border)",
                                background: "var(--surface-secondary)",
                                color: "var(--foreground)",
                                borderRadius: 7,
                                padding: "6px 9px",
                                fontSize: 12,
                                marginBottom: 4,
                                cursor: "pointer",
                              }}
                            >
                              <Icon name="arrow-left" size="sm" /><span className="me-2 inline-block size-2 rounded-full" aria-hidden="true"
                                style={{ background: l.id === "done" || l.id === "delivered" ? "var(--success)" : "var(--accent)" }} />
                              {l.label}
                            </button>
                          ))}
                      </div>
                    ) : null}
                  </div>
                  </Pocketed>
                ))}

                {lane.cards.length === 0 ? (
                  <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>در این ستون کاری نیست.</p>
                ) : null}
              </section>
            ))}
          </div>

          {drag.drag ? (
            <div
              className="task"
              aria-hidden
              style={{
                position: "fixed",
                zIndex: 90,
                pointerEvents: "none",
                left: drag.drag.x - drag.drag.dx,
                top: drag.drag.y - drag.drag.dy,
                width: drag.drag.width,
                boxShadow: "var(--sh-3)",
                transform: "rotate(-2deg) scale(1.03)",
                margin: 0,
              }}
            >
              <div className="n">{drag.drag.item.title.slice(0, 30)}</div>
            </div>
          ) : null}
        </>
      </div>

      <div className="hint" role="status">
        {log ? <span>{log}</span> : <span>یک کارت را جابه‌جا کنید تا در هر سه نما هم‌گام شود.</span>}
      </div>

      {outcomeFor && outcomeCard ? (
        <OutcomeFlow
          key={outcomeFor.key}
          open={outcomeFor.open}
          taskLabel={outcomeCard.title}
          allowNone
          decide={async (code) => {
            await commitMove(outcomeCard, outcomeFor.toLane, code ?? undefined);
            return { ok: true };
          }}
          onClose={() => setOutcomeFor((o) => (o ? { ...o, open: false } : o))}
          onReopen={() => setOutcomeFor((o) => (o ? { ...o, open: true } : o))}
        />
      ) : null}

      <CustomerSheet customerId={custId} onClose={() => setCustId(null)} />
    </div>
  );
}
