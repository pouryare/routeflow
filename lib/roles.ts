/** Who someone is, in a module a browser can import.
 *
 *  This union used to live in db.ts, which is the natural home for it -- except that
 *  db.ts imports node:sqlite, so no client component can touch it. The admin screen
 *  therefore kept its own hand-copied duplicate of the same four strings, and the two
 *  drifted the first time a role was added: a `Record<Role, string>` in one file cannot
 *  notice a union that changed in another.
 *
 *  So the union lives here, with no dependencies at all, and db.ts re-exports it. Adding
 *  a role is now one edit that the type checker propagates everywhere.
 */

export type Role =
  | "platform_owner"
  | "owner"
  | "group_manager"
  | "rep_manager"
  | "phone_sales"
  | "field_rep"
  | "delivery_driver"
  | "shareholder"
  | "accountant";

/** Ordered widest access first, which is also the order they read best in a dropdown. */
export const ROLES: Role[] = [
  "platform_owner",
  "owner",
  "group_manager",
  "rep_manager",
  "phone_sales",
  "field_rep",
  "delivery_driver",
  "shareholder",
  "accountant",
];

/** The two roles that work a route in a vehicle.
 *
 *  A gate written as `role === "driver"` fails OPEN the moment a second van role exists:
 *  the comparison is simply false, so the gate admits everything instead of refusing. That
 *  is how a field rep ends up holding the whole sales shell. Gate on membership here. */
export const VAN_ROLES: Role[] = ["field_rep", "delivery_driver"];

/** The founder's role: the one that spans every company. */
export function isPlatformOwner(role: string): boolean {
  return role === "platform_owner";
}

export function isVanRole(role: Role): boolean {
  return VAN_ROLES.includes(role);
}

/** Roles that manage: full authority inside their own scope.
 *
 *  `platform_owner` is a strict SUPERSET of `owner` — the god key, used only when the
 *  founder acts as himself. The scoping layer in lib/session.ts has treated it as
 *  all-powerful since Phase 0a (`scopeGroupIds` → "all", `orgFilter` → empty); what was
 *  missing was its name in the 185 gates that spelled their own role list.
 *
 *  This constant is that name, stated once, so `tsc` propagates it and
 *  tests/platform-owner-reach.test.ts can assert it against the real source tree.
 *
 *  NOT every role list is a management list. The order state machine's `OrderRole`, the
 *  per-role data-scoping queries, `SELF_ROLES` and the van-only lists are deliberately
 *  excluded — those ask "who does this job", not "who is in charge". */
export const MANAGE_ROLES: Role[] = ["platform_owner", "owner", "group_manager"];

/** Who works the pin pool (/crm/map-pins) and the data behind it: places on the map nobody has decided
 *  about yet, the lists they are filed into, and the runs built from them.
 *
 *  The managers, plus the rep manager, who looks after the sales reps and hands them work. Scope
 *  is limited to the manager's assigned groups or all groups in the deputy's company. DISTINCT from MANAGE_ROLES on purpose: widening
 *  MANAGE_ROLES itself would hand a rep manager the accounting, cheques and batches too. */
export const PIN_POOL_ROLES: Role[] = [...MANAGE_ROLES, "rep_manager"];

/** Owner-only gates, plus the god key.
 *
 *  A DISTINCT constant from `MANAGE_ROLES`, and the distinction is load-bearing: a bare
 *  `["owner"]` in the original code meant "the owner of this organisation", NOT "any
 *  manager". Swapping those two for MANAGE_ROLES quietly granted group_manager the
 *  organisation's own user list, group CRUD, commission rates, payments and catalogue
 *  writes — and six test files said so immediately.
 *
 *  Kept separate rather than folded in so a future sweep cannot make the same swap: the
 *  name says which is which, and `OWNER_ROLES` reads as owner-only at the call site. */
const COMPANY_OWNER_ROLES: readonly Role[] = ["owner"];
export const OWNER_ROLES: Role[] = ["platform_owner", "owner"];

/** H3: who reads every accounting page and may post, reverse and close: the owners and the accountant.
 *  DISTINCT from OWNER_ROLES on purpose: an accountant has no user admin, prices or commission. */
