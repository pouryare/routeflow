import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE_NAME } from "@/lib/auth";
import { getSessionFromCookies } from "@/lib/session";
import PageHeader from "@/components/meridian/PageHeader";
import { notesFor } from "@/lib/whatsNew";
import { faJalaliDate } from "@/lib/jalali";
import SafeRefresh from "@/components/meridian/SafeRefresh";
import { hasSyncClient } from "@/lib/roles";
import { pageMetadata } from "@/lib/pageMeta";
import ActivityTimeline from "@/components/ActivityTimeline";

export const metadata = pageMetadata("/settings/updates");

export const dynamic = "force-dynamic";

/** F112: every what's-new entry that concerns the reader's role, newest first. */
export default async function UpdatesPage() {
  const session = await getSessionFromCookies((await cookies()).get(COOKIE_NAME)?.value);
  if (!session) redirect("/login");
  const entries = notesFor(session.role);

  return (
    <>
      <PageHeader route="/settings/updates" />
      <div className="flex flex-col gap-[var(--space-4)]">
        {hasSyncClient(session.role) ? <SafeRefresh /> : null}
        {entries.length === 0 ? (
          <p className="text-[length:var(--text-sm)] text-[var(--muted)]">هنوز تغییری برای نقش شما ثبت نشده است.</p>
        ) : (
          <section className="card p-4">
            <ActivityTimeline label="تاریخچهٔ انتشارها" entries={entries.map((entry) => ({
              id: entry.version, title: faJalaliDate(entry.version), icon: "sparkle",
              detail: <ul className="m-0 list-disc space-y-1 ps-4">
                {entry.items.map((item, index) => <li key={index}>{item.text}</li>)}
              </ul>,
            }))} />
          </section>
        )}
      </div>
    </>
  );
}
