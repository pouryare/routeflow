import { pageMetaFor } from "@/lib/pageMeta";
import { faJalaliLong } from "@/lib/jalali";
import PageHeaderCard from "@/components/meridian/PageHeaderCard";

/** The page introduction. AppNavigation owns the route hierarchy for the entire shell. */
export default function PageHeader({ route }: { route: string; view?: string }) {
  const meta = pageMetaFor(route);
  return <PageHeaderCard title={meta.title} overview={meta.overview} help={meta.help} date={faJalaliLong(new Date().toISOString())} />;
}
