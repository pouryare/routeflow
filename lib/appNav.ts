/** The app navigation, grouped by the work each destination serves. The same groups feed
 *  the desktop header and the mobile «بیشتر» sheet. A group with one visible tab is a
 *  direct link in the desktop header (see pillModel).
 *
 *  Extracted from the layout so the shape can be tested -- the invariants that matter
 *  (every ready tab lands in exactly one group, no two visible tabs share a label or an
 *  href, where each destination lives) are asserted in tests/appNav.test.ts.
 *
 *  `ready` still gates a tab the way it did inline: a tab whose page does not exist for
 *  this role renders as a disabled span, because Next prefetches every <Link> and a link
 *  to a route the role cannot reach 404s in the console before anyone clicks it.
 */
import type { Role } from "./roles";
import { isVanRole, isOwner, OWNER_ROLES } from "./roles";

export type AppGroupId =
  | "day"
  | "customers"
  | "sales"
  | "ops"
  | "finance"
  | "accounts"
  | "reports"
  | "people"
  | "org"
  | "learning";

export const APP_GROUPS: { id: AppGroupId; label: string }[] = [
  { id: "day", label: "کار روزانه" },
  { id: "customers", label: "مشتریان و سرنخ‌ها" },
  { id: "sales", label: "فروش" },
  { id: "ops", label: "تحویل و انبار" },
  { id: "finance", label: "دریافت و پرداخت" },
  { id: "accounts", label: "حسابداری" },
  { id: "reports", label: "گزارش‌ها" },
  { id: "people", label: "همکاران" },
  { id: "org", label: "تنظیمات سازمان" },
  { id: "learning", label: "آموزش و راهنما" },
];

export type AppTab = {
  href: string;
  label: string;
  group: AppGroupId;
  /** False → renders as a disabled span for this role. */
  ready: boolean;
};

/** Manager-and-above, INCLUDING the platform's god key.
 *
 *  Both of these used to read `r === "owner"` and were therefore correct for every role
 *  except one. `OWNER_ROLES` is `["platform_owner", "owner"]` — platform_owner is a
 *  documented strict superset of owner (lib/roles.ts:68) — so the platform account saw a
 *  menu missing every owner tab, and proxy.ts sent it away from the pages behind them.
 *
 *  Found by the bidirectional drift test in tests/proxy.test.ts, which asserts the nav and
 *  the gate tell the same story. Fixing only the gate would have made them disagree in the
 *  other direction; fixing only the nav would have hidden a page the gate admits. The
 *  constant is what makes one edit enough. */
const isManager = (r: Role) => OWNER_ROLES.includes(r) || r === "group_manager";
const isRepLead = (r: Role) => OWNER_ROLES.includes(r) || r === "group_manager" || r === "rep_manager";

/** A driver's whole menu, and the whole truth.
 *
 *  This is not the full list filtered down. It is written out, because a filter would
 *  leave behind every tab whose `ready` happens to be unconditional -- nineteen of them,
 *  of which a driver can open exactly one. A driver is in the shell for the lead run and
 *  the academy, so the alternative is a header offering eighteen destinations that
 *  proxy.ts answers with a redirect, and Next prefetching each <Link> before anyone
 *  clicks.
 *
 *  So this list is a mirror of the driver allowlist in proxy.ts, and the two are asserted
 *  against each other in tests/proxy.test.ts -- a tab marked ready here that the gate would
 *  redirect is a lie the driver can click, and that test is what stops it coming back.
 *
 *  Two tabs. /crm/map-pins used to be the third, labelled «توقف‌های من» here and «پین‌های نقشه» on
 *  the same href for a rep lead -- one destination, two names, depending on who was
 *  holding the keys. The stops they drive are now the second section of /work/route, where a
 *  dual-hat person sees them and their deliveries together rather than navigating between
 *  two pages for one working day.
 *
 *  The objection library is here because it is useful standing at the door, which is the
 *  same reason proxy.ts allowlists it.
 */
/** A shareholder has one page. */
const SHAREHOLDER_TABS: AppTab[] = [{ href: "/reports/board", label: "سهم من", group: "reports", ready: true }];

