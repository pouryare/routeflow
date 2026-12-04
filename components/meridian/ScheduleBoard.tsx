"use client";

import Link from "next/link";
import { addDaysIso } from "@/lib/flows/dates";
import { useRouter } from "next/navigation";
import { Button } from "@heroui/react";
import BottomSheet from "@/components/mobile/BottomSheet";
import VisitPlanFlow, { type PlanCustomer } from "@/components/flows/VisitPlanFlow";
import ScheduleVisitEditor from "./ScheduleVisitEditor";
import { CardHelp } from "@/components/meridian/CardHelp";
import { useMemo, useRef, useState } from "react";
import { faNum } from "@/lib/format";
import { faJalaliDate, jalaliMonthKey, jalaliToIsoDate, JALALI_MONTHS, toJalali } from "@/lib/jalali";
import { tripPurpose } from "@/lib/tripPurpose";
import { Icon } from "@/components/meridian/Icon";
import type { IconName } from "@/components/meridian/icon-map";
import { AIR_BAND_LABEL_FA, type AirBand } from "@/lib/weather/openMeteoAir";
import { FieldInput } from "@/components/FieldInput";
import { matchesQuery } from "@/lib/persian";

export interface ScheduleRun {
  id: number;
  run_date: string;
  status: string;
  driver: string;
  stops: number;
}

export interface ScheduleVisit {
  id: number;
  planned_date: string;
  status: string;
  purpose: string | null;
  who: string;
  where_: string | null;
}

/** The month grid plus the day rail — one client component because picking a day on
 *  the calendar has to change what the rail shows. They used to be split across the
 *  server page (which only ever rendered today) and this file (which only tracked a
 *  `sel` class nobody read), so clicking a day repainted the button and nothing else. */
