"use client";

/** The notification bell, in one of two placements -- see `placement`.
 *
 *  It began as a fixed island in the bottom-start corner (RTL -> visually bottom-right),
 *  opposite the SyncStatus island so the two never overlap; that is still what a bare
 *  route gets. Inside the shell it sits in the top bar beside the profile, which is
 *  where people look for it. Reads GET /api/notifications when the live stream says a
 *  notification arrived (lib/live/client.ts), when the stream reconnects, and every 5 minutes as a
 *  backstop; a 401/403 (logged out, or a role the feed does not
 *  serve) flips `authed` off and the component renders nothing. Browser glue -- not
 *  unit-tested, per repo convention.
 */

import { useEffect, useRef, useState } from "react";
import { Button, Popover } from "@heroui/react";
import { faNum } from "@/lib/format";
import NotificationCenter from "./NotificationCenter";
import { Icon } from "@/components/meridian/Icon";
import { playSound } from "@/lib/sound";
import { unreadRose } from "@/lib/unreadRose";
import { useToast } from "@/components/ToastProvider";
import { replay } from "@/lib/burst";
import { onLive, onLiveOpen } from "@/lib/live/client";

export default function NotificationBell({
  placement = "floating",
}: {
  /** "header" mounts it inline in the shell's top bar beside the profile; "floating"
   *  keeps the original bottom-corner island, which the bare routes still use. */
  placement?: "header" | "floating";
} = {}) {
  const [unread, setUnread] = useState(0);
  /* The number the badge shows. It trails `unread` when news arrives: the news shows as a
     message first, which flies into the bell when it closes, and only then does the number rise
     (owner, 2026-11-05). */
  const [shown, setShown] = useState(0);
  const latestTitle = useRef<string | null>(null);
  const toast = useToast();
  const badge = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [authed, setAuthed] = useState(true);
  /* A new notification swings the bell once and plays its sound; the live stream is how it learns. */
  const lastUnread = useRef<number | null>(null);
  const [swing, setSwing] = useState(false);
  useEffect(() => {
    if (unreadRose(lastUnread.current, unread)) {
      const target = unread;
      const land = () => {
        setShown(target);
        setSwing(true);
        playSound("notify.new");
        window.setTimeout(() => setSwing(false), 900);
        // The number pops as it rises (owner, 2026-11-05); the badge renders on this same update, so wait a frame.
        requestAnimationFrame(() => badge.current && replay(badge.current, "data-landed", 420));
      };
      lastUnread.current = unread;
      if (latestTitle.current) toast(latestTitle.current, "info", undefined, { flyTo: "bell", onLanded: land });
      else land();
      return;
    }
    lastUnread.current = unread;
    setShown(unread);
  }, [unread, toast]);

  // The live stream says when to read the count; the slow poll only covers a stream that is down.
  useEffect(() => {
    let alive = true;
    let lastTick = 0;
    async function tick() {
      lastTick = Date.now();
      try {
        const res = await fetch("/api/notifications?count=1");
        if (!alive) return;
        if (!res.ok) {
          // 401 (logged out) or 403 (role not permitted) -> the bell has nothing to show.
          if (res.status === 401 || res.status === 403) setAuthed(false);
          return;
        }
        if (res.ok) {
          const j = (await res.json()) as { unread?: number; latest?: string | null };
          latestTitle.current = j.latest ?? null;
          setUnread(j.unread ?? 0);
        }
      } catch {
        /* transient; next tick retries */
      }
    }
    void tick();
    const h = setInterval(tick, 5 * 60_000);
    const offLive = onLive("notifications", () => void tick());
    /* The stream opening right after the first read would ask again for the same number (two calls on
       every page load); a reconnect later does need it, to catch what was missed while it was down. */
    const offOpen = onLiveOpen(() => {
      if (Date.now() - lastTick > 5_000) void tick();
    });
    return () => {
      alive = false;
      clearInterval(h);
      offLive();
      offOpen();
    };
  }, []);

  if (!authed) return null;

  /* Two placements, one component. "floating" is the original bottom-corner island and
     is what the bare routes (/work/route) still use. "header" is the shell's: inline in the
     top bar beside the profile, with the panel hanging below it instead of above. The panel
     is a HeroUI Popover, which keeps it on screen by itself -- it used to be measured in
     the click that opened it, because a 22rem panel anchored to the bell ran off the phone. */
  const inHeader = placement === "header";

  return (
    <div
      className={
        inHeader
          ? "relative"
          : "fixed bottom-[var(--space-4)] right-[var(--space-4)] z-40"
      }
      dir="rtl"
    >
      <Popover isOpen={open} onOpenChange={setOpen}>
        <Button
          variant="ghost"
          isIconOnly
          aria-label="اعلان‌ها"
          data-fly-target="bell"
          className={
            inHeader
              ? "relative rounded-full text-[var(--muted)] hover:text-[var(--foreground)]"
              : "relative rounded-full border border-[var(--border)] bg-[var(--surface)] shadow-[var(--elev-2)]"
          }
        >
          <Icon name="bell" size={inHeader ? "md" : "lg"} className={swing ? "bell-swing" : undefined} />
          {shown > 0 && (
            <span ref={badge} className="absolute top-0 right-0 grid min-w-[1.15rem] place-items-center rounded-full bg-[var(--accent)] px-1 text-[length:var(--text-xs)] font-bold text-[var(--accent-foreground)]">
              {shown > 9 ? "۹+" : faNum(shown)}
            </span>
          )}
        </Button>
        <Popover.Content placement={inHeader ? "bottom end" : "top end"} offset={8} className="notif-pop">
          <Popover.Dialog aria-label="اعلان‌ها" data-pane="notifications" className="notif-pop__dialog">
            <NotificationCenter onUnread={setUnread} onNavigate={() => setOpen(false)} />
          </Popover.Dialog>
        </Popover.Content>
      </Popover>
    </div>
  );
}
