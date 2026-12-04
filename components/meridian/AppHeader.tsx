import ImpersonationBanner from "@/components/meridian/ImpersonationBanner";
import RoleBanner from "@/components/meridian/RoleBanner";
import ActingCompanyBanner from "@/components/meridian/ActingCompanyBanner";
import AuthenticatorNudge from "@/components/meridian/AuthenticatorNudge";
import MaintenanceBanner from "@/components/meridian/MaintenanceBanner";
import { maintenanceFor } from "@/lib/repo/maintenance";
import { maintenancePhase } from "@/lib/maintenance";
import { secondFactorRequired } from "@/lib/repo/secondFactor";
import { needsStepUp } from "@/lib/stepUp";
import { organizationName } from "@/lib/repo/organizations";
import { cookies } from "next/headers";
import { COOKIE_NAME } from "@/lib/auth";
import { getSessionFromCookies } from "@/lib/session";
import { canSell, hasSyncClient, roleLabel } from "@/lib/roles";
import ProfileMenu from "@/components/meridian/ProfileMenu";
import { accountLinks } from "@/lib/accountLinks";
import NotificationBell from "@/components/NotificationBell";
import SearchSlot from "@/components/meridian/SearchSlot";
import WidgetBoundary from "@/components/WidgetBoundary";
import AppNavigation from "@/components/meridian/AppNavigation";
import HeaderSkeleton from "@/components/meridian/HeaderSkeleton";
import { appTabs } from "@/lib/appNav";
import { quickActionsFor } from "@/lib/mobileNav";
import QuickActions from "@/components/mobile/QuickActions";
import RecentsUser from "@/components/mobile/RecentsUser";
import { RECORD_SEARCH_ROLES } from "@/lib/searchModel";

/** The shell's header renders compact navigation, search, notifications and account access.
 *  The desktop navigation uses the same authorized destinations as the compact menu.
 *
 *  **This is the only async part of the shell, and it is deliberately isolated here.**
 *  It reads the session — which tabs a role may reach, whose name sits in the corner —
 *  and a layout that awaits runtime data blocks every navigation on itself, silently
 *  disabling loading.tsx (see tests/shellLayout.test.ts for the citation). Keeping the
 *  await in a component that AppShell wraps in its own <Suspense> is what makes route
 *  transitions instant: the shell paints immediately with HeaderSkeleton and this swaps
 *  in behind it.
 *
 *  No redirect() here. proxy.ts owns the gate for every path in the shell group — it
 *  refuses an unauthenticated request (clearing the dead cookie on the way out) and
 *  refuses a driver on any non-driver path. A redirect from inside a Suspense boundary
 *  would also fire after streaming has begun, when the status code can no longer be set.
 */
export default async function AppHeader() {
  const jar = await cookies();
  const session = await getSessionFromCookies(jar.get(COOKIE_NAME)?.value);

  /* Unreachable in practice — proxy.ts has already sent a session-less request to
     /login. Render the skeleton rather than throwing inside a Suspense boundary: the
     request is on its way out regardless, and a crash here would replace a redirect
     with an error page. */
  if (!session) return <HeaderSkeleton />;

  const tabs = appTabs(session);
  const searchScope = [session.organizationId, session.user.id, session.role, session.actorId ?? ""].join(":");
  const account = accountLinks(session);
  /* FB29: anyone asked for a code before sensitive actions, and not enrolled, is nudged. Not under
     Login-As: the code is the real person's, and the owner's own nudge is on their own pages. */
  const maintenance = await maintenanceFor(session.organizationId);
  const phase = maintenancePhase(maintenance, new Date().toISOString());
  const nudge = !session.actorId && needsStepUp(session.role, "user_change") && !await secondFactorRequired(session.user.id);

  return (
    <>
      <AppNavigation tabs={tabs} account={account} banners={<>
        {/* Login-As: an owner seeing the app as this user. Not dismissible, see the banner.
            asRole matters as much as asName: a dual-hat driver sees a different app in each
            hat, so naming only the person would not say whose permissions are in play. */}
        {session.actorId ? (
          <ImpersonationBanner
            asName={session.user.display_name}
            asRole={roleLabel(session.role)}
          />
        ) : null}
        {/* The founder acting in ONE company: reads and writes are that company's, so say so on every
            page, loudly, with the way back. Never shown for anyone else (actingOrg is only ever set
            for a platform_owner). */}
        {session.actingOrg ? <ActingCompanyBanner name={await organizationName(session.actingOrg) ?? String(session.actingOrg)} /> : null}
        {/* Which world they are in. Both can be true at once — a driver impersonated by the
            founder is in a state neither banner alone describes — so they stack rather than
            replace one another. Each renders nothing for a single-role person. */}
        <RoleBanner role={session.role} roles={session.roles} />
        {maintenance && phase !== "none" ? <MaintenanceBanner m={maintenance} phase={phase} syncFirst={canSell(session.role)} /> : null}
        {nudge ? <AuthenticatorNudge /> : null}
      </>}>
        {/* A shareholder has one page and no inbox: search finds nothing else and the bell's API refuses them. */}
        {session.role !== "shareholder" && (
          <>
            <WidgetBoundary label="جستجو" compact>
              <SearchSlot key={searchScope} scope={searchScope} tabs={tabs} canSearchRecords={RECORD_SEARCH_ROLES.includes(session.role)} />
            </WidgetBoundary>
            <WidgetBoundary label="اعلان‌ها" compact><NotificationBell placement="header" /></WidgetBoundary>
          </>
        )}
        <ProfileMenu
          userId={session.user.id}
          name={session.user.display_name}
          roleLabel={roleLabel(session.role)}
          links={account}
          showSync={hasSyncClient(session.role)}
        />
      </AppNavigation>
      <QuickActions actions={quickActionsFor(session)} />
      <RecentsUser id={session.user.id} />
    </>
  );
}