export const ACCOUNTING_ROLES: Role[] = [...OWNER_ROLES, "accountant"];
export const isAccountant = (r: Role | string | null | undefined): boolean => r === "accountant";

/** The accountant's login is the books and its own settings, nothing else (proxy.ts confines it). */
export const ACCOUNTANT_PATHS = ["/accounting", "/api/accounting", "/settings", "/password", "/api/logout", "/api/me", "/api/prefs", "/api/notifications", "/api/push/subscribe", "/api/tutorials", "/tutorials/voice"];
export const isAccountantPath = (pathname: string) => {
  if (pathname.includes("..") || pathname.includes("\\") || pathname.includes("%")) return false;
  if (ACCOUNTANT_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return true;
  return !pathname.startsWith("/api") && /\.[a-z0-9]+$/i.test(pathname);
};

/** Owner-only, INCLUDING the platform's god key.
 *
 *  Derived from `OWNER_ROLES` on purpose. Writing `r === "owner"` at a call site is the bug
 *  this exists to prevent: it is correct for everything except `platform_owner`, who is a
 *  strict superset and would be locked out of the accounting section by a gate that reads
 *  right, tests green, and looks deliberate. */
export const isCompanyOwner = (role: string) => COMPANY_OWNER_ROLES.some(owner => owner === role);
export const isOwner = (role: string) => OWNER_ROLES.some((ownerRole) => ownerRole === role);
export const isDeputy = (role: string) => role === "rep_manager";

/** Who may record a sale: every role except the rep manager, who manages the people who sell.
 *  The order API admits exactly this set, and every «ثبت سفارش تازه» button asks it first, so
 *  no one is offered a form whose save will be refused. */
export const SELL_ROLES: Role[] = ["platform_owner", "owner", "group_manager", "phone_sales", "field_rep", "delivery_driver"];
/** The read-only partner login: one page, no company data. */
/** A group manager, who runs assigned groups (the one role the Academy and handover rules name directly). */
export const isPhoneSales = (r: Role | string | null | undefined): boolean => r === "phone_sales";
export const isGroupManager = (r: Role | string | null | undefined): boolean => r === "group_manager";
export const isShareholder = (r: Role | string | null | undefined): boolean => r === "shareholder";
export const canSell = (r: Role | string | null | undefined): boolean => SELL_ROLES.includes(r as Role);

export const ROLE_LABEL: Record<Role, string> = {
  platform_owner: "مدیر سامانه",
  owner: "مدیرعامل",
  group_manager: "مدیر فروش",
  rep_manager: "معاون مدیرعامل",
  phone_sales: "کارشناس فروش تلفنی",
  field_rep: "کارشناس فروش میدانی",
  delivery_driver: "راننده (توزیع و پخش)",
  shareholder: "عضو هیئت‌مدیره / ذی‌نفع",
  accountant: "حسابدار",
};

/** Names the `Role` union RETIRED but `users.role`'s CHECK still admits, on purpose.
 *
 *  'driver' split into `field_rep` + `delivery_driver` and 'salesperson' into `phone_sales`.
 *  The CHECK keeps admitting both so an account created by a script that predates the split
 *  keeps working instead of failing to log in — see tests/salesperson-role.test.ts, which
 *  asserts the insert still succeeds. Retiring a NAME and refusing the old ROWS are two
 *  different decisions, and only the second one was taken.
 *
 *  The hazard is that the retirement is invisible in the type. `lib/session.ts` and
 *  `user_roles_after_insert` both launder these strings through `as Role`, so the picker
 *  receives "driver" wearing a `Role` costume — and `ROLE_LABEL[r] ?? r` then printed the
 *  raw English token on a Persian screen. Four components had that fallback.
 *
 *  So: the labels live here, and `roleLabel()` is the only sanctioned way to name a role.
 *  tests/role-label-legacy.test.ts reads this CHECK back out of db.ts and fails if anything
 *  storable lacks a label, which is what stops the next retirement from repeating this. */
export const RETIRED_ROLE_LABEL: Record<string, string> = {
  driver: "راننده",
  salesperson: "فروشنده",
};

/** The Persian name for a role, whatever version of the name the row still carries.
 *
 *  Total on purpose: the last argument is a human-facing placeholder, never the raw token.
 *  Returning "driver" to a Persian reader is the bug this exists to make impossible. */
export function roleLabel(role: string): string {
  return (
    ROLE_LABEL[role as Role] ??
    RETIRED_ROLE_LABEL[role] ??
    "نامشخص" // نامشخص = "unknown" — a Persian word, not an empty button.
  );
}

/** What each role is for, shown beside the picker when creating an account -- the labels
 *  alone do not say that a فروشنده sees only their own orders. */
export const ROLE_DESCRIPTION: Record<Role, string> = {
  platform_owner: "دسترسی به همه سازمان‌ها — فقط برای پشتیبانی سامانه",
  owner: "دسترسی کامل به همه گروه‌ها، حساب‌ها و گزارش‌های سازمان خودش",
  group_manager: "همه مشتریان، مناطق و سفارش‌های گروه‌های خودش",
  rep_manager: "تأیید تخفیف‌های ارجاعی شرکت در سقف تعیین‌شده؛ مدیریت نمایندگان همه گروه‌های شرکت",
  phone_sales: "فقط سفارش‌هایی که خودش ثبت کرده، تماس‌هایش و پورسانت خودش",
  field_rep: "بازدیدها و مسیرهای میدانی خودش — مشتری‌های گروه خودش",
  delivery_driver: "فقط مسیر و تحویل‌های امروز خودش",
  shareholder: "خلاصهٔ ماهانهٔ درآمد، سود ناخالص، تعداد سفارش و وصولی شرکت",
  accountant: "همه صفحه‌ها و خروجی‌های حسابداری؛ ثبت سند دستی، ابطال سند و بستن ماه و سال. بدون مدیریت کاربران، قیمت و پورسانت",
};

/** Whether this role's browser runs the offline sync client at all.
 *
 * `platform_owner` is the vendor, not a field device: they are the one account that spans
 * every tenant, so there is no single organisation whose rows a pull could hand them. The
 * answer is stated HERE rather than at each of the three places that need it — the two
 * routes, and the shell that decides whether to mount the client — because a
 * `role === "platform_owner"` written out a third time is a list that can drift, which is
 * exactly the failure mode MANAGE_ROLES and OWNER_ROLES exist to prevent.
 *
 * NOT the same question as MANAGE_ROLES/OWNER_ROLES, so deliberately not derived from
 * them: those ask "is this person in charge", this asks "does this person work from a
 * device that goes offline". Deriving one from the other would silently enrol a role the
 * moment it was promoted to management.
 *
 * The routes keep their own refusal even though the shell now declines to ask. The route is
 * the authoritative, DB-backed check — this is a hint that spares the browser a request,
 * not the thing standing between a cross-tenant pull and the wrong account. */
export function hasSyncClient(role: Role): boolean {
  return role !== "platform_owner" && role !== "shareholder" && role !== "accountant";
}

/** Where a signed-in person lands. A van role never enters the sales shell; everyone else,
 *  the vendor's platform_owner included, starts on the day's briefing, which already
 *  scopes itself to "all" for them. */
export function homePathFor(role: Role): string {
  if (role === "shareholder") return "/reports/board";
  if (role === "accountant") return "/accounting/journal";
  return isVanRole(role) ? "/work/route" : "/work/today";
}

/** A shareholder's login is a window onto their own share and nothing else. proxy.ts sends every path
 *  outside this list back to /reports/board, so a role the rest of the app has never heard of cannot be the
 *  way into it: the sales shell, the APIs and the books are all out of reach, whatever their own gates say. */
export const SHAREHOLDER_PATHS = ["/reports/board", "/settings", "/password", "/api/logout", "/api/me", "/api/prefs", "/api/notifications", "/api/push/subscribe", "/api/tutorials", "/tutorials/voice"];
export const isShareholderPath = (pathname: string) => {
  if (pathname.includes("..") || pathname.includes("\\") || pathname.includes("%")) return false;
  if (SHAREHOLDER_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return true;
  // Icons and fonts are static files; an API path never is, whatever its last characters look like.
  return !pathname.startsWith("/api") && /\.[a-z0-9]+$/i.test(pathname);
};
