import LaunchReconciliation from "@/components/admin/LaunchReconciliation";
import LaunchCenter from "@/components/admin/LaunchCenter";
import { cookies } from "next/headers";
import Link from "next/link";
import CreditDeckEntry from "@/components/flows/CreditDeckEntry";
import ClaimsInboxEntry from "@/components/expenses/ClaimsInboxEntry";
import { claimsToDecide } from "@/lib/repo/expenseClaims";
import { loanRemindersCount, pendingAdvanceRequests } from "@/lib/repo/staffLoans";
import DiscountDeckEntry from "@/components/flows/DiscountDeckEntry";
import { pendingForDecider } from "@/lib/repo/discounts";
import DuplicatesDeckEntry from "@/components/flows/DuplicatesDeckEntry";
import { duplicatePairs } from "@/lib/repo/crm/duplicates";
import { pendingForDeck, approvalScopeFor } from "@/lib/repo/creditApprovals";
import ActionCards from "@/components/mobile/ActionCard";
import { suggestionsFor } from "@/lib/repo/suggestions";
import { redirect } from "next/navigation";
import { COOKIE_NAME } from "@/lib/auth";
import { getSessionFromCookies } from "@/lib/session";

import { todayFor } from "@/lib/repo/briefing";
import Briefing from "@/components/today/Briefing";
import BriefingHero from "@/components/today/BriefingHero";
import { cardFor } from "@/lib/repo/briefingCards";
import RolePicker from "@/components/today/RolePicker";
import SweepButton from "@/components/SweepButton";
import PageHeader from "@/components/meridian/PageHeader";
import { isVanRole, isDeputy, isOwner, isPhoneSales, roleLabel, MANAGE_ROLES } from "@/lib/roles";
import { earningsSoFar } from "@/lib/repo/earningsSoFar";
import EarningsCard from "@/components/today/EarningsCard";
import { weekVsLast } from "@/lib/repo/weekCompare";
import WeekCompareCard from "@/components/today/WeekCompareCard";
import { tehranTodayIso } from "@/lib/jalali";
import { unseenFor } from "@/lib/whatsNew";
import { getPrefs } from "@/lib/repo/prefs";
import WhatsNewCard from "@/components/today/WhatsNewCard";
import FirstStepsCard from "@/components/tutorials/FirstStepsCard";
import MoneyTiles from "@/components/today/MoneyTiles";
import { moneyTilesFor } from "@/lib/repo/moneyTiles";
import { pageMetadata } from "@/lib/pageMeta";
import SetupChecklistCard from "@/components/today/SetupChecklistCard";
import { setupFor } from "@/lib/repo/setupChecklist";
import WrapUpCard from "@/components/today/WrapUpCard";
import { wrapUpFor, wrapUpEmpty } from "@/lib/repo/wrapUp";
import { quickActionsFor, type QuickActionId } from "@/lib/mobileNav";
import { Icon } from "@/components/meridian/Icon";
import ActivityTimeline from "@/components/ActivityTimeline";
import { listNotificationGroups } from "@/lib/repo/notifications";

const shortcutDetails: Partial<Record<QuickActionId, string>> = {
  order: "برای مشتری ثبت کنید",
  payment: "دریافت مشتری را ثبت کنید",
  complaint: "مشکل مشتری را پیگیری کنید",
};

export const metadata = pageMetadata("/work/today");


export const dynamic = "force-dynamic";

/** The daily briefing as a first-class /reports/sales-summary tab — same workshop chrome and travelling
 *  pill as every other screen. The bare /today route still exists for the driver (who
 *  never enters the sales shell); everyone else is redirected here. */
