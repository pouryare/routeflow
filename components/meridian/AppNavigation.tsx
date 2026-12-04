"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button, Drawer } from "@heroui/react";
import { APP_GROUPS, currentTab, type AppGroupId, type AppTab } from "@/lib/appNav";
import type { AccountLink } from "@/lib/accountLinks";
import { playSound } from "@/lib/sound";
import Chrome from "./Chrome";
import { Icon, type IconName } from "./Icon";

const DOCKED = "(min-width: 1024px)";
const docked = () => window.matchMedia(DOCKED).matches;
function subscribe(notify: () => void) {
  const media = window.matchMedia(DOCKED);
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
}

const groupIcons: Record<AppGroupId | "account", IconName> = {
  day: "calendar", customers: "users", sales: "receipt", ops: "package", finance: "wallet",
  accounts: "banknote", reports: "chart", people: "handshake", org: "settings", learning: "help", account: "user",
};
type Section = {
  id: AppGroupId | "account";
  label: string;
  tabs: Pick<AppTab, "href" | "label" | "ready">[];
};

export default function AppNavigation({ tabs, account, banners, children }: {
  tabs: AppTab[];
  account: AccountLink[];
  banners: ReactNode;
  children?: ReactNode;
}) {
  const pathname = usePathname();
  const desktop = useSyncExternalStore(subscribe, docked, () => false);
  const rail = useRef<HTMLElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const [expanded, setExpanded] = useState(true);
  const [mobilePath, setMobilePath] = useState<string | null>(null);
  const [selection, setSelection] = useState<{ path: string; group: Section["id"] | null }>();
  const sections: Section[] = APP_GROUPS.flatMap((group) => {
    const links = tabs.filter((tab) => tab.ready && tab.group === group.id);
    return links.length ? [{ ...group, tabs: links }] : [];
  });
  const accountTabs = account.filter((link) => !tabs.some((tab) => tab.ready && tab.href === link.href))
    .map((link) => ({ ...link, ready: true }));
  if (accountTabs.length) sections.push({ id: "account", label: "حساب من", tabs: accountTabs });
  const active = currentTab(pathname, sections.flatMap((group) => group.tabs));
  const activeGroup = sections.find(({ tabs: links }) => links.some((link) => link.href === active?.href));
  const openGroup = selection?.path === pathname ? selection.group : activeGroup?.id ?? sections[0]?.id;
  const mobileOpen = !desktop && mobilePath === pathname;

  useEffect(() => {
    const frame = requestAnimationFrame(() => setExpanded(localStorage.getItem("routeflow.sidebar") !== "collapsed"));
    return () => cancelAnimationFrame(frame);
  }, []);

  function setDocked(open: boolean) {
    setExpanded(open);
    localStorage.setItem("routeflow.sidebar", open ? "expanded" : "collapsed");
  }

  function reveal(group: Section["id"] | undefined, trigger: HTMLButtonElement) {
    if (group) setSelection({ path: pathname, group });
    if (desktop) {
      setDocked(true);
      requestAnimationFrame(() => rail.current?.querySelector<HTMLButtonElement>(`[data-group="${group}"]`)?.focus());
    } else {
      opener.current = trigger;
      setMobilePath(pathname);
    }
  }

  function closeMobile(restoreFocus = true) {
    setMobilePath(null);
    if (restoreFocus) requestAnimationFrame(() => opener.current?.focus());
  }

  function groups(panel: "rail" | "drawer") {
    const labeled = panel === "drawer" || (desktop && expanded);
    return (
      <nav aria-label="ناوبری اصلی">
        {sections.map(({ id, label, tabs: links }) => {
          const selected = id === openGroup;
          const visible = labeled && selected;
          const controls = `navigation-${panel}-${id}`;
          return (
            <div key={id} className="app-navigation__group">
              <button type="button" data-group={id} data-tour={panel === "rail" ? `nav:group:${id}` : undefined} data-active={id === activeGroup?.id || undefined}
                className="app-navigation__group-button" aria-label={label} aria-expanded={visible}
                aria-haspopup={panel === "rail" && !desktop ? "dialog" : undefined}
                aria-controls={panel === "rail" && !desktop ? "app-navigation-drawer" : labeled ? controls : undefined}
                onClick={(event) => {
                  if (!labeled) reveal(id, event.currentTarget);
                  else setSelection({ path: pathname, group: selected ? null : id });
                }}>
                <Icon name={groupIcons[id]} />
                <span className="app-navigation__label">{label}</span>
                <span className="app-navigation__chevron"><Icon name={visible ? "chevron-down" : "chevron-left"} size="sm" /></span>
              </button>
              {labeled && (
                <ul id={controls} hidden={!visible}>
                  {links.map((link) => (
                    <li key={link.href}>
                      <Link href={link.href} prefetch={false} data-fly-target={link.href} data-tour={visible ? `nav:${link.href}` : undefined}
                        aria-current={active?.href === link.href ? "page" : undefined}
                        onNavigate={() => { if (panel === "drawer") closeMobile(link.href === pathname); playSound("nav.tab"); }}>
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </nav>
    );
  }

  return (
    <>
      <Chrome>
        {banners}
        <div className="top preline-header">
          <div className="app-context">
            {activeGroup && (
              <button type="button" className="app-context__group" data-same={activeGroup.label === active?.label || undefined} aria-label={activeGroup.label === active?.label ? activeGroup.label : `${active?.label}، بخش ${activeGroup.label}`}
                aria-haspopup={desktop ? undefined : "dialog"}
                onClick={(event) => reveal(activeGroup.id, event.currentTarget)}>
                <Icon name={groupIcons[activeGroup.id]} size="sm" />
                <span>{activeGroup.label}</span>
                <span className="app-context__compact-page">{active?.label}</span>
              </button>
            )}
            {activeGroup && <Icon name="chevron-left" size="sm" />}
            <span className="app-context__page" aria-live="polite">{active?.label ?? "برنامه"}</span>
          </div>
          <div className="topright">{children}</div>
        </div>
      </Chrome>
      <aside ref={rail} className="app-navigation" data-expanded={expanded}>
        <button type="button" className="app-navigation__toggle" data-tour="nav:more"
          aria-haspopup={desktop ? undefined : "dialog"}
          aria-label={desktop && expanded ? "جمع کردن نوار کناری" : "باز کردن نوار کناری"}
          aria-expanded={desktop ? expanded : mobileOpen}
          onClick={(event) => desktop ? setDocked(!expanded) : reveal(activeGroup?.id, event.currentTarget)}>
          <Icon name="menu" /><span className="app-navigation__label">بخش‌های برنامه</span>
        </button>
        {groups("rail")}
      </aside>
      {!desktop && (
        <Drawer.Backdrop isOpen={mobileOpen} onOpenChange={(open) => { if (!open) closeMobile(); }}>
          <Drawer.Content placement="right" className="app-navigation-overlay">
            <Drawer.Dialog id="app-navigation-drawer" className="app-navigation-drawer">
              <Drawer.Header>
                <Drawer.Heading>بخش‌های برنامه</Drawer.Heading>
                <Button slot="close" variant="ghost" aria-label="بستن نوار کناری"><Icon name="x" /></Button>
              </Drawer.Header>
              <Drawer.Body>{groups("drawer")}</Drawer.Body>
            </Drawer.Dialog>
          </Drawer.Content>
        </Drawer.Backdrop>
      )}
    </>
  );
}
