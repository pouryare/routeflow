"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Icon } from "@/components/meridian/Icon";
import RunPill from "@/components/driver/RunPill";
import { runPillOf } from "@/lib/runPill";
import { useRouter } from "next/navigation";
import type { RunDetail, RunStop } from "@/lib/delivery";
import { faToman, faNum } from "@/lib/format";
import { queueSize, subscribe } from "@/lib/deliveryQueue";
import { buildReceipt } from "@/lib/deliveryReceipt";
import DeliveryFlow from "@/components/flows/DeliveryFlow";
import SwipeRow from "@/components/mobile/SwipeRow";
import { useUndoableAction } from "@/components/tapflow/useUndoableAction";
import { useMyPosition } from "@/components/MyPositionProvider";
import { stopAtDoor } from "@/lib/arrival";
import ReceiptPrinter from "@/components/sales/ReceiptPrinter";
import type { InvoiceVia } from "@/lib/invoiceSent";
import type { ReceiptData } from "@/lib/receiptLayout";
import { useDraftScope } from "@/lib/useFormDraft";
import { DRAFT_ACK,type DraftRevision } from "@/lib/offline/draftStorage";
import { useHydrated } from "@/lib/useHydrated";
import { tehranParts } from "@/lib/crm/due";
import { tehranTodayIso } from "@/lib/jalali";
import { openingWarningFromJson, warningText } from "@/lib/openingWarning";
import LateButton from "@/components/driver/LateButton";
import DriverHelp from "@/components/driver/DriverHelp";
import PriorityTag from "@/components/sales/PriorityTag";

/** Online status as an external store rather than effect state.
 *
 *  It is not React's to own -- the browser fires online/offline and navigator.onLine is
 *  the truth. The effect version also carried a real bug: each removeEventListener was
 *  handed a freshly created arrow function, so the offline listener was never removed.
 */
const subscribeOnline = (notify: () => void) => {
  window.addEventListener("online", notify);
  window.addEventListener("offline", notify);
  return () => {
    window.removeEventListener("online", notify);
    window.removeEventListener("offline", notify);
  };
};

/** FB38: the office sees when the paper went out. Best effort; a lost stamp loses nothing else. */
function stampSent(stopId: number, via: InvoiceVia) {
  void fetch(`/api/driver/stops/${stopId}/invoice-sent`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ via }),
  }).catch(() => {});
}

/** The round, one stop at a time.
 *
 *  Built for a phone held in one hand at a doorstep. Recording a stop opens the delivery
 *  tap flow (components/flows/DeliveryFlow.tsx): everything handed over and the full amount
 *  collected is two taps; a shortfall asks only about the lines that were short.
 *
 *  Recording never blocks on the network. The delivery has already happened by the time
 *  the driver types it, so a weak signal must not be able to lose it: the write is
 *  queued locally and sent when it can be, and retried safely because recording a
 *  delivery is a set of assignments rather than increments.
 */