export default function ScheduleBoard({
  jy,
  jm,
  today,
  initialDay,
  canEdit,
  customers,
  leadingBlanks,
  days,
  runs,
  visits,
  marks,
  weather,
  holidays,
  air,
}: {
  jy: number;
  jm: number;
  /** Day-of-month that is today. */
  today: number;
  initialDay?: number;
  canEdit: boolean;
  customers: PlanCustomer[];
  /** Blank cells before day 1, so the week actually aligns. */
  leadingBlanks: number;
  /** Real day count for this month (29–31), not a hardcoded 31. */
  days: number;
  runs: ScheduleRun[];
  visits: ScheduleVisit[];
  /** Day-of-month → dot colours, precomputed once for the whole month. */
  marks: Record<number, string[]>;
  /** Day-of-month → the one weather glyph plus its Persian name. Both, because three
   *  conditions share the `fog` glyph and an unlabelled icon cannot say which. Absent for a
   *  clear day — distinct from a present-but-empty one. */
  weather: Record<number, { icon: IconName; label: string }>;
  /** Day-of-month → the holiday, when that day is one. */
  holidays: Map<number, { title_fa: string; kind: "official" | "commemorative" }>;
  /** Day-of-month → air band. A MODEL estimate, never an official index, so it is rendered
   *  with its Persian label rather than as a bare colour — MASTER.md bans colour as the only
   *  signal, and "a model thinks the air is bad" is precisely the case that rule exists for. */
  air: Record<number, AirBand>;
}) {
  const router = useRouter();
  const [agendaOpen, setAgendaOpen] = useState(false);
  const [agendaMode, setAgendaMode] = useState<"day" | "week" | "search">("day");
  const [eventQuery, setEventQuery] = useState("");
  const [editing, setEditing] = useState<ScheduleVisit | null>(null);
  const [createFlow, setCreateFlow] = useState({ key: 0, open: false });
  const [sel, setSel] = useState(Math.max(1, Math.min(days, initialDay ?? today)));
  const calendar = useRef<HTMLDivElement>(null);
  const selIso = jalaliToIsoDate(jy, jm, sel);

  const visitsForDay = useMemo(() => visits.filter((v) => v.planned_date === selIso), [visits, selIso]);
  const runsForDay = useMemo(() => runs.filter((r) => r.run_date === selIso), [runs, selIso]);

  const dow = ["ش", "ی", "د", "س", "چ", "پ", "ج"];

  const elapsedInWeek = (leadingBlanks + sel - 1) % 7;
  const weekDates = Array.from({ length: 7 }, (_, i) => addDaysIso(selIso, i - elapsedInWeek));
  const monthLink = (offset: number) => {
    const next = (jy - 1000) * 12 + jm - 1 + offset;
    const year = Math.floor(next / 12) + 1000;
    if (year < 1000 || year >= 3178) return null;
    return `/operations/schedule?month=${year}-${String(next % 12 + 1).padStart(2, "0")}`;
  };
  const previous = monthLink(-1);
  const following = monthLink(1);
  const showDay = (date: string) => {
    setAgendaMode("day");
    const day = toJalali(date);
    if (day && day.jy === jy && day.jm === jm) {
      setSel(day.jd);
    } else {
      router.push(`/operations/schedule?month=${jalaliMonthKey(date)}&day=${day?.jd ?? 1}`);
    }
  };
  const saved = (date: string) => {
    setEditing(null);
    setCreateFlow((flow) => ({ ...flow, open: false }));
    showDay(date);
    if (jalaliMonthKey(date) === jalaliMonthKey(selIso)) router.refresh();
  };

  const actions = (
    <div className="flex flex-wrap gap-2">
      <Button variant={agendaMode === "day" ? "primary" : "secondary"} className="touch"
        aria-pressed={agendaMode === "day"} onPress={() => setAgendaMode("day")}>
        <Icon name="calendar" size="sm" /> نمای روز
      </Button>
      <Button variant={agendaMode === "week" ? "primary" : "secondary"} className="touch"
        aria-pressed={agendaMode === "week"} onPress={() => setAgendaMode("week")}>
        <Icon name="list" size="sm" /> نمای هفته
      </Button>
      <Button variant={agendaMode === "search" ? "primary" : "secondary"} className="touch"
        aria-pressed={agendaMode === "search"} onPress={() => setAgendaMode("search")}>
        <Icon name="search" size="sm" /> جستجوی برنامه
      </Button>
      {canEdit && customers.length > 0 && (
        <Button variant="secondary" className="touch" onPress={() => {
          setAgendaOpen(false);
          setCreateFlow((flow) => ({ key: flow.key + 1, open: true }));
        }}>
          <Icon name="plus" size="sm" /> افزودن بازدید
        </Button>
      )}
    </div>
  );

  const agenda = agendaMode === "search" ? (
    <ScheduleEventSearch query={eventQuery} onQuery={setEventQuery} visits={visits} runs={runs} onChooseDay={showDay} />
  ) : agendaMode === "week" ? (
    <div className="overflow-x-auto" role="region" aria-label="برنامه هفتگی" tabIndex={0}>
      <ul className="m-0 grid min-w-[56rem] grid-cols-7 list-none gap-2 p-0">
        {weekDates.map((date) => {
          const dayVisits = visits.filter((visit) => visit.planned_date === date);
          const dayRuns = runs.filter((run) => run.run_date === date);
          return (
            <li key={date} className="rounded-lg border border-border bg-surface p-2">
              <Button variant="secondary" className="touch w-full" onPress={() => showDay(date)}
                aria-label={`نمای روز ${faJalaliDate(date)}`}>
                <Icon name="calendar" size="sm" /> {faJalaliDate(date)}
              </Button>
              <ul className="m-0 mt-2 grid list-none gap-2 p-0">
                {dayVisits.map((visit) => (
                  <li key={`visit-${visit.id}`}>
                    <button type="button" className="touch w-full rounded-md bg-surface-raised p-2 text-start"
                      onClick={() => showDay(date)}>
                      <Icon name="calendar" size="sm" /><strong className="block">{visit.who}</strong>
                      <span>{tripPurpose(visit.purpose)?.label ?? "بازدید"}</span>
                    </button>
                  </li>
                ))}
                {dayRuns.map((run) => (
                  <li key={`run-${run.id}`}>
                    <button type="button" className="touch w-full rounded-md bg-surface-raised p-2 text-start"
                      onClick={() => showDay(date)}>
                      <Icon name="truck" size="sm" /><strong className="block">مسیر {run.driver}</strong>
                      <span>{faNum(run.stops)} توقف</span>
                    </button>
                  </li>
                ))}
                {dayVisits.length === 0 && dayRuns.length === 0 && <li className="p-2 text-sm text-text-muted">برنامه‌ای ثبت نشده</li>}
              </ul>
            </li>
          );
        })}
      </ul>
    </div>
  ) : (
        <div className="rail">
          {visitsForDay.length === 0 && runsForDay.length === 0 ? (
            <p style={{ margin: 0, color: "var(--muted)", fontSize: 13.5 }}>
              برای این روز نه بازدیدی برنامه‌ریزی شده و نه سفر تحویلی در دفتر است.
            </p>
          ) : (
            <>
              {visitsForDay.map((v) => {
                const p = tripPurpose(v.purpose);
                return (
                  <div className="slot" key={`v${v.id}`}>
                    <div className="h">{p ? <Icon name={p.icon} size="sm" /> : "•"}</div>
                    <div className="lane">
                      <div
                        className="ev"
                        style={{
                          background: p?.soft ?? "var(--surface-tertiary)",
                          color: p?.ink ?? "var(--muted)",
                        }}
                      >
                        <span
                          className="dot"
                          style={{ background: "color-mix(in srgb, currentColor 16%, transparent)" }}
                        >
                          {p ? <Icon name={p.icon} size="sm" /> : "•"}
                        </span>
                        <div>
                          <div className="t">{v.who}</div>
                          <div className="s">
                            {p ? p.label : "بدون هدف"}
                            {v.where_ ? ` · ${v.where_}` : ""}
                            {v.status === "done" ? " · انجام شد" : v.status === "skipped" ? " · رد شد" : ""}
                          </div>
                          {canEdit && <Button variant="ghost" className="touch" aria-label={`ویرایش بازدید ${v.who}`}
                            onPress={() => { setAgendaOpen(false); setEditing(v); }}>
                            <Icon name="edit" size="sm" /> ویرایش بازدید
                          </Button>}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}

              {runsForDay.map((r) => (
                <div className="slot" key={`r${r.id}`}>
                  <div className="h">
                      <Icon name="truck" size="sm" />
                    </div>
                  <div className="lane">
                    <div className="ev a">
                      <span className="dot">
                        <Icon name="truck" size="sm" />
                      </span>
                      <div>
                        <div className="t">مسیر {r.driver}</div>
                        <div className="s">
                          {faNum(r.stops)} توقف ·{" "}
                          {r.status === "done"
                            ? "تمام شد"
                            : r.status === "in_progress"
                              ? "در حال اجرا"
                              : "برنامه‌ریزی‌شده"}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
  );

  return (
    <div className="sched" data-preline-demo>
      <div className="kblock">
        <div className="bhead">
          <div>
            <h2>
              {JALALI_MONTHS[jm - 1]} {faNum(jy)}
            </h2>
            <div className="n">نقطه‌ها یعنی آن روز مسیری ثبت شده</div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {previous && <Link className="btn ghost touch gap-2" href={previous}><Icon name="arrow-right" size="sm" /> ماه قبل</Link>}
            {following && <Link className="btn ghost touch gap-2" href={following}><Icon name="arrow-left" size="sm" /> ماه بعد</Link>}
            <CardHelp id="card.schedule-month" />
          </div>
        </div>
        <div className="cal">
          <div ref={calendar} className="calgrid" role="group" aria-label="روزهای ماه"
            onKeyDown={(event) => {
              const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-schedule-day]");
              if (!button) return;
              const day = Number(button.dataset.scheduleDay);
              const start = day - ((leadingBlanks + day - 1) % 7);
              const positions: Record<string, number | undefined> = {
                ArrowRight: day - 1, ArrowLeft: day + 1, ArrowUp: day - 7, ArrowDown: day + 7,
                Home: start, End: start + 6,
              };
              const next = positions[event.key];
              if (next === undefined) return;
              event.preventDefault();
              const selected = Math.max(1, Math.min(days, next));
              setSel(selected);
              calendar.current?.querySelector<HTMLButtonElement>(`[data-schedule-day="${selected}"]`)?.focus();
            }}>
            {dow.map((d) => (
              <div className="dow" key={d}>
                {d}
              </div>
            ))}
            {Array.from({ length: leadingBlanks }, (_, i) => (
              <div className="day out" key={`b${i}`} aria-hidden />
            ))}
            {Array.from({ length: days }, (_, i) => i + 1).map((d) => (
              <button
                key={d}
                type="button"
                className={`day${d === today ? " today" : ""}${sel === d && d !== today ? " sel" : ""}`}
                onClick={() => setSel(d)}
                aria-current={d === today ? "date" : undefined}
                aria-pressed={sel === d}
                tabIndex={sel === d ? 0 : -1}
                data-schedule-day={d}
                aria-label={[
                  faJalaliDate(jalaliToIsoDate(jy, jm, d)), holidays.get(d)?.title_fa,
                  weather[d]?.label, air[d] && air[d] !== "good" ? AIR_BAND_LABEL_FA[air[d]] : undefined,
                ].filter(Boolean).join("، ")}
              >
                <Icon name="calendar" size="md" />
                <span>{faNum(d)}</span>
                {/* Weather and holiday, in their own row rather than as more dots: `.dots`
                    is a colour list sliced to three, and a weather glyph is a named thing,
                    not a colour. The holiday marker carries an aria-label, because MASTER.md
                    bans colour as the only signal. */}
                <span className="calflags">
                  {(() => {
                    const h = holidays.get(d);
                    if (!h) return null;
                    return (
                      <span
                        className={`calflag calflag--${h.kind}`}
                        title={h.title_fa}
                        aria-label={`تعطیل: ${h.title_fa}`}
                      />
                    );
                  })()}
                  {weather[d] ? (
                    <Icon name={weather[d].icon} size="sm" label={weather[d].label} />
                  ) : null}
                  {air[d] && air[d] !== "good" ? (
                    <span
                      className={`airband airband--${air[d]}`}
                      title={AIR_BAND_LABEL_FA[air[d]]}
                      aria-label={AIR_BAND_LABEL_FA[air[d]]}
                    />
                  ) : null}
                </span>
                <span className="dots">
                  {(marks[d] ?? []).slice(0, 3).map((c, k) => (
                    <i key={k} style={{ background: c }} />
                  ))}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="kblock">
        <div className="bhead">
          <div>
            <h2>
              {faJalaliDate(selIso)}
              {sel === today ? " · امروز" : ""}
            </h2>
            <div className="n" role="status">
              {faJalaliDate(selIso)} · {faNum(visitsForDay.length)} بازدید · {faNum(runsForDay.length)} سفر تحویل
            </div>
          </div>
          <CardHelp id="card.schedule-day" />
        </div>
        <div className="kblock__body">
          <div className="hidden md:grid gap-3">{actions}{agenda}</div>
          <div className="md:hidden">
            <Button variant="secondary" className="touch" aria-haspopup="dialog" aria-expanded={agendaOpen} onPress={() => setAgendaOpen(true)}>
              <Icon name="calendar" size="sm" /> باز کردن برنامهٔ روز
            </Button>
          </div>
          <BottomSheet open={agendaOpen} title={`برنامهٔ ${faJalaliDate(selIso)}`}
            closeLabel="بستن برنامهٔ روز" onClose={() => setAgendaOpen(false)}>
            <div className="grid gap-3">{actions}{agenda}</div>
          </BottomSheet>
        </div>
      </div>
      {editing && <ScheduleVisitEditor key={editing.id} visit={editing} onClose={() => setEditing(null)} onSaved={saved} />}
      {createFlow.key > 0 && (
        <VisitPlanFlow key={createFlow.key} open={createFlow.open} customers={customers} leads={[]} selectedDate={selIso}
          onClose={() => setCreateFlow((flow) => ({ ...flow, open: false }))}
          onReopen={() => setCreateFlow((flow) => ({ ...flow, open: true }))}
          onAdded={saved} />
      )}
    </div>
  );
}

function ScheduleEventSearch({ query, onQuery, visits, runs, onChooseDay }: {
  query: string;
  onQuery: (value: string) => void;
  visits: ScheduleVisit[];
  runs: ScheduleRun[];
  onChooseDay: (iso: string) => void;
}) {
  const rows = [
    ...visits.map((visit) => ({
      key: `visit:${visit.id}`, date: visit.planned_date, label: visit.who, icon: "map-pin" as const,
      detail: [tripPurpose(visit.purpose)?.label ?? "بازدید", visit.where_].filter(Boolean).join(" · "),
    })),
    ...runs.map((run) => ({
      key: `run:${run.id}`, date: run.run_date, label: `مسیر ${run.driver}`, icon: "truck" as const,
      detail: `${faNum(run.stops)} توقف`,
    })),
  ].filter((row) => query.trim() && matchesQuery(`${row.label} ${row.detail}`, query))
    .sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key));

  return (
    <section aria-label="جستجوی برنامهٔ ماه" className="grid min-w-0 gap-2">
      <FieldInput value={query} onChange={(event) => onQuery(event.target.value)}
        aria-label="نام مشتری، محل بازدید یا راننده" placeholder="نام مشتری، محل بازدید یا راننده" maxLength={80} />
      {query.trim() && (
        <p role="status" className="text-sm text-text-muted">{rows.length ? `${faNum(rows.length)} رویداد` : "رویدادی پیدا نشد."}</p>
      )}
      {rows.length > 0 && (
        <ul className="m-0 grid list-none gap-2 p-0">
          {rows.map((row) => (
            <li key={row.key}>
              <Button variant="secondary" className="touch h-auto w-full justify-start gap-2 whitespace-normal text-start"
                onPress={() => onChooseDay(row.date)}>
                <Icon name={row.icon} size="sm" />
                <span className="min-w-0 break-words"><strong className="block">{row.label}</strong>
                  <small className="block">{faJalaliDate(row.date)} · {row.detail}</small>
                </span>
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
