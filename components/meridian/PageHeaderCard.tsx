import { Card } from "@heroui/react";
import { CardHelp } from "@/components/meridian/CardHelp";
import WordReveal from "@/components/meridian/WordReveal";

export default function PageHeaderCard({
  title,
  overview,
  help,
  date,
}: {
  title: string;
  overview: string;
  /** Id into `lib/help/`. Absent means the card shows no trigger rather than an empty one. */
  help?: string;
  date?: string;
}) {
  return (
    <div className="phcwrap">
      <Card className="phc">
        <div className="phc__body">
          {date ? <p className="phc__date">{date}</p> : null}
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
