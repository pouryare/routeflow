import "./helpers/sheetHost";
import { describe, it, expect, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ToastProvider } from "@/components/ToastProvider";
import AppNavigation from "@/components/meridian/AppNavigation";
import { appTabs } from "@/lib/appNav";
import { accountLinks } from "@/lib/accountLinks";
import QuickActions from "@/components/mobile/QuickActions";
import StickyAction from "@/components/mobile/StickyAction";
import { quickActionsFor } from "@/lib/mobileNav";

let path = "/sales/orders/12";
vi.mock("next/navigation", () => ({ usePathname: () => path, useRouter: () => ({ push: () => {}, refresh: () => {} }) }));

describe("the shared navigation rail", () => {
  const html = (role: Parameters<typeof appTabs>[0]["role"]) =>
    renderToStaticMarkup(createElement(AppNavigation, {
      tabs: appTabs({ role }), account: accountLinks({ role }), banners: null, children: null,
    }));

  it("shows allowed groups as labeled icon buttons", () => {
    const h = html("phone_sales");
    for (const label of ["کار روزانه", "مشتریان و سرنخ‌ها", "فروش", "حساب من"]) expect(h).toContain(label);
    expect(h).toContain('aria-label="ناوبری اصلی"');
    expect(h).not.toContain('data-group="org"');
  });

  it("identifies the group from the most specific matching route", () => {
    path = "/sales/orders/12";
    expect(html("phone_sales")).toMatch(/data-group="sales"[^>]*data-active="true"/);
    path = "/settings/security";
    expect(html("phone_sales")).toMatch(/data-group="account"[^>]*data-active="true"/);
  });
});

describe("quick actions", () => {
  const html = (role: Parameters<typeof quickActionsFor>[0]["role"]) =>
    renderToStaticMarkup(createElement(ToastProvider, null, createElement(QuickActions, { actions: quickActionsFor({ role }) })));

  it("offers «+ ثبت» and, in its sheet, only what the role can do", () => {
    const h = html("phone_sales");
    expect(h).toContain("qa-fab");
    for (const w of ["ثبت یادآوری", "ثبت یادداشت", "سفارش تازه", "ثبت دریافت", "ثبت شکایت"]) expect(h).toContain(w);
    const rep = html("rep_manager");
    expect(rep).toContain("ثبت یادآوری");
    expect(rep).not.toContain("ثبت دریافت");
    expect(rep).not.toContain("سفارش تازه");
  });
  it("renders nothing for a role with no actions", () => {
    expect(html("delivery_driver")).not.toContain("qa-fab");
  });
  it("sends the others to their page with the parameter that opens its flow", () => {
    const h = html("owner");
    expect(h).toContain("/finance/payments?new=1");
    expect(h).toContain("/crm/complaints?new=1");
    expect(h).toContain("/sales/orders/new?quick=1");
  });
});

describe("sticky action", () => {
  it("is the page's one dominant button, with its word", () => {
    const h = renderToStaticMarkup(createElement(StickyAction, { label: "ثبت سفارش", onClick: () => {} }));
    expect(h).toContain("sticky-action");
    expect(h).toContain("ثبت سفارش");
    expect(h).toContain("<svg");
  });
  it("says what it is doing instead of going dead", () => {
    const h = renderToStaticMarkup(createElement(StickyAction, { label: "ثبت سفارش", busy: "در حال ثبت…", onClick: () => {}, disabled: true }));
    expect(h).toContain("در حال ثبت…");
    expect(h).toContain("disabled");
  });
});