export default function DriverRun({
  run,
  driverName,
  businessName,
  receiptFooter = null,
  failReasons = [],
  lateReasons = [],
}: {
  run: RunDetail;
  driverName: string;
  businessName: string;
  receiptFooter?: string | null;
  failReasons?: { id: number; label: string }[];
  lateReasons?: { id: number; label: string }[];
}) {
  const router = useRouter();
  const [openStop, setOpenStop] = useState<number | null>(null);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const [receiptStop, setReceiptStop] = useState<number | null>(null);
  const [folded, setFolded] = useState(false);

  /* Arrival: when the driver is within 150 m of a pending stop, a one-line banner offers the
     delivery flow for exactly that stop (a banner, not a question). «فعلاً نه» hides it for
     that stop until the page is reloaded; the position watch is the app-wide one. */
  const { position } = useMyPosition();
  const [waved, setWaved] = useState<ReadonlySet<number>>(new Set());
  const [launch, setLaunch] = useState<{ id: number; n: number } | null>(null);
  const here = useMemo(() => (position ? { lat: position.lat, lng: position.lng } : null), [position]);
  const pill = useMemo(() => runPillOf(run.stops), [run.stops]);
  const atDoor = useMemo(() => stopAtDoor(run.stops, here, waved), [run.stops, here, waved]);

  // Both read through useSyncExternalStore: they are external state, and setting them
  // from an effect would cost an extra render pass every time the signal flickers.
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  const scope = useDraftScope();
  const pending = useSyncExternalStore(subscribe,() => scope ? queueSize(scope) : 0,() => 0);

  useEffect(() => {
    if (!scope) return;
    const onAck = (event:Event) => {
      if ((event as CustomEvent<DraftRevision>).detail.key.startsWith(`routeflow.draft.driver-stop.v1:${scope}:`)) router.refresh();
    };
    window.addEventListener(DRAFT_ACK,onAck);
    return () => window.removeEventListener(DRAFT_ACK,onAck);
  },[router,scope]);

  return (
    <div className="flex flex-col gap-[var(--space-3)]">
      <div className="grid grid-cols-3 gap-[var(--space-2)]" data-tour="run-tiles">
        <Tile label="باقی‌مانده" value={faNum(run.remaining)} />
        <Tile label="دریافتی امروز" value={faToman(run.collected_toman)} />
        <Tile label="مانده وصول" value={faToman(run.to_collect_toman)} />
      </div>

      {run.status !== "done" && <DriverHelp />}

      {pill && <RunPill pill={pill} onOpen={(id) => setLaunch((l) => ({ id, n: (l?.n ?? 0) + 1 }))} />}

      {(!online || pending > 0) && (
        <p className="m-0 rounded-[var(--radius-md)] border border-[var(--warning)] p-[var(--space-3)] text-[length:var(--text-xs)] leading-5 text-[var(--warning)]">
          {online
            ? `${faNum(pending)} تحویل هنوز ارسال نشده — به‌محض وصل شدن خودکار ارسال می‌شود.`
            : "اینترنت قطع است. تحویل‌ها ذخیره می‌شوند و بعداً خودکار ارسال می‌شوند."}
        </p>
      )}

      {atDoor && (
        <div className="flex flex-wrap items-center gap-[var(--space-2)] rounded-[var(--radius-lg)] border border-[var(--accent)] bg-[var(--surface-raised)] p-[var(--space-3)]" role="status">
          <span className="min-w-0 flex-1 text-[length:var(--text-sm)] text-[var(--foreground)]">
            به <strong className="text-[var(--accent)]">{atDoor.customer_name}</strong> رسیدید
          </span>
          <button
            type="button"
            onClick={() => setLaunch((l) => ({ id: atDoor.id, n: (l?.n ?? 0) + 1 }))}
            className="inline-flex min-h-[44px] items-center justify-center gap-[var(--space-2)] rounded-[var(--radius-md)] border border-[var(--accent)] bg-[var(--accent)] px-[var(--space-4)] text-[length:var(--text-sm)] font-medium text-accent-ink"
          >
            <Icon name="check" size="md" />
            ثبت تحویل
          </button>
          <button
            type="button"
            onClick={() => setWaved((w) => new Set(w).add(atDoor.id))}
            className="inline-flex min-h-[44px] items-center justify-center gap-[var(--space-2)] rounded-[var(--radius-md)] border border-[var(--border)] px-[var(--space-3)] text-[length:var(--text-sm)] text-[var(--muted)]"
          >
            <Icon name="x" size="md" />
            فعلاً نه
          </button>
        </div>
      )}

      <ul className="flex list-none flex-col gap-[var(--space-2)] p-0">
        {run.stops.map((stop) => (
          <StopCard
            key={stop.id}
            launchN={launch?.id === stop.id ? launch.n : 0}
            stop={stop}
            open={openStop === stop.id}
            onToggle={() => setOpenStop(openStop === stop.id ? null : stop.id)}
            onRecorded={() => router.refresh()}
            onPrint={(data) => { setFolded(false); setReceipt(data); setReceiptStop(stop.id); }}
            runDate={run.run_date}
            driverName={driverName}
            businessName={businessName}
            receiptFooter={receiptFooter}
            failReasons={failReasons}
            lateReasons={lateReasons}
            next={stop.id === run.stops.find((x) => x.status === "pending")?.id}
            lastStop={run.stops.every((s) => s.id === stop.id || s.status !== "pending")}
          />
        ))}
      </ul>

      {receipt && (
        <div className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--surface-raised)] p-[var(--space-4)]">
          <div className="mb-[var(--space-3)] flex items-center justify-between">
            <h2 className="m-0 text-[length:var(--text-base)] text-[var(--foreground)]">رسید</h2>
            <div className="flex gap-[var(--space-2)]">
              <button
                type="button"
                aria-expanded={!folded}
                onClick={() => setFolded((f) => !f)}
                className="touch rounded-[var(--radius-md)] border border-[var(--border)] px-[var(--space-3)] py-[var(--space-1)] text-[length:var(--text-xs)] text-[var(--muted)]"
              >
                <Icon name={folded ? "chevron-down" : "minimize"} size="sm" />
                {folded ? "باز کردن رسید" : "تا کردن رسید"}
              </button>
              <button
                type="button"
                onClick={() => setReceipt(null)}
                className="touch rounded-[var(--radius-md)] border border-[var(--border)] px-[var(--space-3)] py-[var(--space-1)] text-[length:var(--text-xs)] text-[var(--muted)]"
              >
                <Icon name="x" size="sm" />
                بستن رسید
              </button>
            </div>
          </div>
          <div className="foldbill" data-folded={folded}>
            <div className="foldbill__inner">
              <ReceiptPrinter data={receipt} onSent={(via) => receiptStop !== null && stampSent(receiptStop, via)} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-[var(--space-3)] text-center">
      <span className="block text-[length:var(--text-xs)] text-[var(--muted)]">{label}</span>
      <strong className="mt-[var(--space-1)] block text-[length:var(--text-base)] font-medium tabular-nums text-[var(--foreground)]">
        {value}
      </strong>
    </div>
  );
}

