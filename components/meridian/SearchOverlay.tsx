"use client";

import { FieldInput } from "@/components/FieldInput";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { FocusScope } from "react-aria";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AnimatePresence, LazyMotion, m as motion, useReducedMotion } from "framer-motion";

const loadMotion = () => import("@/lib/motionFeatures").then((r) => r.default);
import { Icon, type IconName } from "@/components/meridian/Icon";
import type { AppTab } from "@/lib/appNav";
import { DUR, EASE } from "@/lib/motion";
import { normalisePersian } from "@/lib/persian";
import { useTutorials } from "@/components/tutorials/TutorialProvider";
import { TUTORIALS } from "@/lib/tutorials/catalog";
import { actionsFor, matchActions } from "@/lib/actionList";
import { searchTutorials, tutorialsFor } from "@/lib/tutorials/engine";
import {
  MAP_FOCUS_EVENT, MAX_SEARCH_QUERY, MIN_REMOTE_QUERY, RECENT_KEY, moveActive, parseRecent, pushRecent, rankPages,
  type SearchHit, type SearchKind,
} from "@/lib/searchModel";

const KIND_ICON: Record<SearchKind, IconName> = { page: "link", customer: "building", order: "receipt", user: "user", district: "map-pin", note: "clipboard", file: "image", tutorial: "sparkle", action: "plus" };
const SECTION: Record<SearchKind | "recent", string> = {
  recent: "اخیر", page: "صفحه‌ها", district: "مناطق", customer: "مشتریان", order: "سفارش‌ها", user: "ورود به‌جای کاربر", note: "یادداشت‌ها", file: "تصاویر", tutorial: "آموزش", action: "کارها",
};

type Section = { key: SearchKind | "recent"; hits: SearchHit[] };
type Topic = "all" | "page" | "action" | "tutorial" | "records";
const TOPICS: { value: Topic; label: string }[] = [
  { value: "all", label: "همه" },
  { value: "page", label: "صفحه‌ها" },
  { value: "action", label: "کارها" },
  { value: "tutorial", label: "آموزش‌ها" },
  { value: "records", label: "رکوردها" },
];
const RECORD_KINDS = new Set<SearchKind>(["district", "customer", "order", "user", "note", "file"]);
type Remote = { customers: SearchHit[]; orders: SearchHit[]; users: SearchHit[]; districts: SearchHit[]; notes: SearchHit[]; files: SearchHit[] };
const NO_REMOTE: Remote = { customers: [], orders: [], users: [], districts: [], notes: [], files: [] };

/** One search for the whole app (spec D4): pages, customers and orders, full-screen.
 *
 *  Portalled into the `.meridian` root. Rendered in place it would sit inside `.chrome`,
 *  whose `will-change: transform` makes it the containing block for position:fixed, so
 *  a "full-screen" overlay came out header-sized. document.body escapes that but is
 *  outside `.meridian`, where every token lives. The smoke suite measures the box.
 *
 *  Mounted only while open (SearchSlot), so every opening starts clean: empty box, fresh
 *  recents, nothing highlighted. Decisions (ranking, recents, cursor) are in
 *  lib/searchModel.ts; this file renders. */
export default function SearchOverlay({ open, onClose, onExited, scope, tabs, canSearchRecords }: {
  open: boolean;
  onClose: () => void;
  onExited: () => void;
  scope: string;
  tabs: AppTab[];
  canSearchRecords: boolean;
}) {
  const host = useSyncExternalStore(noSubscribe, portalHost, () => null);
  if (!host) return null;
  return createPortal(
    <LazyMotion features={loadMotion}>
      <AnimatePresence onExitComplete={onExited}>
        {open && <Panel key="sov" onClose={onClose} storageKey={`${RECENT_KEY}:${scope}`} tabs={tabs} canSearchRecords={canSearchRecords} />}
      </AnimatePresence>
    </LazyMotion>,
    host,
  );
}

/** The portal target never changes after hydration, so there is nothing to subscribe to;
 *  the server snapshot (null) is what keeps the first client render matching the HTML. */
const noSubscribe = () => () => {};
const portalHost = () => document.querySelector<HTMLElement>(".meridian") ?? document.body;

/** Storage can throw (private mode, blocked site data); a search box that works without
 *  recents beats none. Read once, at mount, which is each opening. */
function readRecent(storageKey: string): SearchHit[] {
  try {
    return parseRecent(localStorage.getItem(storageKey));
  } catch {
    return [];
  }
}

