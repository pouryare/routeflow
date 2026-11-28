import type { ReactNode } from "react";
import { faJalaliDate, faJalaliDateTime } from "@/lib/jalali";
import { Icon, type IconName } from "@/components/meridian/Icon";

export interface TimelineEntry {
  id: string | number;
  title: ReactNode;
  at?: string | null;
  timeLabel?: string;
  actor?: ReactNode;
  detail?: ReactNode;
  attachment?: ReactNode;
  icon?: IconName;
}

export default function ActivityTimeline({
  entries,
  label,
  empty = "هنوز رویدادی ثبت نشده است.",
  compact = false,
}: {
  entries: TimelineEntry[];
  label: string;
  empty?: string;
  compact?: boolean;
}) {
  if (!entries.length) return <p className="m-0 py-3 text-sm text-text-muted">{empty}</p>;

  return (
    <ol aria-label={label} className={`activity-timeline m-0 list-none p-0${compact ? " activity-timeline--compact" : ""}`}>
      {entries.map(({ id, title, at, timeLabel, actor, detail, attachment, icon }) => (
        <li key={id} className="activity-timeline__item">
          <span className="activity-timeline__marker" aria-hidden="true"><Icon name={icon ?? "clock"} size="sm" /></span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span className="min-w-0 break-words font-medium">{title}</span>
              {at && (
                <span className="text-sm text-text-muted">
                  {timeLabel && <span>{timeLabel} </span>}
                  <time dateTime={at} dir="ltr" className="tabular-nums">{at.length === 10 ? faJalaliDate(at) : faJalaliDateTime(at)}</time>
                </span>
              )}
            </div>
            {actor && <p className="m-0 text-sm text-text-muted">{actor}</p>}
            {detail && <div className="mt-1 text-sm text-text-muted">{detail}</div>}
            {attachment && <div className="mt-2">{attachment}</div>}
          </div>
        </li>
      ))}
    </ol>
  );
}
