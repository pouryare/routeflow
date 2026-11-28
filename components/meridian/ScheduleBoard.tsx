"use client";

import { CardHelp } from "@/components/meridian/CardHelp";
import { useMemo, useRef, useState } from "react";
import { faNum } from "@/lib/format";
import { faJalaliDate, jalaliToIsoDate, JALALI_MONTHS } from "@/lib/jalali";
import { tripPurpose } from "@/lib/tripPurpose";
import { Icon } from "@/components/meridian/Icon";
import type { IconName } from "@/components/meridian/icon-map";
import { AIR_BAND_LABEL_FA, type AirBand } from "@/lib/weather/openMeteoAir";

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
  const [sel, setSel] = useState(Math.max(1, Math.min(days, today)));
  const calendar = useRef<HTMLDivElement>(null);
  const selIso = jalaliToIsoDate(jy, jm, sel);

  const visitsForDay = useMemo(() => visits.filter((v) => v.planned_date === selIso), [visits, selIso]);
  const runsForDay = useMemo(() => runs.filter((r) => r.run_date === selIso), [runs, selIso]);

  const dow = ["ش", "ی", "د", "س", "چ", "پ", "ج"];

  return (
    <div className="sched">
      <div className="kblock">
        <div className="bhead">
          <div>
            <h2>
              {JALALI_MONTHS[jm - 1]} {faNum(jy)}
            </h2>
            <div className="n">نقطه‌ها یعنی آن روز مسیری ثبت شده</div>
          </div>
          <CardHelp id="card.schedule-month" />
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
      </div>
    </div>
  );
}
