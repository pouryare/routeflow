"use client";

import ActivityTimeline from "@/components/ActivityTimeline";
import { Button } from "@heroui/react";
import { Icon } from "@/components/meridian/Icon";
import { useEffect, useState } from "react";
import { faNum } from "@/lib/format";
import { SkeletonLabel, SkeletonLine } from "./Skeleton";

interface ActivityEntry {
  id: number;
  entity_type: "district" | "customer";
  entity_id: number;
  event_type: "status_change" | "note" | "assigned";
  old_value: string | null;
  new_value: string | null;
  note: string | null;
  changed_by: string | null;
  created_at: string;
}

function describe(e: ActivityEntry): string {
  if (e.event_type === "status_change") return `وضعیت از «${e.old_value}» به «${e.new_value}» تغییر کرد`;
  if (e.event_type === "assigned") return e.new_value ? `به «${e.new_value}» محول شد` : "مسئول برداشته شد";
  return e.note ?? "";
}

export default function HistoryTimeline({
  entityType,
  entityId,
}: {
  entityType: "district" | "customer";
  entityId: number;
}) {
  const [result, setResult] = useState<{ key: string; items: ActivityEntry[] | null } | null>(null);
  const [open, setOpen] = useState(false);
  const [retry, setRetry] = useState(0);
  const key = `${entityType}:${entityId}:${retry}`;
  const current = result?.key === key ? result : null;
  const items = current?.items;

  useEffect(() => {
    if (!open || current) return;
    const controller = new AbortController();
    fetch(`/api/activity?entity_type=${entityType}&entity_id=${entityId}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("History unavailable");
        const data = await response.json() as { activity?: ActivityEntry[] };
        if (!controller.signal.aborted) setResult({ key, items: data.activity ?? [] });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ key, items: null });
      });
    return () => controller.abort();
  }, [current, entityType, entityId, key, open]);

  return (
    <details className="mt-4 border-t border-border pt-3" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="touch min-h-11 cursor-pointer text-sm font-medium">
        تاریخچه{items && items.length > 0 ? ` (${faNum(items.length)})` : ""}
      </summary>
      {open && (
        items === undefined ? (
          <>
            <div className="mt-2 flex flex-col gap-2" aria-hidden="true">
              <SkeletonLine w="w-5/6" />
              <SkeletonLine w="w-2/3" />
              <SkeletonLine w="w-3/4" />
            </div>
            <SkeletonLabel>در حال بارگذاری تاریخچه…</SkeletonLabel>
          </>
        ) : items === null ? (
          <div className="grid justify-items-start gap-2 text-sm">
            <p role="alert">تاریخچه بارگذاری نشد.</p>
            <Button variant="secondary" className="touch" onPress={() => setRetry((count) => count + 1)}>
              <Icon name="refresh" size="sm" /> بارگذاری دوبارهٔ تاریخچه
            </Button>
          </div>
        ) : (
          <ActivityTimeline label="تاریخچه" entries={items.map((item) => ({
            id: item.id,
            at: item.created_at,
            title: describe(item),
            actor: item.changed_by,
          }))} />
        )
      )}
    </details>
  );
}
