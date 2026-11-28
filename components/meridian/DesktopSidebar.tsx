"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { currentTab } from "@/lib/appNav";
import type { BottomTabs } from "@/lib/mobileNav";

export default function DesktopSidebar({ sections }: { sections: BottomTabs["more"] }) {
  const pathname = usePathname();
  const active = currentTab(pathname, sections.flatMap(({ tabs }) => tabs));

  return (
    <details className="preline-sidebar" open>
      <summary>بخش‌های برنامه</summary>
      <nav aria-label="ناوبری اصلی">
        {sections.map(({ id, label, tabs }) => (
          <details key={id + pathname} open={tabs.some((tab) => tab.href === active?.href)}>
            <summary>{label}</summary>
            <ul>
              {tabs.map((tab) => (
                <li key={tab.href}>
                  <Link href={tab.href} aria-current={active?.href === tab.href ? "page" : undefined} data-tour={`nav:${tab.href}`}>
                    {tab.label}
                  </Link>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </nav>
    </details>
  );
}