const DRIVER_TABS: AppTab[] = [
  { href: "/work/route", label: "مسیر امروز", group: "day", ready: true },
  { href: "/sales/door-sale", label: "فروش در محل", group: "sales", ready: true },
  { href: "/sales/catalogue", label: "کالاها", group: "sales", ready: true },
  { href: "/finance/my-expenses", label: "هزینه‌های من", group: "finance", ready: true },
  { href: "/learning/academy", label: "آموزش", group: "learning", ready: true },
];

/** The full tab list for a role, in display order, each tab tagged with its group.
 *
 *  Labels are chosen so no two sit next to each other reading alike. Four used to open
 *  with «مسیر»; now the order pipeline is «تابلوی سفارش‌ها», one order's life is
 *  «پیگیری سفارش», the day's van trips are «سفرهای تحویل», and only «مسیریابی» (building
 *  the routes) and «برنامه‌ریز مسیر» (ordering a day's visits) keep the word.
 */
export function appTabs(session: { role: Role }): AppTab[] {
  const r = session.role;
  // Copied, not returned by reference: a caller that sorts or edits the result must not
  // be rearranging the shared constant for the next caller.
  if (r === "shareholder") return SHAREHOLDER_TABS.map((t) => ({ ...t }));
  // H3: the accountant sees the books and nothing else (proxy.ts confines the paths too).
  if (r === "accountant") return appTabs({ role: "owner" }).filter((t) => t.group === "accounts" && t.href !== "/accounting/shareholders").map((t) => ({ ...t }));
  if (isVanRole(r)) return DRIVER_TABS.map((t) => ({ ...t }));
  return [
    { href: "/work/today", label: "امروز", group: "day", ready: true },
    { href: "/work/pocket", label: "کارهای من", group: "day", ready: true },
    { href: "/work/tasks", label: "کارتابل", group: "day", ready: isRepLead(r) },

    { href: "/crm", label: "مشتریان و سرنخ‌ها", group: "customers", ready: true },
    { href: "/crm/coverage-map", label: "نقشهٔ پوشش", group: "customers", ready: true },
    { href: "/crm/map-pins", label: "پین‌های نقشه", group: "customers", ready: isRepLead(r) },
    { href: "/crm/complaints", label: "شکایات", group: "customers", ready: r !== "rep_manager" },
    { href: "/crm/gallery", label: "گالری تصاویر", group: "customers", ready: true },
    { href: "/crm/data-quality", label: "کیفیت اطلاعات", group: "customers", ready: isManager(r) },
    { href: "/crm/rating-tags", label: "برچسب‌های ارزیابی", group: "customers", ready: isOwner(r) },

    { href: "/sales/orders", label: "سفارش‌ها", group: "sales", ready: true },
    { href: "/sales/products", label: "کالاها و قیمت‌ها", group: "sales", ready: true },
    { href: "/sales/reps", label: "نمایندگان فروش", group: "sales", ready: isRepLead(r) },
    { href: "/sales/discounts", label: "تخفیف‌ها", group: "sales", ready: isOwner(r) },

    { href: "/operations/schedule", label: "برنامهٔ تحویل", group: "ops", ready: true },
    { href: "/operations/route-planner", label: "برنامه‌ریز مسیر", group: "ops", ready: isManager(r) },
    { href: "/operations/routing", label: "مسیریابی", group: "ops", ready: isManager(r) },
    { href: "/operations/stock", label: "انبار و خرید", group: "ops", ready: true },
    { href: "/operations/batches", label: "سری‌های ساخت", group: "ops", ready: isManager(r) },
    { href: "/operations/hours", label: "ساعت کار رانندگان", group: "ops", ready: isManager(r) },
    { href: "/operations/facilities", label: "مکان‌های ما", group: "ops", ready: isOwner(r) },

    { href: "/finance/my-expenses", label: "هزینه‌های من", group: "finance", ready: true },
    { href: "/finance/payments", label: "دریافت‌ها", group: "finance", ready: r !== "rep_manager" },
    { href: "/finance/cheques", label: "چک‌ها", group: "finance", ready: isManager(r) },
    { href: "/finance/commission", label: "پورسانت", group: "finance", ready: true },

    { href: "/accounting/trial-balance", label: "تراز آزمایشی", group: "accounts", ready: isOwner(r) },
    { href: "/accounting/journal", label: "دفتر روزنامه", group: "accounts", ready: isOwner(r) || r === "group_manager" },
    { href: "/accounting/balance-sheet", label: "ترازنامه", group: "accounts", ready: isOwner(r) },
    { href: "/accounting/income-statement", label: "سود و زیان", group: "accounts", ready: isOwner(r) },
    { href: "/accounting/money", label: "ورودی و خروجی پول", group: "accounts", ready: isOwner(r) },
    { href: "/accounting/payables", label: "بدهی تأمین‌کنندگان", group: "accounts", ready: isOwner(r) },
    { href: "/accounting/expenses", label: "هزینه‌ها", group: "accounts", ready: isOwner(r) || r === "group_manager" },
    { href: "/accounting/suppliers", label: "تأمین‌کنندگان", group: "accounts", ready: isOwner(r) },
    { href: "/accounting/shareholders", label: "شرکا", group: "accounts", ready: isOwner(r) },

    { href: "/reports/sales-summary", label: "خلاصهٔ فروش", group: "reports", ready: true },
    { href: "/reports/sales", label: "تحلیل فروش", group: "reports", ready: true },
    { href: "/reports/forecast", label: "پیش‌بینی", group: "reports", ready: isManager(r) },
    { href: "/reports/reasons", label: "دلیل‌های ناکامی", group: "reports", ready: isManager(r) },
    { href: "/reports/lead-sources", label: "منبع سرنخ‌ها", group: "reports", ready: isManager(r) },
    { href: "/reports/coverage", label: "گزارش پوشش", group: "reports", ready: r !== "phone_sales" },

    { href: "/people/users", label: "کاربران و دسترسی‌ها", group: "people", ready: isOwner(r) },
    { href: "/people/groups", label: "گروه‌ها", group: "people", ready: isOwner(r) },

    { href: "/admin/rules", label: "قانون‌ها", group: "org", ready: isOwner(r) },
    { href: "/admin/logins", label: "گزارش ورودها", group: "org", ready: isOwner(r) },
    { href: "/admin/status", label: "وضعیت سامانه", group: "org", ready: isOwner(r) },
    { href: "/admin/storage", label: "فضای ذخیره‌سازی", group: "org", ready: isOwner(r) },
    { href: "/admin/data", label: "داده‌ها", group: "org", ready: isOwner(r) },
    { href: "/admin/companies", label: r === "platform_owner" ? "شرکت‌ها" : "شرکت من", group: "org", ready: isOwner(r) },
    { href: "/admin/holidays", label: "تعطیلات", group: "org", ready: isOwner(r) },

    { href: "/learning/academy", label: "آموزش", group: "learning", ready: true },
  ];
}