function Panel({ onClose, storageKey, tabs, canSearchRecords }: {
  onClose: () => void;
  storageKey: string;
  tabs: AppTab[];
  canSearchRecords: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const reduce = useReducedMotion();
  const [q, setQ] = useState("");
  const [topic, setTopic] = useState<Topic>("all");
  const [attempt, setAttempt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const [remote, setRemote] = useState<Remote & { for: string; attempt: number; failed: boolean }>({
    ...NO_REMOTE, for: "", attempt: 0, failed: false,
  });
  const [recent] = useState(() => readRecent(storageKey));
  const [cursor, setCursor] = useState<{ i: number; for: string }>({ i: -1, for: "" });
  /* The user whose account the person is about to act as. Nothing is sent until they tap the
     confirm button below: acting as someone else writes records in that person's name. */
  const [asking, setAsking] = useState<SearchHit | null>(null);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState(false);
  /* «چطور…؟»: tutorials the person's role may see, found by their words (idea I2). */
  const { role, start } = useTutorials();

  /* The page behind must not scroll under the overlay. */
  useEffect(() => {
    const html = document.documentElement;
    const prev = html.style.overflow;
    html.style.overflow = "hidden";
    return () => { html.style.overflow = prev; };
  }, []);

  const wantsRemote = canSearchRecords && normalisePersian(q.trim()).length >= MIN_REMOTE_QUERY;

  /* Debounced; each keystroke aborts the request before it, so a slow early answer
     cannot overwrite a later one. The answer is tagged with the query it answers, so a
     stale one is simply not shown rather than cleared with a setState in this effect. */
  useEffect(() => {
    if (!wantsRemote || (topic !== "all" && topic !== "records")) return;
    const ctl = new AbortController();
    const t = window.setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: ctl.signal })
        .then((r) => {
          if (!r.ok) throw new Error("Search request failed");
          return r.json();
        })
        .then((j) => {
          if (!ctl.signal.aborted) {
            setRemote({ customers: j.customers ?? [], orders: j.orders ?? [], users: j.users ?? [], districts: j.districts ?? [], notes: j.notes ?? [], files: j.files ?? [], for: q, attempt, failed: false });
          }
        })
        .catch(() => {
          if (!ctl.signal.aborted) setRemote({ ...NO_REMOTE, for: q, attempt, failed: true });
        });
    }, 180);
    return () => { window.clearTimeout(t); ctl.abort(); };
  }, [q, wantsRemote, topic, attempt]);

  const showRemote = wantsRemote && (topic === "all" || topic === "records");
  const fresh = showRemote && remote.for === q && remote.attempt === attempt;
  const loading = showRemote && !fresh;
  const failed = fresh && remote.failed;

  const tutorialHits: SearchHit[] = useMemo(
    () => {
      if (!role) return [];
      const hits = q.trim() ? searchTutorials(q, role, TUTORIALS) : topic === "tutorial" ? tutorialsFor(role, TUTORIALS) : [];
      return hits.slice(0, 4).map((t) => ({ kind: "tutorial", id: `tutorial:${t.id}`, label: `چطور؟ ${t.title}`, sub: "آموزش", href: "/settings/tutorials" }));
    },
    [role, q, topic],
  );

  /* T14: the shared action list, filtered to what this role's tabs allow. */
  const actionHits: SearchHit[] = useMemo(
    () => {
      if (!role) return [];
      const hits = q.trim() ? matchActions(role, q) : topic === "action" ? actionsFor(role, "ctrlk") : [];
      return hits.slice(0, 6).map((a) => ({ kind: "action", id: `action:${a.id}`, label: a.label, sub: "کار", href: a.href ? a.href([]) : a.tab }));
    },
    [role, q, topic],
  );

  const sections: Section[] = useMemo(() => {
    if (!q.trim()) {
      const readyTabs = tabs.filter((tab) => tab.ready);
      const visibleRecents = recent.filter((hit) => {
        if (hit.kind === "user" || (!canSearchRecords && RECORD_KINDS.has(hit.kind))) return false;
        if (topic === "records") return RECORD_KINDS.has(hit.kind);
        return topic === "all" && (hit.kind !== "page" || readyTabs.some((tab) => tab.href === hit.href));
      });
      const shortcuts: SearchHit[] = readyTabs.filter((tab) => !visibleRecents.some((hit) => hit.href === tab.href))
        .slice(0, 6).map((tab) => ({ kind: "page", id: `page:${tab.href}`, label: tab.label, href: tab.href }));
      return ([
        { key: "recent", hits: visibleRecents },
        { key: "page", hits: topic === "all" || topic === "page" ? shortcuts : [] },
        { key: "action", hits: actionHits },
        { key: "tutorial", hits: tutorialHits },
      ] as Section[]).filter((section) => section.hits.length > 0);
    }
    return ([
      { key: "action", hits: actionHits },
      { key: "page", hits: rankPages(tabs, q) },
      { key: "tutorial", hits: tutorialHits },
      // Districts first among the remote kinds: the code is the shortest thing a rep
      // can type, so "14" should land on the place before on a customer whose name contains 14.
      { key: "district", hits: fresh ? remote.districts : [] },
      { key: "customer", hits: fresh ? remote.customers : [] },
      { key: "order", hits: fresh ? remote.orders : [] },
      { key: "user", hits: fresh ? remote.users : [] },
      // F98: call and visit notes last, after the records themselves.
      { key: "note", hits: fresh ? remote.notes : [] },
      { key: "file", hits: fresh ? remote.files : [] },
    ] as Section[]).filter((s) => s.hits.length > 0 && (
      topic === "all" || s.key === topic || (topic === "records" && s.key !== "recent" && RECORD_KINDS.has(s.key))
    ));
  }, [q, recent, remote, fresh, tabs, tutorialHits, actionHits, topic, canSearchRecords]);

  const flat = useMemo(() => sections.flatMap((s) => s.hits), [sections]);
  /* The highlight belongs to one result list; a new list starts with nothing highlighted. */
  const listKey = flat.map((h) => h.id).join("|");
  const active = cursor.for === listKey ? cursor.i : -1;
  const setActive = (i: number) => setCursor({ i, for: listKey });
  const optionId = (i: number) => `sov-opt-${i}`;

  useEffect(() => {
    if (active >= 0 && document.activeElement === input.current) {
      document.getElementById(optionId(active))?.scrollIntoView({ block: "nearest" });
    }
  }, [active]);

  const startViewingAs = async (hit: SearchHit) => {
    if (switching) return;
    setSwitching(true);
    setSwitchError(false);
    try {
      const response = await fetch("/api/admin/impersonate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: Number(hit.id.split(":")[1]) }),
      });
      if (!response.ok) {
        setSwitchError(true);
        return;
      }
      const { invalidatePrefs } = await import("@/lib/prefsOnce");
      delete document.documentElement.dataset.prelineColor;
      invalidatePrefs();
      onClose();
      router.push("/reports/sales-summary");
      router.refresh();
    } catch {
      setSwitchError(true);
    } finally {
      setSwitching(false);
    }
  };

  const choose = (hit: SearchHit) => {
    /* Login-As acts, it does not navigate: confirm, start it, reload into their view. It
       is never stored as a recent, so it cannot be re-run by a stray Enter later. */
    if (hit.kind === "user") {
      setAsking(hit);
      return;
    }
    /* A tutorial starts where the person is; it walks to its own screen. Never a recent. */
    if (hit.kind === "tutorial") {
      onClose();
      start(hit.id.slice("tutorial:".length));
      return;
    }
    try { localStorage.setItem(storageKey, JSON.stringify(pushRecent(recent, hit))); } catch { /* per-viewer nicety only */ }
    onClose();
    /* Already on the map: hand the customer to it. A push to /crm/coverage-map?c= from /crm/coverage-map changes
       the address bar and nothing else, because the map reads ?c= once, at mount. */
    if (hit.kind === "customer" && pathname === "/crm/coverage-map") {
      window.dispatchEvent(new CustomEvent(MAP_FOCUS_EVENT, { detail: Number(hit.id.split(":")[1]) }));
      return;
    }
    router.push(hit.href);
  };

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (asking || e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive(moveActive(active, 1, flat.length)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive(moveActive(active, -1, flat.length)); }
    else if (e.key === "Enter") {
      const hit = flat[active >= 0 ? active : 0];
      if (hit) { e.preventDefault(); choose(hit); }
    }
  };

  const offsets = sections.map((_, si) => sections.slice(0, si).reduce((n, s) => n + s.hits.length, 0));

  return (
    <FocusScope contain>
    <motion.div
      className="sov"
      role="dialog"
      aria-modal="true"
      aria-label="جستجو"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: reduce ? 0 : DUR.slow, ease: EASE.out }}
      onMouseDown={(e) => { if (!switching && e.target === e.currentTarget) onClose(); }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !switching && !e.nativeEvent.isComposing) {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <motion.div
        className="sov__panel"
        initial={reduce ? false : { y: -12, scale: 0.98 }}
        animate={{ y: 0, scale: 1 }}
        exit={reduce ? undefined : { y: -8, scale: 0.98 }}
        transition={{ duration: reduce ? 0 : DUR.slow, ease: EASE.out }}
      >
        <div className="sov__field">
          <Icon name="search" size="md" />
          <FieldInput
            ref={input}
            autoFocus
            onKeyDown={onKey}
            className="sov__input"
            role="combobox"
            aria-expanded={!asking && flat.length > 0}
            aria-controls={asking ? undefined : "sov-list"}
            aria-activedescendant={!asking && active >= 0 ? optionId(active) : undefined}
            placeholder="جستجوی صفحه، مشتری، سفارش یا تصویر…" aria-label="جستجوی صفحه، مشتری، سفارش یا تصویر"
            maxLength={MAX_SEARCH_QUERY}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <button type="button" className="sov__close sov__close--labelled" aria-label="بستن جستجو" disabled={switching} onClick={onClose}>
            <Icon name="x" size="sm" />
            <span>بستن جستجو</span>
          </button>
        </div>

        {asking ? (
          <div role="group" aria-label="ورود به‌جای کاربر" className="sov__list" style={{ display: "grid", gap: 10, padding: 16 }}>
            <p style={{ margin: 0 }}>
              برنامه را به‌جای «{asking.label}» ببینید؟ تا وقتی «بازگشت به حساب خودم» را نزنید، هر کاری که انجام دهید به نام او ثبت می‌شود.
            </p>
            <button type="button" className="inline-flex items-center justify-center gap-[var(--space-2)] btn solid" disabled={switching} onClick={() => void startViewingAs(asking)}>
              <Icon name="eye" size="md" />
              دیدن برنامه به‌جای «{asking.label}»
            </button>
            <button type="button" className="inline-flex items-center justify-center gap-[var(--space-2)] btn ghost" disabled={switching} onClick={() => { setAsking(null); setSwitchError(false); input.current?.focus(); }}>
              <Icon name="x" size="md" />
              انصراف از ورود به‌جای کاربر
            </button>
            {switching && <p role="status">در حال تغییر حساب…</p>}
            {switchError && <p role="alert">تغییر حساب انجام نشد؛ دوباره تلاش کنید.</p>}
          </div>
        ) : (
        <>
        <div className="sov__topics" role="group" aria-label="موضوع جستجو">
          {TOPICS.filter(({ value }) => canSearchRecords || value !== "records").map(({ value, label }) => (
            <button key={value} type="button" className="btn ghost touch" aria-pressed={value === topic}
              onClick={() => { setTopic(value); setCursor({ i: -1, for: "" }); }}>
              <Icon name="filter" size="sm" /> {label}
            </button>
          ))}
        </div>
        <div id="sov-list" role="listbox" className="sov__list" aria-label="نتیجه‌ها">
          {sections.map((s, si) => (
            <div key={s.key} role="group" aria-label={SECTION[s.key]} className="sov__section">
              <div className="sov__heading">{SECTION[s.key]}</div>
              {s.hits.map((h, hi) => {
                const i = offsets[si] + hi;
                return (
                  <a
                    key={h.id}
                    id={optionId(i)}
                    role="option"
                    tabIndex={-1}
                    aria-selected={i === active}
                    href={h.href}
                    className="sov__opt"
                    onMouseEnter={() => setActive(i)}
                    onClick={(e) => { e.preventDefault(); choose(h); }}
                  >
                    <Icon name={KIND_ICON[h.kind]} size="sm" />
                    <span className="sov__label">{h.label}</span>
                    {h.sub ? <span className="sov__sub">{h.sub}</span> : null}
                  </a>
                );
              })}
            </div>
          ))}
        </div>
        {loading && <p className="sov__empty" role="status">در حال جستجو…</p>}
        {failed && (
          <div className="sov__feedback">
            <p role="alert">جستجوی رکوردها انجام نشد.</p>
            <button type="button" className="btn ghost touch" onClick={() => { input.current?.focus(); setAttempt((n) => n + 1); }}>
              <Icon name="refresh" size="sm" /> تلاش دوباره
            </button>
          </div>
        )}
        {!loading && !failed && flat.length === 0 && (
          <div className="sov__feedback">
            <p role="status">{q.trim() ? "چیزی پیدا نشد" : "نام صفحه، مشتری، شمارهٔ سفارش یا توضیح تصویر را بنویسید"}</p>
            {(q || topic !== "all") && (
              <button type="button" className="btn ghost touch" onClick={() => { setQ(""); setTopic("all"); input.current?.focus(); }}>
                <Icon name="x" size="sm" /> پاک کردن جستجو
              </button>
            )}
          </div>
        )}
        {q.trim() && (
          <div className="sov__feedback">
            <Link href={`/settings/search?${new URLSearchParams({ q: q.trim(), kind: topic })}`}
              onClick={onClose} className="btn ghost touch">
              <Icon name="search" size="sm" /> باز کردن صفحهٔ نتیجه‌ها
            </Link>
          </div>
        )}
        </>
        )}
      </motion.div>
    </motion.div>
    </FocusScope>
  );
}
