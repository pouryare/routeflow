import { Card } from "@heroui/react";
import Link from "next/link";
import type { AppTab } from "@/lib/appNav";
import { CardHelp } from "@/components/meridian/CardHelp";
import WordReveal from "@/components/meridian/WordReveal";

export default function PageHeaderCard({
  title,
  overview,
  help,
  tabs = [],
  currentHref,
  date,
  section,
}: {
  title: string;
  overview: string;
  /** Id into `lib/help/`. Absent means the card shows no trigger rather than an empty one. */
  help?: string;
  date?: string;
  /** The page's menu section («فروش و دریافت»), shown small above the title, before the date. */
  section?: string;
  tabs?: AppTab[];
  currentHref?: string;
}) {
  return () => ro.disconnect();
  }, [carve]);

  return (
    <div className="phcwrap">
      {tabs.length > 0 && (
        <nav className="phc__tabs" aria-label={`بخش‌های ${title}`}>
          {tabs.map(({ href, label }) => (
            <Link key={href} href={href} aria-current={href === currentHref ? "page" : undefined}>
              {label}
            </Link>
          ))}
        </nav>
      )}
      <Card className="phc">
        <div className="phc__body">
          {date || section ? (
            <p className="phc__date">
              {section ? <span className="phc__section">{section}</span> : null}
              {section && date ? " · " : null}
              {date}
            </p>
          ) : null}
          <h1 className="phc__title">
            <WordReveal text={title} />
            {/* Only when the page declares one. A trigger that opened "not found" would be
                worse than no trigger, and every claimed id is checked against lib/help by
                tests/pageMeta.test.ts. */}
            {help ? <CardHelp id={help} /> : null}
          </h1>
          {overview ? <p className="phc__overview">{overview}</p> : null}
        </div>
      </Card>
    </div>
  );
}
