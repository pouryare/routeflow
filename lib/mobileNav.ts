import { APP_GROUPS, appTabs, type AppGroupId, type AppTab } from "@/lib/appNav";
import type { IconName } from "@/components/meridian/icon-map";
import { ROLES, canSell, isVanRole, type Role } from "@/lib/roles";
import { accountLinks, type AccountLink } from "@/lib/accountLinks";

/** The phone's navigation: a bar of the few places each role goes dozens of times a day, and a
 *  «بیشتر» sheet holding everything else. The 30-destination pill in the header does not fit a
 *  thumb; this does, and it is derived from the same `appTabs` the pill uses so the two cannot
 *  disagree about what a role may open (tests/mobile-nav.test.ts holds the drift).
 *
 *  Order = thumb order, most used first. A route renamed in appNav fails a test here instead of
 *  silently dropping out of the bar. */
export const PRIMARY_BY_ROLE: Partial<Record<Role, string[]>> = {
  platform_owner: ["/work/today", "/crm", "/sales/orders", "/crm/coverage-map"],
  owner: ["/work/today", "/crm", "/sales/orders", "/crm/coverage-map"],
  group_manager: ["/work/today", "/crm", "/sales/orders", "/crm/coverage-map"],
  rep_manager: ["/work/today", "/crm", "/work/tasks", "/crm/coverage-map"],
  phone_sales: ["/work/today", "/crm", "/work/pocket", "/sales/orders"],
  // Vans: the bar is simply their four tabs (appNav writes that menu out by hand).
  field_rep: ["/work/route", "/sales/door-sale", "/sales/catalogue", "/learning/academy"],
  delivery_driver: ["/work/route", "/sales/door-sale", "/sales/catalogue", "/learning/academy"],
};

/** One glyph per bar destination. Every item is icon AND word (the icon rule), and the glyph is
 *  not a second opinion about the word: it is the same shape the page uses elsewhere. */
export const TAB_ICON: Record<string, IconName> = {
  "/work/today": "calendar",
  "/crm": "users",
  "/work/pocket": "clipboard",
  "/finance/my-expenses": "wallet",
  "/sales/orders": "receipt",
  "/work/tasks": "list",
  "/crm/coverage-map": "map",
  "/work/route": "route",
  "/sales/door-sale": "handshake",
  "/sales/catalogue": "package",
  "/learning/academy": "star",
};

export interface BottomTabs {
  primary: AppTab[];
  more: { id: AppGroupId; label: string; tabs: AppTab[] }[];
  /** «حساب من», last in the «بیشتر» sheet: settings and (owners) «ورود به‌عنوان…». On a desk
   *  these sit behind the avatar; on a phone the avatar is at the top, out of the thumb's
   *  reach, so the sheet carries them too. A link that is already a tab is left out. */
  account: AccountLink[];
}

export function bottomTabs(session: { role: Role }): BottomTabs {
  const all = appTabs(session).filter((t) => t.ready);
  const wanted = PRIMARY_BY_ROLE[session.role] ?? [];
  const primary = wanted.map((h) => all.find((t) => t.href === h)).filter((t): t is AppTab => !!t).slice(0, 4);
  const taken = new Set(primary.map((t) => t.href));
  const more = APP_GROUPS.map((g) => ({
    id: g.id,
    label: g.label,
    tabs: all.filter((t) => t.group === g.id && !taken.has(t.href)),
  })).filter((g) => g.tabs.length > 0);
  const tabHrefs = new Set(all.map((t) => t.href));
  const account = accountLinks(session).filter((l) => !tabHrefs.has(l.href));
  return { primary, more, account };
}

export type QuickActionId = "reminder" | "note" | "order" | "payment" | "complaint";

export interface QuickAction {
  id: QuickActionId;
  label: string;
  icon: IconName;
  /** Where it goes. Absent for an action that opens its sheet right where you are. */
  href?: string;
  /** The tab the role must be able to open for this to make sense: no button that leads to a
   *  refusal. */
  requires?: string;
  /** Roles whose page opens but whose write is refused by the API (a rep manager can read the
   *  orders list; the orders endpoint does not let them sell). */
  except?: Role[];
}

/** The things done standing up, from anywhere. A reminder or a note needs no page; the others
 *  open the page's own tap flow (the page reads `?new=1` / `?quick=1` and opens it). */
export const QUICK_ACTIONS: QuickAction[] = [
  { id: "reminder", label: "ثبت یادآوری", icon: "clock" },
  { id: "note", label: "ثبت یادداشت", icon: "edit" },
  { id: "order", label: "سفارش تازه", icon: "receipt", href: "/sales/orders/new?quick=1", requires: "/sales/orders", except: ROLES.filter((r) => !canSell(r)) },
  { id: "payment", label: "ثبت دریافت", icon: "wallet", href: "/finance/payments?new=1", requires: "/finance/payments" },
  { id: "complaint", label: "ثبت شکایت", icon: "warn", href: "/crm/complaints?new=1", requires: "/crm/complaints" },
];

/** Long-press shortcuts on the installed app icon (Z14, app/manifest.ts): record payment, new
 *  order, record expense. Each opens the page's own tap flow, like the «+ ثبت» sheet. */
export const APP_SHORTCUTS: { label: string; href: string }[] = [
  { label: "ثبت دریافت", href: "/finance/payments?new=1" },
  { label: "سفارش تازه", href: "/sales/orders/new?quick=1" },
  { label: "ثبت هزینه", href: "/accounting/expenses?new=1" },
];

export function quickActionsFor(session: { role: Role }): QuickAction[] {
  // A shareholder's login is the one read-only page; every action here writes.
  if (isVanRole(session.role) || session.role === "shareholder" || session.role === "accountant") return [];
  const reachable = new Set(appTabs(session).filter((t) => t.ready).map((t) => t.href));
  return QUICK_ACTIONS.filter((a) => (!a.requires || reachable.has(a.requires)) && !a.except?.includes(session.role));
}
