import { activityFor, settlementsFor, staffCashHandovers, staffOrdersForDay, staffActivityTimeline, STAFF_ACTIVITY_KINDS, type Daily } from "@/lib/repo/staffProfile";
import Link from "next/link";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import Avatar from "@/components/meridian/Avatar";
import { APP_GROUPS, appTabs } from "@/lib/appNav";
import { COOKIE_NAME } from "@/lib/auth";
import { faNum, faToman } from "@/lib/format";
import { faJalaliDate, jalaliToIsoDate, shiftMonth, tehranTodayIso, todayJalali } from "@/lib/jalali";
import { auditHistory } from "@/lib/repo/auditLog";
import { listGroups } from "@/lib/repo/groupsAdmin";
import { roleEndsFor, rolesFor } from "@/lib/repo/userRoles";
import { findUserInOrg, listUsers } from "@/lib/repo/usersAdmin";
import { isOwner, ROLE_DESCRIPTION, roleLabel, type Role } from "@/lib/roles";
import { getSessionFromCookies } from "@/lib/session";
import { allowsMultipleGroups, hasAllGroups, userGroupIds } from "@/lib/userGroups";

function monthPeriod(offset: number, throughDay?: number) {
  const now = todayJalali();
  const month = shiftMonth(now.jy, now.jm, offset);
  const next = shiftMonth(month.jy, month.jm, 1);
  const from = jalaliToIsoDate(month.jy, month.jm, 1);
  const end = jalaliToIsoDate(next.jy, next.jm, 1);
  const until = throughDay
    ? new Date(Math.min(Date.parse(end), Date.parse(from) + throughDay * 86_400_000)).toISOString().slice(0, 10)
    : end;
  const to = new Date(Date.parse(until) - 86_400_000).toISOString().slice(0, 10);
  return { from, to, until };
}

const METRICS = {
  netSales: "فروش خالص تحویل‌شده",
  visitSales: "فروش از کانال بازدید",
  followUps: "پیگیری‌های انجام‌شده",
  orders: "سفارش‌های ثبت‌شده", completed: "سفارش‌های تکمیل‌شده", returns: "سفارش‌های برگشتی",
  delivered: "تحویل موفق", refused: "تحویل ناموفق", visits: "بازدید میدانی", received: "وصولی ثبت‌شده از مشتری",
} as const;

const METRIC_ACTIVITY: Record<keyof typeof METRICS, typeof STAFF_ACTIVITY_KINDS[number]> = {
  netSales: "order", visitSales: "order", orders: "order", completed: "order", returns: "order",
  delivered: "delivery", refused: "delivery", visits: "visit", followUps: "follow-up", received: "receipt",
};

