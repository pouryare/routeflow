import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { FieldInput } from "@/components/FieldInput";
import { Icon, type IconName } from "@/components/meridian/Icon";
import PageHeader from "@/components/meridian/PageHeader";
import { matchActions } from "@/lib/actionList";
import { appTabs } from "@/lib/appNav";
import { COOKIE_NAME } from "@/lib/auth";
import { pageMetadata } from "@/lib/pageMeta";
import { normalisePersian } from "@/lib/persian";
import { searchRecordsIn } from "@/lib/repo/routeAdapters";
import { MAX_SEARCH_QUERY, MIN_REMOTE_QUERY, rankPages, RECORD_SEARCH_ROLES, type SearchHit } from "@/lib/searchModel";
import { getSessionFromCookies } from "@/lib/session";
import { TUTORIALS } from "@/lib/tutorials/catalog";
import { searchTutorials } from "@/lib/tutorials/engine";

const ROUTE = "/settings/search";
const LIMIT = 24;
const FILTERS = [
  { value: "all", label: "همه" },
  { value: "page", label: "صفحه‌ها" },
  { value: "action", label: "کارها" },
  { value: "tutorial", label: "آموزش‌ها" },
  { value: "records", label: "رکوردها" },
] as const;
type Category = typeof FILTERS[number]["value"];
type Section = { id: string; category: Category; label: string; icon: IconName; items: SearchHit[] };

export const metadata = pageMetadata(ROUTE);

export default async function SearchPage({ searchParams }: {
  searchParams: Promise<{ q?: string | string[]; kind?: string | string[] }>;
}) {
  const [params, jar] = await Promise.all([searchParams, cookies()]);
  const session = await getSessionFromCookies(jar.get(COOKIE_NAME)?.value);
  if (!session) redirect("/login");
  if (session.role === "shareholder") redirect("/reports/board");

  const q = typeof params.q === "string" ? params.q.trim().slice(0, MAX_SEARCH_QUERY) : "";
  const canSearchRecords = RECORD_SEARCH_ROLES.includes(session.role);
  const filters = FILTERS.filter((filter) => filter.value !== "records" || canSearchRecords);
  const kind = filters.find((filter) => filter.value === params.kind)?.value ?? "all";
  const show = (category: Category) => kind === "all" || kind === category;

  const pageHits = q && show("page") ? rankPages(appTabs(session), q, LIMIT) : [];
  const actions = q && show("action") ? matchActions(session.role, q, LIMIT) : [];
  const tutorials = q && show("tutorial") ? searchTutorials(q, session.role, TUTORIALS).slice(0, LIMIT) : [];
  const sections: Section[] = [
    { id: "pages", category: "page", label: "صفحه‌ها", icon: "link", items: pageHits },
    { id: "actions", category: "action", label: "کارها", icon: "plus", items: actions.map((action) => ({
      id: action.id, kind: "action", label: action.label, href: action.href?.([]) ?? action.tab,
    })) },
    { id: "tutorials", category: "tutorial", label: "آموزش‌ها", icon: "sparkle", items: tutorials.map((tutorial) => ({
      id: tutorial.id, kind: "tutorial", label: tutorial.title,
      href: `/settings/tutorials?${new URLSearchParams({ q: tutorial.title })}`,
    })) },
  ];

  let recordSearchFailed = false;
  if (canSearchRecords && show("records") && normalisePersian(q).length >= MIN_REMOTE_QUERY) {
    try {
      const { districts, customers, orders, notes, files } = await searchRecordsIn(session, q, LIMIT);
      sections.push(
        { id: "districts", category: "records", label: "مناطق", icon: "map-pin", items: districts },
        { id: "customers", category: "records", label: "مشتریان", icon: "building", items: customers },
        { id: "orders", category: "records", label: "سفارش‌ها", icon: "receipt", items: orders },
        { id: "notes", category: "records", label: "یادداشت‌ها", icon: "clipboard", items: notes },
        { id: "files", category: "records", label: "تصاویر", icon: "image", items: files },
      );
    } catch {
      recordSearchFailed = true;
    }
  }

  const visible = sections.filter((section) => show(section.category) && section.items.length > 0);
  return (
    <>
      <PageHeader route={ROUTE} />
      <div className="search-page" data-preline-demo>
        <form method="get" action={ROUTE} role="search" className="search-page__form">
          <FieldInput key={q} name="q" aria-label="عبارت جستجو" defaultValue={q} maxLength={MAX_SEARCH_QUERY} />
          <input type="hidden" name="kind" value={kind} />
          <button className="btn solid touch" type="submit"><Icon name="search" size="sm" /> جستجو</button>
          {q && <Link href={ROUTE} className="btn ghost touch"><Icon name="x" size="sm" /> پاک کردن</Link>}
        </form>
        <nav className="search-page__filters" aria-label="نوع نتیجه">
          {filters.map((filter) => (
            <Link key={filter.value} href={`${ROUTE}?${new URLSearchParams({ q, kind: filter.value })}`}
              className={`btn touch ${filter.value === kind ? "solid" : "ghost"}`}
              aria-current={filter.value === kind ? "page" : undefined}>
              <Icon name="filter" size="sm" /> {filter.label}
            </Link>
          ))}
        </nav>
        {recordSearchFailed && <p role="alert">نمایش رکوردها انجام نشد. برای تلاش دوباره، جستجو را بزنید.</p>}
        {visible.map((section) => (
          <section aria-labelledby={`search-results-${section.id}`} className="kblock" key={section.id}>
            <div className="bhead"><h2 id={`search-results-${section.id}`}>{section.label}</h2></div>
            <div className="kblock__body"><ul className="search-page__results">
              {section.items.map((hit) => (
                <li key={hit.id}>
                  <Link href={hit.href} className="sov__opt">
                    <Icon name={section.icon} size="sm" />
                    <span>{hit.label}{hit.sub && <small>{hit.sub}</small>}</span>
                  </Link>
                </li>
              ))}
            </ul></div>
          </section>
        ))}
        {!recordSearchFailed && visible.length === 0 && (
          <p role="status">{q ? "برای این عبارت نتیجه‌ای پیدا نشد." : "عبارت مورد نظر را وارد کنید."}</p>
        )}
      </div>
    </>
  );
}