export default async function SalesTodayPage() {
  const jar = await cookies();
  const session = await getSessionFromCookies(jar.get(COOKIE_NAME)?.value);
  if (!session) redirect("/login");
  if (isVanRole(session.role)) redirect("/work/route");

  // FB19: the owner of a company still being set up sees what is left.
  const setup = isOwner(session.role) ? await setupFor(session.organizationId) : null;
  const data = await todayFor(session);
  const earnings = await earningsSoFar(session);
  const week = await weekVsLast(session, tehranTodayIso());
  // F74: a salesperson sees the close-the-day card; a manager only when something of theirs is loose.
  const wrapUp = ["phone_sales", "owner", "group_manager", "platform_owner"].includes(session.role) ? await wrapUpFor(session.organizationId, session.user.id) : null;
  // Not while acting as someone else: dismissing it would mark THEIR notes as read.
  const whatsNew = session.actorId === undefined ? unseenFor(session.role, (await getPrefs(session.user.id)).whats_new_seen) : null;
  const notices = await listNotificationGroups(session.organizationId, session.user.id, { limit: 4 });

  return (
    <>
    <PageHeader route="/work/today" />
    <div style={{ marginTop: 14 }} data-preline-demo>
      <div
        className="bhead"
        style={{
          padding: 0,
          marginBottom: 14,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
        }}
      >
        <div>
          {/* The hero above already says who this is and what needs them; this row keeps the
              page title and the controls that belong beside it. */}
          <h2>امروز</h2>
        </div>
        {/* The same picker the bare /today page shows, so someone holding several roles can
            leave the sales world as readily as they entered it. Without it here, a dual-hat
            person who lands in the sales shell has no way back to their van card. */}
        <RolePicker roles={session.roles} active={session.role} />
        {MANAGE_ROLES.includes(session.role) && (
          <SweepButton endpoint="/api/rules/run" idleLabel="به‌روزرسانی کارها" />
        )}
      </div>

      {session.actorId === undefined && <>
        <LaunchCenter />
        <LaunchReconciliation />
      </>}

      <BriefingHero
        data={data}
        card={cardFor(data.panels)}
        roleLabel={roleLabel(session.role)}
        dateIso={new Date().toISOString()}
      />

      {/* A7: owner only, the same people the accounting pages these tiles open let in. */}
      {isOwner(session.role) && <MoneyTiles t={await moneyTilesFor(session.organizationId)} />}

      {isDeputy(session.role) && <DiscountDeckEntry
        approvals={await pendingForDecider(session.organizationId, { id: session.user.id, role: session.role, group_id: session.groupId, group_ids: session.managedGroupIds })}
      />}
      {MANAGE_ROLES.includes(session.role) && (
        <div className="mb-3 flex flex-wrap gap-2">
          <CreditDeckEntry approvals={await pendingForDeck(session.organizationId, await approvalScopeFor(session))} />
          <DiscountDeckEntry
            approvals={await pendingForDecider(session.organizationId, { id: session.user.id, role: session.role, group_id: session.groupId, group_ids: session.managedGroupIds })}
          />
          <ClaimsInboxEntry
            count={
              (await claimsToDecide({ role: session.role, organizationId: session.organizationId, userId: session.user.id, groupId: session.groupId, groupIds: session.managedGroupIds })).length +
              // Owner only: advance requests waiting for them, and people who owe money and have paid nothing back for too long.
              (isOwner(session.role) ? (await pendingAdvanceRequests(session.organizationId)).length + (await loanRemindersCount(session.organizationId)) : 0)
            }
          />
          <DuplicatesDeckEntry pairs={(await duplicatePairs(session)).map((p) => ({ ...p, keep: { ...p.keep }, drop: { ...p.drop } }))} />
        </div>
      )}

      {wrapUp && (isPhoneSales(session.role) || !wrapUpEmpty(wrapUp)) && <WrapUpCard w={wrapUp} />}

      {whatsNew && <WhatsNewCard key={whatsNew.version} entry={whatsNew} />}
      {setup && setup.percent < 100 && <SetupChecklistCard steps={setup.steps} percent={setup.percent} minutesLeft={setup.minutesLeft} />}
      <FirstStepsCard />

      <TodayShortcuts role={session.role} />
      <ActionCards cards={await suggestionsFor(session)} />
      {notices.length > 0 && <section className="card mb-3 p-3">
        <h2 className="sechead__title">رویدادهای اخیر شما</h2>
        <ActivityTimeline label="رویدادهای اخیر شما" compact entries={notices.map((item) => ({
          id: item.group_key, at: item.latest_at, icon: "bell",
          title: item.href && item.href !== "/work/today" ? <Link href={item.href}>{item.title_fa}</Link> : item.title_fa,
          detail: item.body_fa,
        }))} />
      </section>}

      {earnings && <EarningsCard e={earnings} />}
      {week && <WeekCompareCard {...week} />}

      <Briefing data={data} variant="meridian" />
    </div>    </>
  );
}

function TodayShortcuts({ role }: Parameters<typeof quickActionsFor>[0]) {
  const shortcuts = quickActionsFor({ role }).flatMap((action) =>
    action.href ? [{ ...action, href: action.href }] : []);
  if (shortcuts.length === 0) return null;
  return (
    <section className="today-shortcuts" aria-labelledby="today-shortcuts-title">
      <h2 id="today-shortcuts-title" className="sechead__title">دسترسی سریع</h2>
      <div className="today-shortcuts__grid">
        {shortcuts.map((action) => (
          <Link key={action.id} href={action.href} className="card today-shortcuts__item">
            <Icon name={action.icon} size="md" />
            <span><strong>{action.label}</strong>
              {shortcutDetails[action.id] && <small>{shortcutDetails[action.id]}</small>}
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}
