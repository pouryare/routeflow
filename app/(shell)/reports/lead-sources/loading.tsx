import PageHeaderCard from "@/components/meridian/PageHeaderCard";
import PageSkeleton from "@/components/meridian/PageSkeleton";
import { pageMetaFor } from "@/lib/pageMeta";

/** Shown the instant a navigation to /reports/lead-sources starts; the header card is the real one. */
export default function Loading() {
  return (
    <>
      <PageHeaderCard {...pageMetaFor("/reports/lead-sources")} />
      <PageSkeleton route="/reports/lead-sources" shape="rows" />
    </>
  );
}
