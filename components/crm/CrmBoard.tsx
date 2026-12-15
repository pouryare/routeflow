"use client";

import ScrollFade from "@/components/mobile/ScrollFade";
import { Button } from "@heroui/react";
import { AnswerSearch } from "@/components/tapflow/Answer";
import EmptyState from "@/components/EmptyState";
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/meridian/Icon";
import SectionHead from "@/components/meridian/SectionHead";
import BusinessCard from "./BusinessCard";
import AfterCallFlow from "./AfterCallFlow";
import AddLeadFlow from "./AddLeadFlow";
import { useTutorialData, useTutorials } from "@/components/tutorials/TutorialProvider";
import { useCallReturn } from "./useCallReturn";
import CustomerSheet from "@/components/meridian/CustomerSheet";
import { useNavApp } from "@/components/NavAppSetting";
import { navigateUrl } from "@/lib/navApps";
import type { BusinessRow, CrmView } from "@/lib/repo/crm/businesses";
import { faDigits } from "@/lib/crm/vocab";
import { useFavourites } from "@/lib/useFavourites";
import { toggleFavourite as toggleId } from "@/lib/favourites";
import { useToast } from "@/components/ToastProvider";
import { tehranTodayIso } from "@/lib/jalali";
import Link from "next/link";
import SegmentBar, { type CrmSegmentOption } from "./SegmentBar";
import BulkEditSheet from "./BulkEditSheet";
import CrmPurgeSheet from "./CrmPurgeSheet";
import FollowUpSheet from "./FollowUpSheet";
import { useHydrated } from "@/lib/useHydrated";
import { useIsNarrow } from "@/lib/useIsNarrow";
import { friendlyError } from "@/lib/userMessage";
import { actionsFor } from "@/lib/actionList";
import type { Role } from "@/lib/roles";
import { CUSTOMER_STAGES, SALES_STAGES, isOneOf } from "@/lib/crm/vocab";

const VIEW_LABEL: Record<CrmView, string> = {
  today: "پیگیری امروز", upcoming: "بعدی", first_calls: "در انتظار تماس اول",
  win_back: "تماس مجدد", purchase_unknown: "تاریخ خرید نامشخص", never_purchased: "بدون خرید ثبت‌شده",
  hot: "داغ", my_leads: "سرنخ‌های من", my_customers: "مشتریان من",
  at_risk: "در خطر", unassigned: "بی‌صاحب", all: "همهٔ پرونده‌ها",
};
const FOLLOW_UP_VIEWS: CrmView[] = ["today", "upcoming", "first_calls"];
const WIN_BACK_VIEWS: CrmView[] = ["win_back", "purchase_unknown", "never_purchased"];
const BROWSE_VIEWS: CrmView[] = ["all", "hot", "my_leads", "my_customers", "at_risk", "unassigned"];
const PIPELINE_LABELS = ["سرنخ تازه", "در حال پیگیری", "مشتری", "بسته‌شده"] as const;

function pipelineLane(row: BusinessRow) {
  const stage = isOneOf(SALES_STAGES, row.sales_stage) ? row.sales_stage : "unknown";
  if (row.closed_at || stage === "lost" || stage === "not_interested") return 3;
  if (CUSTOMER_STAGES.includes(stage)) return 2;
  return stage === "unknown" ? 0 : 1;
}

const listKey = (view: CrmView, query: string, segment: number | null) => JSON.stringify([view, query, segment]);

type CallFlow = { kind: "call"; customerId: number; entry: "call" | "talked_now"; open: boolean };
type LeadFlow = { key: string; open: boolean; prefillPhone: string | null };