function StopCard({
  stop,
  launchN,
  open,
  onToggle,
  onRecorded,
  onPrint,
  runDate,
  driverName,
  businessName,
  receiptFooter,
  failReasons,
  lateReasons,
  next,
  lastStop,
}: {
  stop: RunStop;
  /** Bumped by the arrival banner to open this stop's delivery flow. */
  launchN: number;
  open: boolean;
  onToggle: () => void;
  onRecorded: () => void;
  onPrint: (data: ReceiptData) => void;
  runDate: string;
  driverName: string;
  businessName: string;
  receiptFooter: string | null;
  failReasons: { id: number; label: string }[];
  lateReasons: { id: number; label: string }[];
  /** The stop the driver is heading to: its shop's opening hours are checked against the time now. */
  next: boolean;
  lastStop: boolean;
}) {
  const hydrated = useHydrated();
  const closedNow = (() => {
    if (!hydrated || !next || stop.status !== "pending") return null;
    const p = tehranParts(new Date().toISOString());
    const w = openingWarningFromJson(stop.working_hours_json, tehranTodayIso(), p.h * 60 + p.min);
    return w ? warningText(w) : null;
  })();
  /* The flow remounts per opening (the `key`), which is what gives each visit a fresh set of
   * questions; `flowOpen` only slides the sheet in and out. */
  const [flowOpen, setFlowOpen] = useState(false);
  const [flowKey, setFlowKey] = useState(0);
  const done = stop.status !== "pending";
  /* «بعداً»: a stop that cannot be done now goes to the end of the run (the server keeps it pending),
     held 5 s with undo. */
  const undoable = useUndoableAction();
  const defer = () =>
    undoable.run({
      message: `«${stop.customer_name}» به آخر مسیر رفت`,
      send: async () => {
        const res = await fetch(`/api/driver/stops/${stop.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "defer" }),
        });
        return res.ok ? { ok: true } : { ok: false };
      },
      failure: "توقف جابه‌جا نشد؛ دوباره تلاش کنید",
      onDone: onRecorded,
    });
  /* The arrival banner asks for this stop's flow by bumping `launchN`; adjusting state while
     rendering (not in an effect) opens it once per bump. */
  const [seenLaunch, setSeenLaunch] = useState(0);
  if (launchN !== 0 && launchN !== seenLaunch) {
    setSeenLaunch(launchN);
    setFlowKey((k) => k + 1);
    setFlowOpen(true);
  }
  const startFlow = () => {
    setFlowKey((k) => k + 1);
    setFlowOpen(true);
  };

  return (
    <li className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)]">
      <SwipeRow
        ownButtons={false}
        start={done ? undefined : { label: "ثبت تحویل", icon: "check", run: startFlow }}
        end={done ? undefined : { label: "بعداً این توقف", icon: "arrow-left", run: defer }}
      >
      <button
        type="button"
        data-tour="stop-open"
        onClick={onToggle}
        className="inline-flex items-center justify-center gap-[var(--space-2)] flex w-full items-start justify-between gap-[var(--space-3)] p-[var(--space-4)] text-right"
      >
        <Icon name="check" size="md" />
        <span className="min-w-0">
          <span className="flex items-center gap-[var(--space-2)] truncate text-[length:var(--text-base)] text-[var(--foreground)]">
            {stop.customer_name}
            <PriorityTag priority={stop.priority} />
          </span>
          <span className="mt-[var(--space-1)] block text-[length:var(--text-xs)] text-[var(--muted)]">
            {stop.address ?? "بدون آدرس"}
          </span>
          {closedNow && (
            <span role="status" className="mt-[var(--space-1)] flex items-center gap-[var(--space-1)] text-[length:var(--text-xs)] text-[var(--warning)]">
              <Icon name="warn" size="sm" />
              {closedNow}
            </span>
          )}
        </span>
        <span className="shrink-0 text-left">
          <span className="block tabular-nums text-[length:var(--text-sm)] text-[var(--foreground)]">
            {faToman(stop.total_toman)}
          </span>
          <span
            className="mt-[var(--space-1)] block text-[length:var(--text-xs)]"
            style={{
              color:
                stop.status === "delivered"
                  ? "var(--success)"
                  : stop.status === "refused"
                    ? "var(--danger)"
                    : "var(--text-faint)",
            }}
          >
            {stop.status === "delivered"
              ? "تحویل شد"
              : stop.status === "refused"
                ? "برگشت خورد"
                : "در انتظار"}
          </span>
        </span>
      </button>
      </SwipeRow>

      {open && (
        <div className="border-t border-[var(--border)] p-[var(--space-4)]">
          {stop.window_label || stop.delivery_instructions || stop.order_notes ? (
            <div className="mb-[var(--space-3)] flex flex-col gap-[var(--space-1)] rounded-[var(--radius-md)] border border-[var(--border)] p-[var(--space-3)] text-[length:var(--text-sm)]" data-tour="stop-instructions">
              {stop.window_label ? <span><b>ساعت کار مشتری:</b> {stop.window_label}</span> : null}
              {stop.delivery_instructions ? <span><b>نکتهٔ ثابت:</b> {stop.delivery_instructions}</span> : null}
              {stop.order_notes ? <span><b>یادداشت این سفارش:</b> {stop.order_notes}</span> : null}
            </div>
          ) : null}
          {!done && lateReasons.length > 0 && <LateButton stopId={stop.id} reasons={lateReasons} />}
          {stop.phone && (
            <a
              href={`tel:${stop.phone}`}
              className="mb-[var(--space-3)] inline-flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--border)] px-[var(--space-3)] py-[var(--space-2)] text-[length:var(--text-sm)] text-[var(--accent)] no-underline"
            >
              <Icon name="phone" size="sm" />
              تماس با مشتری
            </a>
          )}

          <ul className="flex list-none flex-col gap-[var(--space-3)] p-0">
            {stop.lines.map((line) => (
              <li key={line.id} className="flex items-center justify-between gap-[var(--space-3)]">
                <div className="min-w-0 flex-1">
                  <span className="block truncate text-[length:var(--text-sm)] text-[var(--foreground)]">
                    {line.product_name}
                  </span>
                  <span className="text-[length:var(--text-xs)] tabular-nums text-[var(--text-faint)]">
                    {line.packaging_name} · سفارش {faNum(line.packs_ordered)} بسته
                  </span>
                </div>
                {done && (
                  <span className="shrink-0 tabular-nums text-[length:var(--text-sm)] text-[var(--foreground)]">
                    تحویل {faNum(line.packs_delivered ?? line.packs_ordered)}
                  </span>
                )}
              </li>
            ))}
          </ul>

          <div className="mt-[var(--space-4)] flex items-end justify-between">
            <span className="text-[length:var(--text-xs)] text-[var(--muted)]">
              {done ? "دریافتی" : "جمع سفارش"}
            </span>
            <strong className="block tabular-nums text-[length:var(--text-base)] text-[var(--foreground)]">
              {faToman(done ? stop.collected_toman : stop.total_toman)}
            </strong>
          </div>

          <div className="mt-[var(--space-4)] flex gap-[var(--space-2)]">
            {!done && (
              <button
                type="button"
                data-tour="stop-deliver"
                onClick={startFlow}
                className="inline-flex items-center justify-center gap-[var(--space-2)] flex-1 rounded-[var(--radius-md)] border border-[var(--accent)] bg-[var(--accent)] px-[var(--space-4)] py-[var(--space-3)] text-[length:var(--text-base)] font-medium text-accent-ink"
              >
                <Icon name="check" size="md" />
                ثبت تحویل این مشتری
              </button>
            )}
            {!done && (
              <button
                type="button"
                data-tour="stop-later"
                onClick={defer}
                className="inline-flex min-h-[44px] items-center justify-center gap-[var(--space-2)] rounded-[var(--radius-md)] border border-[var(--border)] px-[var(--space-4)] text-[length:var(--text-sm)] text-[var(--muted)]"
              >
                <Icon name="clock" size="md" />
                بعداً این توقف
              </button>
            )}
            <button
              type="button"
              data-tour="stop-receipt"
              onClick={() =>
                onPrint(
                  buildReceipt({
                    stop,
                    packs: Object.fromEntries(
                      stop.lines.map((l) => [l.id, l.packs_delivered ?? l.packs_ordered]),
                    ),
                    collectedToman: stop.collected_toman,
                    runDate,
                    driverName,
                    businessName,
                    footer: receiptFooter,
                  }),
                )
              }
              className="rounded-[var(--radius-md)] border border-[var(--border)] px-[var(--space-4)] py-[var(--space-3)] text-[length:var(--text-sm)] text-[var(--muted)]"
            >
              <Icon name="receipt" size="sm" />
              نمایش رسید
            </button>
          </div>
        </div>
      )}

      {flowKey > 0 && (
        <DeliveryFlow
          key={flowKey}
          open={flowOpen}
          stop={stop}
          runDate={runDate}
          driverName={driverName}
          businessName={businessName}
          receiptFooter={receiptFooter}
          failReasons={failReasons}
          onRecorded={onRecorded}
          onPrint={onPrint}
          onClose={() => setFlowOpen(false)}
          onReopen={() => setFlowOpen(true)}
          lastStop={lastStop}
        />
      )}
    </li>
  );
}
