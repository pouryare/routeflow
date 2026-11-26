"use client";

/** The panel that drops out of the bell: the grouped feed, one row per group, tap a
 *  multi-item group to expand its items. Reads GET /api/notifications on mount and after
 *  every mark-read; PATCH marks a group (or all) read. Browser glue -- not unit-tested,
 *  per repo convention (tests/ has no React-render tests).
 */

import { Button } from "@heroui/react";
import { useRunAfterMount } from "@/lib/useRunAfterMount";
import { Icon } from "@/components/meridian/Icon";
import { useCallback, useState } from "react";
import { faNum } from "@/lib/format";
import { faJalaliDateTime } from "@/lib/jalali";
import SwipeRow from "@/components/mobile/SwipeRow";
import Link from "next/link";
import { useRouter } from "next/navigation";

interface Item {
  href: string | null;
  id: number;
  title_fa: string;
  body_fa: string | null;
  created_at: string;
  read_at: string | null;
}
interface FeedGroup {
  href: string | null;
  group_key: string;
  latest_at: string;
  count: number;
  unread_count: number;
  title_fa: string;
  body_fa: string | null;
  entity_type: string | null;
  entity_id: number | null;
  priority: string;
  items: Item[];
}

export default function NotificationCenter({ onUnread, onNavigate }: { onUnread: (n: number) => void; onNavigate?: () => void }) {
  const router = useRouter();
  const [groups, setGroups] = useState<FeedGroup[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/notifications");
      if (!res.ok) {
        setLoading(false);
        return;
      }
      const json = await res.json();
      setGroups(json.groups ?? []);
      onUnread(json.unread ?? 0);
      setLoading(false);
    } catch {
      setLoading(false);
    }
  }, [onUnread]);
  useRunAfterMount(load);

  async function markAll() {
    const res = await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ read: "all" }),
    });
    if (res.ok) {
      const j = await res.json();
      onUnread(j.unread ?? 0);
      void load();
    }
  }
  async function markGroup(key: string, unread = false) {
    await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(unread ? { unread: [key] } : { read: [key] }),
    });
    void load();
  }

  if (loading)
    return (
      <p className="w-[min(92vw,22rem)] p-[var(--space-3)] text-[length:var(--text-xs)] text-[var(--muted)]">
        در حال بارگذاری…
      </p>
    );
  if (groups.length === 0)
    return (
      <p className="w-[min(92vw,22rem)] p-[var(--space-4)] text-[length:var(--text-sm)] text-[var(--muted)]">
        اعلان تازه‌ای ندارید.
      </p>
    );

  return (
    <div className="flex max-h-[60vh] w-[min(92vw,22rem)] flex-col">
      <div className="flex items-center justify-between border-b border-[var(--border)] px-[var(--space-3)] py-[var(--space-2)]">
        <span className="text-[length:var(--text-sm)] font-medium text-[var(--foreground)]">اعلان‌ها</span>
        <Button variant="ghost" size="sm" onPress={markAll} className="notifrow__all">
          <Icon name="check-check" size="sm" />
          خواندنِ همه
        </Button>
      </div>
      <ul className="m-0 list-none overflow-y-auto p-0">
        {groups.map((g) => (
          <li key={g.group_key} className="border-b border-[var(--border)] last:border-0">
            {/* A short swipe either way flips read and unread; tapping the row still opens and reads it. */}
            <SwipeRow
              short
              ownButtons={false}
              peek="notifications"
              start={g.unread_count ? { label: "خوانده شد", icon: "check", run: () => void markGroup(g.group_key) } : { label: "نخوانده", icon: "bell", run: () => void markGroup(g.group_key, true) }}
            >
              <div className="flex items-center pe-2">
                <Button
                  variant="ghost"
                  className="notifrow min-w-0 flex-1"
                  aria-expanded={g.count === 1 && g.href ? undefined : open === g.group_key}
                  onPress={() => {
                    if (g.count === 1 && g.href) {
                      if (g.unread_count) void markGroup(g.group_key);
                      onNavigate?.();
                      router.push(g.href);
                      return;
                    }
                    setOpen(open === g.group_key ? null : g.group_key);
                    if (g.unread_count) void markGroup(g.group_key);
                  }}
                >
                  <Icon name="bell" size="md" />
                  <span
                    aria-hidden
                    className="mt-[0.35rem] h-2 w-2 shrink-0 rounded-full"
                    style={{ background: g.unread_count ? "var(--accent)" : "transparent" }}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[length:var(--text-sm)] text-[var(--foreground)]">
                      {g.title_fa}
                      {g.count > 1 ? ` · ${faNum(g.count)}` : ""}
                    </span>
                    {g.body_fa && (
                      <span className="block truncate text-[length:var(--text-xs)] text-[var(--muted)]">
                        {g.body_fa}
                      </span>
                    )}
                  </span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="notifrow__read touch shrink-0"
                  onPress={() => void markGroup(g.group_key, !g.unread_count)}
                >
                  <Icon name={g.unread_count ? "check" : "bell"} size="sm" />
                  {g.unread_count ? "خوانده شد" : "نخوانده"}
                </Button>
              </div>
            </SwipeRow>
            {g.title_fa === "راننده کمک می‌خواهد" && /09\d{9}/.test(g.body_fa ?? "") && (
              <a href={`tel:${(g.body_fa ?? "").match(/09\d{9}/)![0]}`} className="touch mx-[var(--space-5)] mb-[var(--space-2)] inline-flex min-h-11 items-center gap-[var(--space-2)] text-[length:var(--text-sm)] text-[var(--accent)] no-underline">
                <Icon name="phone" size="sm" />
                تماس با راننده
              </a>
            )}
            {open === g.group_key && (
              <ul className="m-0 list-none bg-[var(--surface-raised)] p-0">
                {g.items.map((it) => (
                  <li
                    key={it.id}
                    className="px-[var(--space-5)] py-[var(--space-1)] text-[length:var(--text-xs)] text-[var(--muted)]"
                  >
                    {it.href ? (
                      <Link className="block min-h-11 whitespace-pre-wrap py-2 text-accent" href={it.href} onClick={onNavigate}>
                        {it.body_fa ?? it.title_fa}
                      </Link>
                    ) : g.count > 1 ? (
                      <details>
                        <summary className="min-h-11 cursor-pointer py-2">
                          {it.title_fa} · <time dateTime={it.created_at}>{faJalaliDateTime(it.created_at)}</time>
                        </summary>
                        <p className="whitespace-pre-wrap pb-2">{it.body_fa ?? it.title_fa}</p>
                      </details>
                    ) : (
                      <p className="whitespace-pre-wrap py-2">{it.body_fa ?? it.title_fa}</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
