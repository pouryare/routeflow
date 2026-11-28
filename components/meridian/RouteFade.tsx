"use client";

import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { routeCircleClips, motionAllowed, pressPoint } from "@/lib/pressReveal";

export default function RouteFade({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const pending = useRef<{ path: string; point: ReturnType<typeof pressPoint> } | null>(null);
  const historyPath = useRef<string | null>(null);
  const stopReveal = useRef<(() => void) | null>(null);
  const previousPath = useRef(pathname);
  const content = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function historyNavigation() {
      stopReveal.current?.();
      pending.current = null;
      historyPath.current = location.pathname;
    }
    function capture(event: MouseEvent) {
      pending.current = null;
      historyPath.current = null;
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || link.origin !== location.origin || link.hasAttribute("download") ||
          (link.target && link.target !== "_self") || link.pathname === location.pathname) return;
      stopReveal.current?.();
      pending.current = { path: link.pathname, point: pressPoint(event) };
    }
    document.addEventListener("click", capture, true);
    window.addEventListener("popstate", historyNavigation, true);
    return () => {
      stopReveal.current?.();
      document.removeEventListener("click", capture, true);
      window.removeEventListener("popstate", historyNavigation, true);
    };
  }, []);

  useLayoutEffect(() => {
    if (previousPath.current === pathname) return;
    previousPath.current = pathname;
    const page = content.current;
    const press = pending.current;
    pending.current = null;
    if (!page || !motionAllowed()) return;
    const point = press?.path === pathname && historyPath.current !== pathname ? press.point : null;

    let animation: Animation | undefined;
    function reveal(page: HTMLElement) {
      if (!motionAllowed()) return;
      const top = Math.max(0, document.querySelector(".chrome")?.getBoundingClientRect().bottom ?? 0);
      const bar = document.querySelector(".bottomnav")?.getBoundingClientRect();
      const bottom = bar?.height ? Math.min(innerHeight, bar.top) : innerHeight;
      const visible = { left: 0, top, width: innerWidth, height: Math.max(0, bottom - top) };
      const circle = point && routeCircleClips(point, page.getBoundingClientRect(), visible);
      animation = page.animate(
        circle ? [{ clipPath: circle.closed }, { clipPath: circle.open }] : [{ opacity: 0 }, { opacity: 1 }],
        { duration: circle ? 320 : 150, easing: "ease-out", fill: "backwards" },
      );
    }

    // The destination can stream in after its loading boundary. Wait for the
    // content without keeping a native snapshot open across that React commit.
    const observer = new MutationObserver(() => {
      if (page.querySelector("[data-route-loading]")) return;
      observer.disconnect();
      reveal(page);
    });
    const cleanup = () => {
      observer.disconnect();
      animation?.cancel();
      if (stopReveal.current === cleanup) stopReveal.current = null;
    };
    stopReveal.current = cleanup;
    if (page.querySelector("[data-route-loading]")) observer.observe(page, { childList: true, subtree: true });
    else reveal(page);
    return cleanup;
  }, [pathname]);

  return <div key={pathname} ref={content} className="route-fade">{children}</div>;
}