export default async function StaffProfile({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ month?: string; back?: string; source?: string; history?: string; role?: string; day?: string; activity?: string; metric?: string }>;
}) {
  const session = await getSessionFromCookies((await cookies()).get(COOKIE_NAME)?.value);
  if (!session) redirect("/login");
  if (!isOwner(session.role)) redirect("/reports/sales-summary");
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  const user = await findUserInOrg(id, session.organizationId);
  if (!user) notFound();

  const search = await searchParams;
  const offset = search.month === "previous" ? -1 : 0;
  const comparableDay = offset === 0 ? todayJalali().jd : undefined;
  const period = monthPeriod(offset, comparableDay);
  const [held, groups, activity, previous, history, colleagues, roleEnds] = await Promise.all([
    rolesFor(id),
    listGroups(session.organizationId),
    activityFor(session.organizationId, id, period),
    activityFor(session.organizationId, id, monthPeriod(offset - 1, comparableDay)),
    auditHistory(session.organizationId, { table: "users", rowId: id }),
    listUsers(session.organizationId),
    roleEndsFor(id),
  ]);
  const roles = held.length ? held : [user.role];
  const groupIds = userGroupIds(user);
  const memberships = groupIds.flatMap((groupId) => {
    const group = groups.find((item) => Number(item.id) === groupId);
    return group ? [String(group.name)] : [];
  });
  const sharesGroup = (candidate: typeof colleagues[number], groupId: number) =>
    [candidate.group_id, ...(Array.isArray(candidate.additional_group_ids) ? candidate.additional_group_ids : [])]
      .some((id) => Number(id) === groupId);
  const managers = colleagues.filter((candidate) => candidate.id !== id && candidate.active &&
    (candidate.held_roles.includes("group_manager") || candidate.role === "group_manager") &&
    groupIds.some((groupId) => sharesGroup(candidate, groupId)));
  const directManager = colleagues.find((candidate) => candidate.id === user.direct_manager_id);
  const directReports = colleagues.filter((candidate) => candidate.direct_manager_id === id);
  const names = memberships.join("، ") || "بدون گروه";

  const statements = await settlementsFor(session.organizationId, id, roles, period);
  const back = new URLSearchParams();
  const provided = new URLSearchParams(typeof search.back === "string" ? search.back : "");
  for (const key of ["q", "role", "group", "status"]) {
    const value = provided.get(key);
    if (value) back.set(key, value);
  }
  const returnHref = `/people/users?${back}${search.source === "chart" ? "#role-chart-title" : ""}`;
  back.set("edit", String(id));
  const editHref = `/people/users?${back}`;
  const profileQuery = new URLSearchParams();
  if (search.back) profileQuery.set("back", search.back);
  if (search.source) profileQuery.set("source", search.source);
  if (offset) profileQuery.set("month", "previous");
  const selectedRole = roles.find((role) => role === search.role);
  if (selectedRole) profileQuery.set("role", selectedRole);
  const monthQuery = new URLSearchParams(profileQuery);
  if (offset) monthQuery.delete("month");
  else monthQuery.set("month", "previous");
  const accessColumns = ["role", "roles", "role_ends", "group_id", "group_ids", "additional_group_ids", "active"];
  const accessOnly = search.history === "access";
  if (!accessOnly) profileQuery.set("history", "access");
  const audit = accessOnly ? history.filter((entry) => isAccessChange(entry.changes_json, accessColumns)) : history;

  const cashHandovers = await staffCashHandovers(session.organizationId, id, period);
  const roleMetrics: Partial<Record<Role, (keyof typeof METRICS)[]>> = {
    delivery_driver: ["delivered", "refused", "received"],
    field_rep: ["visits", "followUps", "orders", "completed", "returns", "received", "netSales", "visitSales"],
    phone_sales: ["orders", "completed", "returns", "received", "netSales"],
  };
  const metrics = Object.entries(METRICS).filter(([key]) =>
    !selectedRole || !roleMetrics[selectedRole] || roleMetrics[selectedRole].includes(key as keyof typeof METRICS));
  const metric = (Object.keys(METRICS) as (keyof typeof METRICS)[]).find((key) => key === search.metric);
  const storedKind = metric ? METRIC_ACTIVITY[metric] : STAFF_ACTIVITY_KINDS.find((kind) => kind === search.activity);
  const activityKind = search.activity === "commission" || search.activity === "access" ? search.activity : storedKind;
  const timeline = !activityKind || storedKind ? await staffActivityTimeline(session.organizationId, id, period, storedKind, metric) : [];
  const changes = history.filter((entry) => isAccessChange(entry.changes_json, accessColumns));
  const day = typeof search.day === "string" && activity.some((row) => row.day === search.day) ? search.day : null;
  const orders = day ? await staffOrdersForDay(session.organizationId, id, day) : [];
  return (
    <div className="grid gap-4" dir="rtl">
      <header className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface p-4">
        <Avatar userId={id} name={user.display_name} src={user.avatar_url} size={48} />
        <div className="flex-1">
          <h1 className="text-xl font-semibold">{user.display_name}</h1>
          <p className="text-sm text-text-muted">{user.active ? "فعال" : "غیرفعال"} · {user.username}</p>
        </div>
        <Link className="flex min-h-11 items-center text-accent" href={returnHref}>بازگشت به حساب‌ها</Link>
        <Link className="flex min-h-11 items-center text-accent" href={editHref}>ویرایش حساب</Link>
      </header>

      <section className="rounded-lg border border-border bg-surface p-4">
        <h2 className="sechead__title">نقش‌ها و دسترسی</h2>
        {roles.map((role) => {
          const end = roleEnds[role];
          const remaining = end ? Math.round((Date.parse(end) - Date.parse(tehranTodayIso())) / 86_400_000) : null;
          return (
          <details key={role} className="border-b border-border py-1">
            <summary className="min-h-11 cursor-pointer py-2">{roleLabel(role)} · {hasAllGroups(role) ? "همه گروه‌ها" : allowsMultipleGroups(role) ? names : memberships[0] ?? "بدون گروه"}{end ? ` · تا ${faJalaliDate(end)}` : ""}</summary>
            {remaining !== null && remaining <= 3 && <p className="text-xs text-warn">{remaining === 0 ? "تا پایان امروز" : `${faNum(remaining)} روز مانده`}</p>}
            <RolePages role={role} />
          </details>
          );
        })}
        {Object.entries(roleEnds).filter(([, date]) => date < tehranTodayIso()).map(([role, date]) =>
          <p key={role} className="py-1 text-xs text-text-muted">{roleLabel(role)} · منقضی در {faJalaliDate(date)}</p>)}
      </section>

      <section className="rounded-lg border border-border bg-surface p-4">
        <h2 className="sechead__title">جایگاه در سازمان</h2>
        <p className="text-sm text-text-muted">{names}</p>
        <ReportingLinks {...{ directManager, directReports }} />
        {managers.length > 0 && <ul className="mt-2 border-r border-border pr-3">
          {managers.map((manager) => <li key={manager.id}>
            <Link className="flex min-h-11 items-center gap-2 text-accent" href={`/people/users/${manager.id}`}>
              <Avatar userId={manager.id} name={String(manager.display_name)} src={typeof manager.avatar_url === "string" ? manager.avatar_url : null} />
              {String(manager.display_name)}
              <span className="text-xs text-text-muted">
                {groups.filter((group) => groupIds.includes(Number(group.id)) &&
                  sharesGroup(manager, Number(group.id))).map((group) => group.name).join("، ")}
              </span>
            </Link>
          </li>)}
        </ul>}
      </section>

      <ActivityPanel {...{ roles, selectedRole, offset, monthQuery, profileQuery, period, activity, previous, metrics, day, orders }} />
      <FinancePanel {...{ statements, cashHandovers }} />
      <TimelinePanel {...{ timeline, activityKind, profileQuery, statements, changes, period, metric }} />

      <section className="rounded-lg border border-border bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="sechead__title">تاریخچهٔ حساب</h2>
          <Link className="flex min-h-11 items-center text-accent" href={`?${profileQuery}#history`}>{accessOnly ? "همهٔ تغییرات" : "فقط تغییرات دسترسی"}</Link>
        </div>
        <div id="history">
          {audit.length ? audit.map((entry) => <details id={`account-change-${entry.id}`} key={entry.id} className="border-b border-border">
            <summary className="min-h-11 cursor-pointer py-2 text-sm">{entry.actor_name ?? "سامانه"} · {faJalaliDate(entry.created_at)} · {entry.lines[0] ?? "تغییر حساب"}</summary>
            <ul className="space-y-1 pb-2 text-sm text-text-muted">{entry.lines.map((line, index) => <li key={index}>{line}</li>)}</ul>
          </details>) : <p className="py-2 text-sm text-text-muted">تغییری ثبت نشده است.</p>}
        </div>
      </section>
    </div>
  );
}


