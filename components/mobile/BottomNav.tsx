"use client";

import { AnswerLink } from "@/components/tapflow/Answer";
import ReportProblem from "@/components/ReportProblem";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLayoutEffect, useRef, useState } from "react";
import { Icon } from "@/components/meridian/Icon";
import BottomSheet from "@/components/mobile/BottomSheet";
import { TAB_ICON, type BottomTabs } from "@/lib/mobileNav";
import { currentTab } from "@/lib/appNav";
import { boxOf, slidePill, type Box } from "@/lib/pillSlide";
import { playSound } from "@/lib/sound";

/** The same navigation drawer serves the phone bottom bar and compact header. */
export default function BottomNav({ primary, more, account, compact = false, sections = more }: BottomTabs & {
  compact?: boolean;
  sections?: BottomTabs["more"];
}) {
  const pathname = usePathname();
  const [menu, setMenu] = useState({ path: pathname, open: false });
  if (menu.path !== pathname) setMenu({ path: pathname, open: false });
  // Keep links mounted until they navigate. Pressing a link for this page closes the sheet directly.
  const moreOpen = menu.path === pathname && menu.open;
  const setMoreOpen = (open: boolean) => setMenu({ path: pathname, open });

  const current = currentTab(pathname, primary)?.href;
  /* If the page is one of the «more» destinations, «بیشتر» is the lit item. */
  const inMore =
    !current &&
    (currentTab(pathname, more.flatMap((g) => g.tabs)) !== undefined ||
      account.some((l) => pathname === l.href || pathname.startsWith(`${l.href}/`)));

  const selectedSection = currentTab(pathname, sections.flatMap((group) => group.tabs))?.href;

  const nav = useRef<HTMLElement | null>(null);
  const lastPill = useRef<Box | null>(null);
  const lit = current ?? (inMore ? "more" : "");
  useLayoutEffect(() => {
    const icon = nav.current?.querySelector('[aria-current="page"] .bottomnav__icon, [data-active] .bottomnav__icon');
    if (!icon) return;
    const box = boxOf(icon);
    slidePill(icon, lastPill.current, box, "::before");
    lastPill.current = box;
  }, [lit]);

  return (
    <>
      {compact ? (
        <button type="button" className="preline-header__menu" aria-haspopup="dialog" aria-expanded={moreOpen} onClick={() => setMoreOpen(true)}>
          <Icon name="menu" size="md" />
          بیشتر
        </button>
      ) : (
        <nav ref={nav} className="bottomnav" aria-label="ناوبری اصلی">
          {primary.map((t) => (
            <Link key={t.href} href={t.href} data-fly-target={t.href} data-tour={`nav:${t.href}`} className="bottomnav__item" aria-current={t.href === current ? "page" : undefined} onClick={() => playSound("nav.tab")}>
              <span className="bottomnav__icon"><Icon name={TAB_ICON[t.href] ?? "dot"} size="md" /></span>
              <span>{t.label}</span>
            </Link>
          ))}
          {(more.length > 0 || account.length > 0) && (
            <button type="button" data-tour="nav:more" className="bottomnav__item" aria-haspopup="dialog" aria-expanded={moreOpen} data-active={inMore || undefined} onClick={() => setMoreOpen(true)}>
              <span className="bottomnav__icon"><Icon name="menu" size="md" /></span>
              <span>بیشتر</span>
            </button>
          )}
        </nav>
      )}
      <BottomSheet expandable open={moreOpen} title="همهٔ بخش‌ها" onClose={() => setMoreOpen(false)} closeLabel="بستن فهرست بخش‌ها">
        <nav aria-label="همهٔ بخش‌های برنامه">
          {sections.map((g) => (
            <section key={g.id} className="mobilemore__group">
              <h3 className="tf-group sechead__title">{g.label}</h3>
              <div className="tf-grid one">
                {g.tabs.map((t) => (
                  <AnswerLink key={t.href} href={t.href} icon="arrow-left" current={t.href === selectedSection} onPress={t.href === pathname ? () => setMoreOpen(false) : undefined}>{t.label}</AnswerLink>
                ))}
              </div>
            </section>
          ))}
          {account.length > 0 && (
            <section className="mobilemore__group">
              <h3 className="tf-group sechead__title">حساب من</h3>
              <div className="tf-grid one">
                {account.map((l) => (
                  <AnswerLink key={l.href} href={l.href} icon={l.icon} current={l.href === pathname && !selectedSection} onPress={l.href === pathname ? () => setMoreOpen(false) : undefined}>{l.label}</AnswerLink>
                ))}
                <ReportProblem className="tf-opt" onOpen={() => setMoreOpen(false)} />
              </div>
            </section>
          )}
        </nav>
      </BottomSheet>
    </>
  );
}
