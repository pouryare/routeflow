import Link from "next/link";
import { Card, ProgressBar } from "@heroui/react";
import { faNum } from "@/lib/format";
import { Icon } from "@/components/meridian/Icon";
import type { SetupStep } from "@/lib/setupChecklist";

/** FB19 on «امروز» for the owner: what is left to set up, how long it takes, and how far along the company is. Ticks itself from real data. */
export default function SetupChecklistCard({ steps, percent, minutesLeft }: { steps: SetupStep[]; percent: number; minutesLeft: number }) {
  const next = steps.find((step) => !step.done);
  return (
    <Card className="mb-3 gap-3" dir="rtl" data-tour="setup-checklist" aria-label="راه‌اندازی شرکت">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="sechead__title m-0">راه‌اندازی شرکت</h3>
        <span className="text-sm text-text-muted">{faNum(percent)}٪ · حدود {faNum(minutesLeft)} دقیقه مانده</span>
      </div>
      <ProgressBar aria-label="پیشرفت راه‌اندازی" value={percent} size="sm">
        <ProgressBar.Track><ProgressBar.Fill /></ProgressBar.Track>
      </ProgressBar>
      <ul className="m-0 grid list-none gap-2 p-0 text-sm">
        {steps.map((step) => (
          <li className={step.id === next?.id ? "rounded-lg border border-accent" : "rounded-lg border border-border"} key={step.id}>
            <Link href={step.href} className="flex min-h-11 items-center gap-2 px-3 py-2 no-underline">
              <Icon name={step.done ? "check" : "arrow-left"} size="sm" />
              <span className="min-w-0 flex-1">{step.label}</span>
              <span className="text-xs text-text-muted">
                {step.done ? "انجام شد" : step.id === next?.id ? "قدم بعدی" : `${faNum(step.minutes)} دقیقه`}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