function ReportingLinks({ directManager, directReports }: {
  directManager?: Awaited<ReturnType<typeof listUsers>>[number];
  directReports: Awaited<ReturnType<typeof listUsers>>;
}) {
  return (
    <div className="my-2 space-y-1 text-sm">
      {directManager
        ? <Link className="inline-flex min-h-11 items-center text-accent" href={`/people/users/${directManager.id}`}>
          مدیر مستقیم: {String(directManager.display_name)}{directManager.active ? "" : " · غیرفعال"}
        </Link>
        : <p className="text-text-muted">مدیر مستقیم تعیین نشده است.</p>}
      {directReports.length > 0 && <ul className="flex flex-wrap items-center gap-x-3" aria-label="همکاران زیر نظر">
        <li className="font-medium">همکاران زیر نظر</li>
        {directReports.map((report) => <li key={report.id}>
          <Link className="inline-flex min-h-11 items-center text-accent" href={`/people/users/${report.id}`}>{String(report.display_name)}</Link>
        </li>)}
      </ul>}
    </div>
  );
}

function RolePages({ role }: { role: Role }) {
  const tabs = appTabs({ role }).filter((tab) => tab.ready);
  return (
    <div className="pb-2 text-sm text-text-muted">
      <p>{ROLE_DESCRIPTION[role]}</p>
      <p className="mt-2 font-medium">صفحه‌های منو در این نقش</p>
      <dl>{APP_GROUPS.map((group) => {
        const labels = tabs.filter((tab) => tab.group === group.id).map((tab) => tab.label);
        return labels.length ? <div key={group.id} className="my-1">
          <dt className="font-medium">{group.label}</dt>
          <dd>{labels.join("، ")}</dd>
        </div> : null;
      })}</dl>
    </div>
  );
}

