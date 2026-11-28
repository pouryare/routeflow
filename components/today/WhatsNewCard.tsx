"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/meridian/Icon";
import { useTutorials } from "@/components/tutorials/TutorialProvider";
import { faNum } from "@/lib/format";
import { usePrefersReducedMotion } from "@/lib/usePrefersReducedMotion";
import type { WhatsNewEntry } from "@/lib/whatsNew/notes";

/** F112: what changed since this person last looked, shown once. «دیدم» remembers the version in
 *  their preferences (so it follows them to another device) and hides the card at once; the
 *  full history stays under settings. */
export default function WhatsNewCard({ entry }: { entry: WhatsNewEntry }) {
  const [hidden, setHidden] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const rotationIntent = useRef<boolean | null>(null);
  const reducedMotion = usePrefersReducedMotion();
  const { start } = useTutorials();
  const count = entry.items.length;
  const slide = index % Math.max(count, 1);
  const carousel = count > 1 && !reducedMotion;
  const autoplay = carousel && !hidden && !paused && !hovered;
  useEffect(() => {
    if (!autoplay) return;
    const timer = window.setInterval(() => setIndex((i) => (i + 1) % count), 12_000);
    return () => window.clearInterval(timer);
  }, [autoplay, count]);

  if (hidden) return null;

  function move(direction: -1 | 1) {
    setPaused(true);
    setIndex((current) => (current + direction + count) % count);
  }

  async function dismiss() {
    if (saving) return;
    setPaused(true);
    setSaving(true);
    setFailed(false);
    try {
      const response = await fetch("/api/prefs", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ whats_new_seen: entry.version }),
      });
      if (!response.ok) throw new Error("Could not save viewed release");
      setHidden(true);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      className="card mb-3 p-[var(--space-4)]"
      aria-label="تازه‌های برنامه"
      onPointerEnter={(event) => { if (event.pointerType !== "touch") setHovered(true); }}
      onPointerLeave={() => setHovered(false)}
      onFocusCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setPaused(true);
      }}
    >
      <h2 className="sechead__title">تازه‌های برنامه</h2>
      {carousel && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" className="btn ghost touch" aria-controls="today-announcements"
            onPointerDown={() => { rotationIntent.current = !paused; }}
            onPointerCancel={() => { rotationIntent.current = null; }}
            onClick={(event) => {
              setPaused(event.detail > 0 ? rotationIntent.current ?? !paused : !paused);
              rotationIntent.current = null;
            }}>
            <Icon name={paused ? "play" : "pause"} size="sm" />
            {paused ? "ادامهٔ نمایش خودکار" : "توقف نمایش خودکار"}
          </button>
          <button type="button" className="btn ghost touch" aria-controls="today-announcements" onClick={() => move(-1)}>
            <Icon name="chevron-right" size="sm" /> خبر قبلی
          </button>
          <button type="button" className="btn ghost touch" aria-controls="today-announcements" onClick={() => move(1)}>
            <Icon name="chevron-left" size="sm" /> خبر بعدی
          </button>
          <span>{faNum(slide + 1)} از {faNum(count)}</span>
        </div>
      )}
      <ul id="today-announcements" aria-live={carousel && paused ? "polite" : "off"}
        className="m-0 mt-[var(--space-2)] list-disc space-y-1 pr-[var(--space-4)] text-[length:var(--text-sm)] leading-6 text-[var(--foreground)]">
        {entry.items.map((i, k) => (
          <li key={k} hidden={carousel && k !== slide}>
            {i.text}
            {i.tour ? (
              <button type="button" className="btn ms-[var(--space-2)] inline-flex min-h-[44px] items-center gap-[var(--space-1)]" onClick={() => start(i.tour!)}>
                <Icon name="sparkle" size="sm" />
                ببین
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="mt-[var(--space-3)] flex flex-wrap gap-[var(--space-2)]">
        <button type="button" className="btn solid inline-flex min-h-[44px] items-center gap-[var(--space-2)]"
          disabled={saving} onClick={() => void dismiss()}>
          <Icon name="check" size="sm" />
          {saving ? "در حال ذخیره…" : "دیدم"}
        </button>
        <Link href="/settings/updates" className="btn inline-flex min-h-[44px] items-center gap-[var(--space-2)]">
          <Icon name="sparkle" size="sm" />
          همهٔ تازه‌ها
        </Link>
      </div>
      {failed && <p role="alert" className="mt-2">ثبت مشاهده انجام نشد. دوباره «دیدم» را بزنید.</p>}
    </section>
  );
}
