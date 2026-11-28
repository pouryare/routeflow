"use client";

import { useEffect, useId, useRef, useState } from "react";
import { JALALI_MONTHS, jalaliMonthLength, toJalali, todayJalali } from "@/lib/jalali";
import { reelDate } from "@/lib/dateReel";
import { faNum } from "@/lib/format";

const ROW = 44;

/** One drum: a column of rows that snaps so one sits in the middle band. */
function Drum({ items, index, onSettle, label }: { items: string[]; index: number; onSettle: (i: number) => void; label: string }) {
  const id = useId();
  const el = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (el.current) el.current.scrollTop = index * ROW;
    return () => clearTimeout(timer.current);
  }, [index, items.length]);
  const select = (next: number) => {
    const selected = Math.max(0, Math.min(items.length - 1, next));
    if (selected !== index) onSettle(selected);
  };
  return (
    <div
      ref={el}
      className="datereel__drum"
      role="listbox"
      aria-label={label}
      aria-activedescendant={`${id}-${index}`}
      onKeyDown={(event) => {
        const positions: Record<string, number | undefined> = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 };
        const next = positions[event.key];
        if (next === undefined) return;
        event.preventDefault();
        clearTimeout(timer.current);
        select(next);
      }}
      tabIndex={0}
      onScroll={(e) => {
        const top = e.currentTarget.scrollTop;
        clearTimeout(timer.current);
        timer.current = setTimeout(() => select(Math.round(top / ROW)), 120);
      }}
    >
      {items.map((t, i) => (
        <div key={t} id={`${id}-${i}`} role="option" aria-selected={i === index} className="datereel__row" onClick={() => { clearTimeout(timer.current); select(i); }}>{t}</div>
      ))}
    </div>
  );
}

/** Three drums (day, month, year) in Shamsi, over an ISO value. A day past the end of a short
 *  month is pulled back to the month's last day. `onChange` fires with the ISO day as the drums settle. */
export default function DateReel({ value, onChange }: { value: string; onChange: (iso: string) => void }) {
  const start = (value && toJalali(value)) || todayJalali();
  const [centerYear] = useState(start.jy);
  const [date, setDate] = useState(start);
  const latest = useRef(date);
  const { jy, jm, jd } = date;
  const years = Array.from({ length: 21 }, (_, i) => centerYear - 10 + i);
  const send = (change: Partial<typeof start>) => {
    const { jy: y, jm: m, jd: d } = { ...latest.current, ...change };
    const r = reelDate(y, m, d);
    latest.current = r;
    setDate(r);
    onChange(r.iso);
  };
  const days = Array.from({ length: jalaliMonthLength(jy, jm) }, (_, i) => faNum(i + 1));
  return (
    <div className="datereel" dir="rtl">
      <div className="datereel__band" aria-hidden="true" />
      <Drum label="روز" items={days} index={jd - 1} onSettle={(i) => send({ jd: i + 1 })} />
      <Drum label="ماه" items={[...JALALI_MONTHS]} index={jm - 1} onSettle={(i) => send({ jm: i + 1 })} />
      <Drum label="سال" items={years.map((y) => faNum(y).replace(/٬/g, ""))} index={years.indexOf(jy)} onSettle={(i) => send({ jy: years[i] })} />
    </div>
  );
}