function ActivityPanel({ roles, selectedRole, offset, monthQuery, profileQuery, period, activity, previous, metrics, day, orders }: {
  roles: Role[]; selectedRole?: Role; offset: number; monthQuery: URLSearchParams; profileQuery: URLSearchParams;
  period: ReturnType<typeof monthPeriod>; activity: Daily[]; previous: Daily[]; metrics: [string, string][];
  day: string | null; orders: Awaited<ReturnType<typeof staffOrdersForDay>>;
}) {
  const total = (rows: Daily[], metric: keyof typeof METRICS) => rows.reduce((sum, row) => sum + row[metric], 0);
  const volume = (row: Daily) => row.orders + row.delivered + row.refused + row.visits + row.followUps;
  const peak = Math.max(1, ...activity.map(volume));
  return (
    <section className="rounded-lg border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="sechead__title">عملکرد و فعالیت</h2>
        <Link className="flex min-h-11 items-center text-accent" href={`?${monthQuery}`}>{offset ? "ماه جاری" : "ماه گذشته"}</Link>
      </div>
      <p className="text-sm text-text-muted">{faJalaliDate(period.from)} تا {faJalaliDate(period.to)}</p>
      {roles.length > 1 && <nav aria-label="شاخص‌های نقش" className="flex flex-wrap gap-2">
        {[null, ...roles].map((role) => {
          const query = new URLSearchParams(monthQuery);
          if (offset) query.set("month", "previous");
          else query.delete("month");
          if (role) query.set("role", role);
          else query.delete("role");
          return <Link key={role ?? "all"} href={`?${query}`} aria-current={(selectedRole ?? null) === role ? "true" : undefined}
            className="flex min-h-11 items-center rounded border border-border px-2 text-sm aria-current:bg-accent aria-current:text-accent-foreground">
            {role ? roleLabel(role) : "همهٔ شاخص‌ها"}
          </Link>;
        })}
      </nav>}
      <dl className="my-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {metrics.map(([key, label]) => {
          const metric = key as keyof typeof METRICS;
          const format = metric === "received" || metric === "netSales" || metric === "visitSales" ? faToman : faNum;
          return <div key={key} className="rounded border border-border p-2">
            <dt className="text-sm text-text-muted">{label}</dt>
            <dd className="font-semibold">
              <Link href={`?${new URLSearchParams({ ...Object.fromEntries(profileQuery), metric })}#timeline`}
                className="inline-flex min-h-11 items-center text-accent"
                aria-label={`ریز ${label}، ${format(total(activity, metric))}`}>{format(total(activity, metric))}</Link>
            </dd>
            <dd className="text-xs text-text-muted">دورهٔ قبل {format(total(previous, metric))}</dd>
          </div>;
        })}
      </dl>
      <h3 className="font-medium">تعداد فعالیت‌های ثبت‌شده در هر روز</h3>
      {activity.length ? <ul className="my-2 space-y-1">
        {activity.map((row) => <li key={row.day}>
          <details>
            <summary className="min-h-11 cursor-pointer py-2 text-sm">
              {faJalaliDate(row.day)} · {faNum(volume(row))}
              <span aria-hidden="true" className="mt-1 block h-1 rounded bg-accent" style={{ width: `${volume(row) * 100 / peak}%` }} />
            </summary>
            <p className="pb-2 text-xs text-text-muted">{metrics.map(([key, label]) =>
              `${label} ${key === "received" || key === "netSales" || key === "visitSales" ? faToman(row[key]) : faNum(row[key as Exclude<keyof Daily, "day">])}`).join(" · ")}</p>
            {!!row.orders && <Link className="flex min-h-11 items-center text-accent" href={`?${new URLSearchParams({ ...Object.fromEntries(profileQuery), day: row.day })}#day-orders`}>سفارش‌های این روز</Link>}
          </details>
        </li>)}
      </ul> : <p className="py-2 text-sm text-text-muted">فعالیتی در این دوره ثبت نشده است.</p>}
      {day && <div id="day-orders" className="my-2 border-t border-border pt-2">
        <h3 className="font-medium">سفارش‌های {faJalaliDate(day)}</h3>
        <ul>{orders.map((order) => <li key={Number(order.id)}>
          <Link href={`/sales/orders/${Number(order.id)}`} className="flex min-h-11 items-center text-accent">{String(order.order_no)}</Link>
        </li>)}</ul>
      </div>}
    </section>
  );
}

