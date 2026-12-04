"use client";

import { useEffect, useState } from "react";
import { Radio, RadioGroup } from "@heroui/react";
import { Icon } from "@/components/meridian/Icon";
import {
  DEFAULT_NAV_APP,
  NAV_APPS,
  NAV_APP_KEY,
  NAV_TEST_LABEL,
  NAV_TEST_POINT,
  NavAppId,
  isNavAppId,
  navigateUrl,
} from "@/lib/navApps";

/** Reads the chosen navigation app, and keeps every mounted copy in step.
 *
 *  localStorage fires no event in the tab that wrote it, so a change made in the map's
 *  settings would not reach the leads page open in the same session without this. The
 *  custom event is the missing half of the storage event.
 */
const CHANGE_EVENT = "coverage-nav-app-change";

export function useNavApp(): [NavAppId, (id: NavAppId) => void] {
  const [app, setApp] = useState<NavAppId>(DEFAULT_NAV_APP);

  useEffect(() => {
    const read = () => {
      try {
        const stored = localStorage.getItem(NAV_APP_KEY);
        setApp(isNavAppId(stored) ? stored : DEFAULT_NAV_APP);
      } catch {
        setApp(DEFAULT_NAV_APP);
      }
    };
    read();
    const apply = (event: Event) => {
      const choice: unknown = (event as CustomEvent<unknown>).detail;
      if (isNavAppId(choice)) setApp(choice);
    };
    window.addEventListener(CHANGE_EVENT, apply);
    // Fires for changes made in *other* tabs; the custom event covers this one.
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener(CHANGE_EVENT, apply);
      window.removeEventListener("storage", read);
    };
  }, []);

  function choose(id: NavAppId) {
    setApp(id);
    try {
      localStorage.setItem(NAV_APP_KEY, id);
    } catch {
      // Not remembered, but applied for this session.
    }
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: id }));
  }

  return [app, choose];
}

/** The picker. Lives in the map's settings section and on the leads page, because both
 *  are places you would go looking for it after a link opened the wrong app. */
export default function NavAppSetting() {
  const [app, choose] = useNavApp();

  return (
    <div>
      <p className="mb-1 font-mono text-[length:var(--text-xs)] uppercase tracking-wide text-text-faint">
        برنامه مسیریابی
      </p>
      <p className="mb-2 text-[length:var(--text-xs)] leading-5 text-text-faint">
        هر دکمه «مسیریابی» در برنامه با این باز می‌شود.
      </p>

      <RadioGroup aria-label="برنامه مسیریابی" value={app}
        onChange={(value) => { if (isNavAppId(value)) choose(value); }}>
        {NAV_APPS.map((option) => (
          <Radio key={option.id} value={option.id} className="rounded-[var(--radius-md)] border border-border p-2 data-selected:border-accent">
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <Radio.Content className="touch min-h-11 min-w-0 flex-1">
                <Radio.Control><Radio.Indicator /></Radio.Control>
                <span>{option.label}</span>
                {!option.verified && <span className="text-xs text-warn">تأییدنشده</span>}
              </Radio.Content>
              <a href={navigateUrl(option.id, NAV_TEST_POINT, NAV_TEST_LABEL)}
                target="_blank" rel="noopener noreferrer" aria-label={`امتحان مسیریابی با ${option.label}`}
                className="touch inline-flex min-h-11 shrink-0 items-center gap-2 rounded-md border border-border px-2 text-sm">
                <Icon name="external-link" size="sm" /> امتحان
              </a>
            </div>
            <p className="m-0 text-sm leading-5 text-text-muted">{option.note}</p>
          </Radio>
        ))}
      </RadioGroup>

      <p className="mt-2 text-[length:var(--text-xs)] leading-5 text-text-faint">
        دکمه «امتحان» باید {NAV_TEST_LABEL} را نشان دهد. اگر برنامه‌ای جای دیگری را باز کرد یا اصلاً باز نشد،
        گزینه «انتخاب توسط گوشی» همیشه کار می‌کند.
      </p>
    </div>
  );
}