export default function CrmBoard({ initialRows, initialNextOffset, initialCounts, initialView, canPlan, canPurge, role, bulk, segments = [] }: {
  /** FB36: the company's saved customer segments. */
  segments?: CrmSegmentOption[];
  initialRows: BusinessRow[]; initialCounts: Record<CrmView, number>; initialView: CrmView;
  initialNextOffset: number | null;
  /** The roles whose API lets them add stops to the day plan (MANAGE_ROLES): only they get «انتخاب». */
  canPlan: boolean;
  canPurge: boolean;
  role: Role;
  /** T4: who and which groups the bulk-edit sheet may offer; empty for roles that may not bulk-edit. */
  bulk: { reps: { id: string; label: string }[]; groups: { id: string; label: string }[] };
}) {
  const narrow = useIsNarrow();
  const { active: tutorial } = useTutorials();
  const offerPurge = canPurge && !tutorial;
  const hydrated = useHydrated();
  const [bulkOpen, setBulkOpen] = useState(false);
  const [purgeTarget, setPurgeTarget] = useState<number | "all" | null>(null);
  const [followUps, setFollowUps] = useState<number[] | null>(null);
  const [checkingSelection, setCheckingSelection] = useState(false);
  const selectionRequest = useRef(0);
  const [view, setView] = useState<CrmView>(initialView);
  const [q, setQ] = useState("");
  const [segmentId, setSegmentId] = useState<number | null>(null);
  const [rows, setRows] = useState(initialRows);
  const [layout, setLayout] = useState<"list" | "board">("list");
  const [nextOffset, setNextOffset] = useState(initialNextOffset);
  const [morePending, setMorePending] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const [counts, setCounts] = useState(initialCounts);
  const [loadedKey, setLoadedKey] = useState(() => listKey(initialView, "", null));
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const latestRequest = useRef(0);
  const [highlight, setHighlight] = useState<number | null>(null);
  const [call, setCall] = useState<CallFlow | null>(null);
  const [lead, setLead] = useState<LeadFlow | null>(null);
  const [sheet, setSheet] = useState<{ id: number; name?: string } | null>(null);
  const [navApp] = useNavApp();
  const [favs, toggleFav] = useFavourites();
  const [onlyFavs, setOnlyFavs] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<number[]>([]);
  const [adding, setAdding] = useState(false);
  const toast = useToast();
  const stopSelecting = () => {
    selectionRequest.current += 1;
    setCheckingSelection(false); setSelecting(false); setPicked([]);
  };
  async function addPickedToPlan() {
    if (adding) return;
    setAdding(true);
    const results = await Promise.all(picked.map((id) =>
      fetch("/api/visit-plans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entity_type: "customer", entity_id: id, planned_date: tehranTodayIso() }),
      }).then((r) => r.ok).catch(() => false),
    ));
    const ok = results.filter(Boolean).length;
    toast(ok === picked.length ? `${faDigits(String(ok))} مشتری به برنامهٔ امروز اضافه شد.` : `${faDigits(String(ok))} از ${faDigits(String(picked.length))} مشتری اضافه شد؛ بقیه نشد.`, ok === picked.length ? "success" : "error");
    setAdding(false);
    if (ok === picked.length) stopSelecting();
    else setPicked(picked.filter((_, index) => !results[index]));
  }
  // While a CRM tutorial runs the list shows its «نمونه» rows; the real ones come back after.
  const listed = useTutorialData("crm-rows", rows);
  const mapAction = actionsFor(role, "customer-selection").find((a) => a.id === "customers-on-map");
  const key = listKey(view, q, segmentId);
  const failed = errorKey === key;
  const loading = !failed && loadedKey !== key;
  const shown = loadedKey !== key ? [] : onlyFavs ? listed.filter((r) => favs.includes(r.id)) : listed;
  const filtered = view !== "all" || Boolean(q.trim() || segmentId || onlyFavs);
  const selectionOpen = selecting && picked.length > 0;
  const family = FOLLOW_UP_VIEWS.includes(view) ? FOLLOW_UP_VIEWS : WIN_BACK_VIEWS.includes(view) ? WIN_BACK_VIEWS : BROWSE_VIEWS;
  const showPipeline = family === BROWSE_VIEWS && layout === "board";
  const selectView = (value: CrmView) => { stopSelecting(); setView(value); };
  async function pickAll() {
    const request = ++selectionRequest.current;
    setCheckingSelection(true);
    try {
      const response = await fetch(`/api/crm/businesses?view=${view}&q=${encodeURIComponent(q)}&selection=all${segmentId ? `&segment=${segmentId}` : ""}`);
      const data = await response.json();
      if (!response.ok) throw new Error(friendlyError(data.error, "انتخاب همه انجام نشد"));
      if (request === selectionRequest.current) setPicked(data.ids);
    } catch (error) {
      if (request === selectionRequest.current) toast(error instanceof Error ? error.message : "انتخاب همه انجام نشد", "error");
    } finally {
      if (request === selectionRequest.current) setCheckingSelection(false);
    }
  }

  const load = useCallback(async (v: CrmView, query: string, segment: number | null, signal?: AbortSignal, offset = 0, pageCount = 1) => {
    const request = ++latestRequest.current;
    const requestedKey = listKey(v, query, segment);
    setErrorKey((current) => current === requestedKey ? null : current);
    setMorePending(offset > 0);
    setMoreFailed(false);
    try {
      const base = `/api/crm/businesses?view=${v}&q=${encodeURIComponent(query)}${segment ? `&segment=${segment}` : ""}`;
      const pages = await Promise.all(Array.from({ length: pageCount }, async (_, page) => {
        const response = await fetch(`${base}&offset=${offset + page * 50}${page > 0 ? "&counts=skip" : ""}`, { signal });
        const data = await response.json() as { ok?: boolean; rows?: BusinessRow[]; counts?: Record<CrmView, number>; next_offset?: number | null };
        if (!response.ok || !data.ok) throw new Error("CRM list unavailable");
        return data;
      }));
      const data = pages[0];
      if (signal?.aborted || request !== latestRequest.current) return;
      const next = pages.flatMap((page) => page.rows ?? []);
      setRows((current) => offset ? [...current, ...next.filter((row) => !current.some((previous) => previous.id === row.id))] : next);
      setNextOffset(pages.at(-1)?.next_offset ?? null);
      setCounts(data.counts ?? initialCounts);
      setLoadedKey(requestedKey);
    } catch {
      if (!signal?.aborted && request === latestRequest.current) {
        if (offset) setMoreFailed(true);
        else setErrorKey(requestedKey);
      }
    } finally {
      if (request === latestRequest.current) setMorePending(false);
    }
  }, [initialCounts]);

  /* The initial list already came from the server. Later filter changes cancel obsolete requests. */
  const showingInitial = useRef(true);
  useEffect(() => {
    if (showingInitial.current && view === initialView && !q && segmentId === null) return;
    showingInitial.current = false;
    const controller = new AbortController();
    const timer = window.setTimeout(() => void load(view, q, segmentId, controller.signal), q ? 300 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [view, q, segmentId, load, initialView]);

  function logCall(customerId: number) {
    setHighlight(customerId);
    setCall((current) => current?.customerId === customerId && current.entry === "call"
      ? { ...current, open: true } : { kind: "call", customerId, entry: "call", open: true });
  }
  const startCall = useCallReturn(logCall);
  const refreshBusiness = useCallback((id: number) => {
    setHighlight(id);
    void load(view, q, segmentId, undefined, 0, Math.max(1, Math.ceil(rows.length / 50)));
  }, [load, view, q, segmentId, rows.length]);

  const finished = (id: number) => {
    setCall(null);
    refreshBusiness(id);
  };

  const onCall = (row: BusinessRow) => {
    if (call && call.customerId === row.id && !call.open) { setCall({ ...call, open: true }); return; } // resume a draft
    if (row.phone_norm) startCall(row.id, row.phone_norm);
  };
  const onNavigate = (row: BusinessRow) => {
    if (row.lat !== null && row.lng !== null) window.open(navigateUrl(navApp, { lat: row.lat, lng: row.lng }, row.business_name), "_blank", "noopener");
  };
  const renderCard = (row: BusinessRow) => (
    <BusinessCard key={row.id} row={row} favourite={favs.includes(row.id)} onFavourite={(r) => toggleFav(r.id)}
      selected={selecting ? picked.includes(row.id) : undefined} onSelect={selecting ? (r) => {
        if (!adding) setPicked((cur) => toggleId(cur, r.id));
      } : undefined} mode={view === "today" || view === "upcoming" ? "next" : "business"}
      workReason={view === "first_calls" ? "تماس اول" : view === "win_back" ? "حداقل شش ماه از آخرین خرید" : undefined}
      onLogCall={row.closed_at || selecting ? undefined : (r) => logCall(r.id)}
      onSchedule={row.closed_at || selecting ? undefined : (r) => setFollowUps([r.id])} highlight={highlight === row.id}
      onCall={onCall} onOpen={(r) => setSheet({ id: r.id, name: r.business_name })} onNavigate={onNavigate}
      onLogVisit={showPipeline ? (r) => setCall({ kind: "call", customerId: r.id, entry: "talked_now", open: true }) : undefined} />
  );

  return (
    <div className={`crm-workspace${sheet ? " crm-workspace--details" : ""}`} data-preline-demo>
    <div className={`crm-board${selectionOpen ? " crm-board--selecting" : ""}`}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-[1_1_16rem]" data-tour="crm:search">
          <AnswerSearch
            value={q}
            onChange={(value) => { stopSelecting(); setQ(value); }}
            label="جستجوی مشتری"
            placeholder="جستجو نام، تلفن، محله… یا شهر:تهران"
          />
        </div>
        <Button data-tour="open:add_lead" type="button" variant="primary" className="touch crm-create"
          aria-haspopup="dialog" isDisabled={!hydrated} onPress={() => setLead({ key: crypto.randomUUID(), open: true, prefillPhone: null })}>
          <Icon name="plus" size="md" />
          افزودن سرنخ یا مشتری
        </Button>
      </div>
      <nav className="crm-workspace__views" aria-label="بخش‌های مشتریان">
        {[FOLLOW_UP_VIEWS, WIN_BACK_VIEWS, BROWSE_VIEWS].map((group) => (
          <Button key={group[0]} data-tour={group === WIN_BACK_VIEWS ? "crm:win-back" : undefined} className="touch" variant={family === group ? "primary" : "secondary"}
            aria-pressed={family === group} onPress={() => selectView(group[0])}>
            <Icon name={group === BROWSE_VIEWS ? "list" : group === WIN_BACK_VIEWS ? "phone" : "calendar"} size="sm" />
            {VIEW_LABEL[group[0]]}</Button>
        ))}
        {offerPurge && <Button variant="secondary" className="touch" aria-haspopup="dialog" isDisabled={!hydrated}
          onPress={() => setPurgeTarget("all")}><Icon name="trash" size="sm" /> حذف همهٔ پرونده‌های شرکت</Button>}
        {canPlan && <Link href="/crm/data-quality" className="btn ghost touch" data-tour="crm:review"><Icon name="clipboard" size="sm" /> نیاز به بررسی</Link>}
      </nav>
      {family === BROWSE_VIEWS && <div className="flex flex-wrap gap-2" role="group" aria-label="چیدمان مشتریان">
        <Button variant={layout === "list" ? "primary" : "secondary"} className="touch" aria-pressed={layout === "list"} onPress={() => setLayout("list")}>
          <Icon name="list" size="sm" /> فهرست
        </Button>
        <Button variant={layout === "board" ? "primary" : "secondary"} className="touch" aria-pressed={layout === "board"} onPress={() => setLayout("board")}>
          <Icon name="grid" size="sm" /> تابلو
        </Button>
      </div>}
      <details className="card crm-filters p-2" open>
      <summary className="touch cursor-pointer"><Icon name="filter" size="sm" /> فیلترهای مشتریان</summary>
      <ScrollFade className="crm-views" role="group" aria-label="نمای فهرست" tour="crm:views">
        {family.map((v) => (
          <button key={v} type="button" aria-pressed={view === v} onClick={() => selectView(v)}>
            <Icon name="user" size="md" />
            {VIEW_LABEL[v]}<i>{faDigits(String(counts[v] ?? 0))}</i>
          </button>
        ))}
        <button type="button" aria-pressed={onlyFavs} onClick={() => { stopSelecting(); setOnlyFavs((v) => !v); }}>
          <Icon name="heart" size="md" filled={onlyFavs} />
          دلخواه‌ها<i>{faDigits(String(favs.length))}</i>
        </button>
      </ScrollFade>
      {family === WIN_BACK_VIEWS && <p className="m-2 text-sm text-text-muted">
        {view === "win_back" ? "مشتریانی که آخرین خرید تحویل‌شدهٔ آن‌ها دست‌کم شش ماه پیش بوده است." : view === "purchase_unknown"
          ? "مشتریان فعلی که تاریخ خرید ثبت‌شده ندارند." : "سرنخ‌هایی که خرید تحویل‌شده‌ای برایشان ثبت نشده است."}
      </p>}
      <SegmentBar q={q} view={view} viewLabel={VIEW_LABEL[view]} segments={segments} segmentId={segmentId}
        onQuery={(value) => { stopSelecting(); setQ(value); }}
        onSegment={(segment) => {
          stopSelecting();
          setSegmentId(segment?.id ?? null);
          if (segment?.crmView) { setView(segment.crmView); setQ(segment.crmSearch ?? ""); }
        }} canSave={!onlyFavs} canShare={canPlan} />
      </details>
      {(canPlan || (shown.length > 0 && mapAction && !selectionOpen)) ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label="عملیات فهرست مشتریان">
          {shown.length > 0 && mapAction && !selectionOpen ? (
            <Link href={mapAction.href!(shown.map((r) => r.id))} prefetch={false} className="btn ghost touch" data-tour="crm:on-map">
              <Icon name={mapAction.icon} size="md" />
              فهرست روی نقشه
            </Link>
          ) : null}
          {canPlan ? (
            <Button variant="secondary" className="touch" aria-pressed={selecting} isDisabled={adding}
              onPress={() => (selecting ? stopSelecting() : setSelecting(true))}>
              <Icon name={selecting ? "x" : "check"} size="md" />
              {selecting ? "لغو انتخاب" : "انتخاب"}
            </Button>
          ) : null}
          {selecting && shown.length > 0 && <>
            <Button variant="secondary" className="touch" onPress={() => setPicked(shown.map((row) => row.id))}>
              <Icon name="check" size="sm" /> انتخاب موارد نمایش‌داده‌شده
            </Button>
            {!onlyFavs && <Button variant="secondary" className="touch" isDisabled={checkingSelection || loading}
              onPress={() => void pickAll()}><Icon name="check" size="sm" /> انتخاب همهٔ نتایج فیلتر</Button>}
          </>}
        </div>
      ) : null}
      <div className="crm-list" data-tour="crm:list" aria-busy={loading}>
        {failed ? (
          <EmptyState icon="warn" title="فهرست مشتریان بارگذاری نشد"
            action={<Button variant="secondary" className="touch" onPress={() => void load(view, q, segmentId)}>
              <Icon name="refresh" size="sm" /> بارگذاری دوباره فهرست
            </Button>} />
        ) : loading ? (
          <p className="tf-sub p-4" role="status">در حال بارگذاری فهرست مشتریان…</p>
        ) : shown.length === 0 ? (
          <EmptyState icon={filtered ? "filter" : "users"} title={view === "today" && !q && !segmentId && !onlyFavs ? "برای امروز کار پیگیری ندارید" : filtered ? "مشتری مطابق فیلترها پیدا نشد" : "هنوز مشتری ثبت نشده است"}
            action={filtered ? <Button variant="secondary" className="touch" onPress={() => {
              setView("all"); setQ(""); setSegmentId(null); setOnlyFavs(false); stopSelecting();
            }}>
              <Icon name="x" size="sm" /> پاک کردن فیلترها
            </Button> : undefined} />
        ) : null}
        {!failed && view === "today" && shown.length > 0 && (() => {
          const now = new Date().toISOString();
          const overdue = shown.filter((row) => row.next_due_at && row.next_due_at < now);
          const ids = new Set(overdue.map((row) => row.id));
          const groups = [{ label: "عقب‌افتاده", items: overdue }, { label: "امروز", items: shown.filter((row) => !ids.has(row.id)) }];
          return groups.map(({ label, items }) =>
            items.length > 0 && <section className="crm-list" key={label}>
              <SectionHead as="h3" title={label} className="crm-workspace__section" />{items.map(renderCard)}
            </section>);
        })()}
        {!failed && view !== "today" && !showPipeline && shown.map(renderCard)}
        {!failed && showPipeline && shown.length > 0 && <div className="crm-pipeline">
          {PIPELINE_LABELS.map((label, index) => {
            const lane = shown.filter((row) => pipelineLane(row) === index);
            return <section key={label} className="crm-pipeline__lane" aria-label={label}>
              <h3>{label} <span>{faDigits(String(lane.length))}</span></h3>
              {lane.length ? lane.map(renderCard) : <p className="text-sm text-text-muted">موردی در این مرحله نیست.</p>}
            </section>;
          })}
        </div>}
        {!failed && !loading && nextOffset !== null && <div className="flex flex-wrap items-center gap-2">
          {moreFailed && <p role="alert" className="text-crit">مشتریان بیشتر بارگذاری نشدند.</p>}
          <Button variant="secondary" className="touch" isDisabled={morePending}
            onPress={() => void load(view, q, segmentId, undefined, nextOffset)}>
            <Icon name={moreFailed ? "refresh" : "plus"} size="sm" />
            {morePending ? "در حال بارگذاری…" : moreFailed ? "تلاش دوباره" : "مشتریان بیشتر"}
          </Button>
        </div>}
      </div>

      {call ? (
        <AfterCallFlow
          key={`${call.customerId}-${call.entry}`}
          customerId={call.customerId}
          taskId={rows.find((row) => row.id === call.customerId && row.next_kind === "call")?.next_task_id}
          entry={call.entry}
          open={call.open}
          onHide={() => setCall((c) => (c ? { ...c, open: false } : c))}
          onReopen={() => setCall((c) => (c ? { ...c, open: true } : c))}
          onFinished={finished}
          onRedial={(id, phone) => { setCall(null); startCall(id, phone); }}
          onSpawnLead={(phone) => { setCall(null); setLead({ key: crypto.randomUUID(), open: true, prefillPhone: phone }); }}
        />
      ) : null}
      {lead ? (
        <AddLeadFlow
          key={lead.key}
          open={lead.open}
          prefillPhone={lead.prefillPhone}
          onHide={() => setLead((l) => (l?.key === lead.key ? { ...l, open: false } : l))}
          onReopen={() => setLead((l) => (l?.key === lead.key ? { ...l, open: true } : l))}
          onFinished={refreshBusiness}
          onOpenExisting={(id) => { setLead(null); setSheet({ id }); }}
          onCallNow={(id, phone) => startCall(id, phone)}
          onOpenBusiness={(id) => setSheet({ id })}
          onTalkedNow={(id) => setCall({ kind: "call", customerId: id, entry: "talked_now", open: true })}
        />
      ) : null}
      {selectionOpen ? (
        <div data-has-primary-bar>
          <section aria-label="عملیات مشتریان انتخاب‌شده" className="sticky-action crm-selection">
            <span role="status">{faDigits(String(picked.length))} مشتری انتخاب شده</span>
            <button type="button" className="touch" disabled={adding} onClick={() => void addPickedToPlan()}>
              <Icon name="calendar-plus" size="sm" /> {adding ? "در حال افزودن…" : "افزودن به برنامهٔ امروز"}
            </button>
            <button type="button" className="touch" disabled={adding} onClick={() => setFollowUps(picked)} data-tour="crm:follow-up">
              <Icon name="phone" size="sm" /> زمان‌بندی پیگیری
            </button>
            {(bulk.reps.length > 0 || bulk.groups.length > 0) && (
              <button type="button" className="touch" disabled={adding} onClick={() => setBulkOpen(true)} data-tour="crm:bulk">
                <Icon name="user" size="sm" /> تغییر گروهی
              </button>
            )}
            {offerPurge && picked.length === 1 && (
              <button type="button" className="touch" aria-haspopup="dialog" onClick={() => setPurgeTarget(picked[0])}>
                <Icon name="trash" size="sm" /> حذف پرونده
              </button>
            )}
            {mapAction?.href && (
              <Link href={mapAction.href(picked)} className="touch" prefetch={false} data-tour="crm:on-map">
                <Icon name={mapAction.icon} size="sm" /> روی نقشه
              </Link>
            )}
          </section>
        </div>
      ) : null}
      {offerPurge && purgeTarget !== null && <CrmPurgeSheet target={purgeTarget} onClose={() => setPurgeTarget(null)} onDone={deleted => {
        setPurgeTarget(null); setSheet(null); stopSelecting();
        toast(`${faDigits(String(deleted))} پرونده حذف شد.`, "success"); void load(view, q, segmentId);
      }} />}
      <BulkEditSheet open={bulkOpen} ids={picked} reps={bulk.reps} groups={bulk.groups} onClose={() => setBulkOpen(false)} onDone={() => { setBulkOpen(false); stopSelecting(); void load(view, q, segmentId); }} />
      {followUps && <FollowUpSheet ids={followUps} onClose={() => setFollowUps(null)} onDone={() => {
        setFollowUps(null); stopSelecting(); toast("زمان پیگیری ثبت شد", "success"); void load(view, q, segmentId);
      }} />}
    </div>
      <CustomerSheet customerId={sheet?.id ?? null} fallbackName={sheet?.name} onClose={() => setSheet(null)} placement="crm" onFollowUp={narrow ? undefined : (id) => setFollowUps([id])} />
    </div>
  );
}