function FinancePanel({ statements, cashHandovers }: {
  statements: Awaited<ReturnType<typeof settlementsFor>>;
  cashHandovers: Awaited<ReturnType<typeof staffCashHandovers>>;
}) {
  return (
    <section className="rounded-lg border border-border bg-surface p-4">
      <h2 className="sechead__title">پورسانت و پرداخت به همکار</h2>
      {statements.length ? statements.map(({ label, data, payments, opening, closing }) => <div key={label} className="border-b border-border py-2">
        <h3 className="font-medium">{label}</h3>
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <div><dt>ماندهٔ ابتدای دوره</dt><dd>{faToman(opening)}</dd></div>
          <div><dt>کارکرد دوره</dt><dd>{faToman(data.accrued_toman)}</dd></div>
          <div><dt>کسورات دوره</dt><dd>{faToman(data.deduction_toman)}</dd></div>
          <div><dt>پرداخت‌های دوره</dt><dd>{faToman(data.paid_toman)}</dd></div>
          <div><dt>ماندهٔ پایان دوره</dt><dd>{faToman(closing)}</dd></div>
          <div><dt>ماندهٔ فعلی دفتر پورسانت</dt><dd>{faToman(data.owed_toman)}</dd></div>
        </dl>
        {payments.length > 0 && <details className="mt-2">
          <summary className="min-h-11 cursor-pointer py-2 text-sm">ریز پرداخت‌های دوره</summary>
          <ul className="space-y-2 text-sm">{payments.map((payment) => <li key={payment.id}>
            {faJalaliDate(payment.paid_on)} · {faToman(payment.amount_toman)}
            {payment.journal_id && <Link className="ms-2 inline-flex min-h-11 items-center text-accent"
              href={`/accounting/journal?journal=${payment.journal_id}#journal-${payment.journal_id}`}>سند حسابداری</Link>}
            {payment.notes && <p className="text-xs text-text-muted">{payment.notes}</p>}
          </li>)}</ul>
        </details>}
      </div>) : <p className="py-2 text-sm text-text-muted">برای نقش‌های این حساب صورت‌حساب پورسانت تعریف نشده است.</p>}
      <div className="border-b border-border py-2">
        <h3 className="font-medium">وجه نقد تحویل‌شده به شرکت</h3>
        <p>{faToman(cashHandovers.reduce((sum, row) => sum + Number(row.counted_toman), 0))}</p>
        {cashHandovers.length > 0 && <details>
          <summary className="min-h-11 cursor-pointer py-2 text-sm">ریز تحویل وجه</summary>
          <ul className="text-sm">{cashHandovers.map((handover) => <li key={Number(handover.id)}>
            {faJalaliDate(String(handover.through_at))} · {faToman(Number(handover.counted_toman))}
            {handover.reason ? ` · ${String(handover.reason)}` : ""}
          </li>)}</ul>
        </details>}
      </div>
      <Link className="flex min-h-11 items-center text-accent" href="/finance/commission">باز کردن دفتر پورسانت</Link>
    </section>
  );
}


function isAccessChange(json: string, columns: string[]) {
  try { return Object.keys(JSON.parse(json)).some((key) => columns.includes(key)); }
  catch { return false; }
}

const TIMELINE_NAMES = {
  order: "سفارش", delivery: "تحویل", visit: "بازدید", "follow-up": "پیگیری",
  receipt: "دریافت", commission: "پرداخت پورسانت", access: "تغییر دسترسی",
} as const;