/** Detail pages that live under a tab without sharing its path. /accounting/ledger/7 is
 *  reached from «تراز آزمایشی» (each account code opens its ledger) but no tab's href is a
 *  prefix of it, so without this the header lit nothing and showed no sibling tabs there. */
export const NAV_PARENT: Record<string, string> = {
  "/accounting/ledger": "/accounting/trial-balance",
};

/** The ready tab a pathname belongs to: longest-prefix match, then a NAV_PARENT entry. One
 *  rule for the header pill, the page header and the phone's bar. */
export function currentTab<T extends { href: string; ready: boolean }>(pathname: string, tabs: T[]): T | undefined {
  const match = (path: string) =>
    tabs
      .filter((t) => t.ready && (path === t.href || path.startsWith(`${t.href}/`)))
      .sort((a, b) => b.href.length - a.href.length)[0];
  const hit = match(pathname);
  if (hit) return hit;
  const parent = Object.entries(NAV_PARENT).find(([p]) => pathname === p || pathname.startsWith(`${p}/`))?.[1];
  return parent ? tabs.find((t) => t.ready && t.href === parent) : undefined;
}

/** The group whose tab is currently active (see currentTab).
 *  Falls back to the first group that has a ready tab. */
export function activeGroup(pathname: string, tabs: AppTab[]): AppGroupId {
  const hit = currentTab(pathname, tabs);
  if (hit) return hit.group;
  return tabs.find((t) => t.ready)?.group ?? APP_GROUPS[0].id;
}
