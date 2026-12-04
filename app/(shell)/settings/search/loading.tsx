import PageHeaderCard from "@/components/meridian/PageHeaderCard";
import PageSkeleton from "@/components/meridian/PageSkeleton";
import { pageMetaFor } from "@/lib/pageMeta";

export default function Loading() {
  return <>
    <PageHeaderCard {...pageMetaFor("/settings/search")} />
    <PageSkeleton route="/settings/search" shape="rows" />
  </>;
}