function workEvent(event: Awaited<ReturnType<typeof staffActivityTimeline>>[number]) {
  const href = event.kind === "order" ? `/sales/orders/${event.id}`
    : event.kind === "delivery" && event.order_id ? `/sales/orders/${event.order_id}`
    : event.kind === "follow-up" && event.order_id ? `/crm/${event.order_id}`
    : event.kind === "receipt" && event.reference ? `/api/payments/${event.id}/receipt`
    : event.kind === "receipt" && event.order_id ? `/crm/${event.order_id}` : null;
  const description = event.kind === "order" ? `سفارش ${event.reference ?? faNum(event.id)}`
    : event.kind === "delivery" ? (event.reference === "delivered" ? "تحویل موفق" : "تحویل ناموفق")
    : event.kind === "receipt" ? `دریافت ${faToman(Number(event.amount))}`
    : event.kind === "follow-up" ? "پیگیری انجام‌شده" : event.reference ? `بازدید · ${event.reference}` : "بازدید میدانی";
  return { key: `${event.kind}:${event.id}`, at: event.at, description, href };
}

function TimelinePanel({ timeline, activityKind, profileQuery, statements, changes, period, metric }: {
  timeline: Awaited<ReturnType<typeof staffActivityTimeline>>;
  activityKind?: keyof typeof TIMELINE_NAMES;
  profileQuery: URLSearchParams;
  statements: Awaited<ReturnType<typeof settlementsFor>>;
  changes: Awaited<ReturnType<typeof auditHistory>>;
  period: ReturnType<typeof monthPeriod>;
  metric?: keyof typeof METRICS;
}) {
  const events = timeline.map(workEvent);
  if (!activityKind || activityKind === "commission") {
    for (const { label, payments } of statements) {
      events.push(...payments.map((payment) => ({
        key: `commission:${label}:${payment.id}`, at: payment.paid_on,
        description: `پرداخت ${label} · ${faToman(payment.amount_toman)}`,
        href: payment.journal_id ? `/accounting/journal?journal=${payment.journal_id}#journal-${payment.journal_id}` : null,
      })));
    }
  }
  if (!activityKind || activityKind === "access") {
    events.push(...changes.filter(({ created_at }) => {
      const day = tehranTodayIso(new Date(created_at));
      return day >= period.from && day < period.until;
    }).map((entry) => ({
      key: `access:${entry.id}`, at: entry.created_at, description: `تغییر دسترسی · ${entry.actor_name ?? "سامانه"}`,
      href: `#account-change-${entry.id}`,
    })));
  }
  events.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return (
    <section id="timeline" className="rounded-lg border border-border bg-surface p-4">
      <h2 className="sechead__title">{metric ? `ریز ${METRICS[metric]}` : "خط زمانی فعالیت‌ها"}</h2>
      <nav aria-label="نوع فعالیت" className="my-2 flex flex-wrap gap-2">
        {[null, ...STAFF_ACTIVITY_KINDS, "commission", "access"].map((kind) => {
          const query = new URLSearchParams(profileQuery);
          if (kind) query.set("activity", kind);
          return <Link key={kind ?? "all"} href={`?${query}#timeline`}
            aria-current={!metric && (activityKind ?? null) === kind ? "true" : undefined}
            className="flex min-h-11 items-center rounded border border-border px-2 text-sm aria-current:bg-accent aria-current:text-accent-foreground">
            {kind ? TIMELINE_NAMES[kind as keyof typeof TIMELINE_NAMES] : "همهٔ فعالیت‌ها"}
          </Link>;
        })}
      </nav>
      {events.length > 100 && <p className="my-2 text-xs text-text-muted">۱۰۰ رویداد اخیر این بازه</p>}
      {events.length ? <ul className="divide-y divide-border">
        {events.slice(0, 100).map(({ key, at, href, description }) => (
          <li key={key} className="flex min-h-11 items-center justify-between gap-2 py-2 text-sm">
            {href ? <Link href={href} className="text-accent">{description}</Link> : <span>{description}</span>}
            <span className="text-xs text-text-muted">{faJalaliDate(at)}</span>
          </li>
        ))}
      </ul> : <p className="text-sm text-text-muted">فعالیتی در این بازه ثبت نشده است.</p>}
    </section>
  );
}
