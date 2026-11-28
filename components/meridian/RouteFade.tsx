"use client";

import { useEffect, useLayoutEffect, useRef, ViewTransition, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { circleClips, motionAllowed, pressPoint } from "@/lib/pressReveal";

export default function RouteFade({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const pending = useRef<{ path: string; point: ReturnType<typeof pressPoint> } | null>(null);
  const historyPath = useRef<string | null>(null);
  const stopReveal = useRef<(() => void) | null>(null);
  const lastRevealed = useRef<HTMLDivElement | null>(null);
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

  // Back/Forward can commit synchronously without a React view transition.
  useLayoutEffect(() => {
    const page = content.current;
    if (historyPath.current !== pathname || !page || !motionAllowed() ||
        typeof document.startViewTransition !== "function") return;
    const fade = page.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: "ease-out" });
    return () => fade.cancel();
  }, [pathname]);

  function reveal() {
    const page = content.current;
    if (!page || page === lastRevealed.current || !motionAllowed() ||
        historyPath.current === location.pathname) return;
    stopReveal.current?.();
    lastRevealed.current = page;
    const press = pending.current;
    const point = press?.path === location.pathname ? press.point : null;
    pending.current = null;
    const root = document.documentElement;
    // Snapshots paint in the top layer, above sticky chrome. Restrict that layer
    // to the visible content strip, including when the departing page was scrolled.
    function measure(page: HTMLElement) {
      const top = Math.max(0, document.querySelector(".chrome")?.getBoundingClientRect().bottom ?? 0);
      const bar = document.querySelector(".bottomnav")?.getBoundingClientRect();
      const bottom = bar?.height ? Math.max(0, innerHeight - bar.top) : 0;
      root.style.setProperty("--route-reveal-inset", `inset(${top}px 0 ${bottom}px)`);
      if (point) {
        const bounds = page.getBoundingClientRect();
        const visible = { left: 0, top, width: innerWidth, height: Math.max(0, innerHeight - top - bottom) };
        const { closed, open } = circleClips(point, bounds, visible);
        root.style.setProperty("--route-reveal-closed", closed);
        root.style.setProperty("--route-reveal-open", open);
      }
    }

    let observer: MutationObserver | undefined;
    let waitLimit: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      if (stopReveal.current !== cleanup) return;
      stopReveal.current = null;
      clearTimeout(waitLimit);
      observer?.disconnect();
      page.inert = false;
      delete root.dataset.routeReveal;
      delete root.dataset.routeRevealWaiting;
      root.style.removeProperty("--route-reveal-inset");
      root.style.removeProperty("--route-reveal-closed");
      root.style.removeProperty("--route-reveal-open");
    };

    // React runs onShare before the browser captures the incoming page. Set the
    // CSS for the first frame here, including a paused frame during streaming.
    measure(page);
    root.dataset.routeReveal = point ? "circle" : "fade";
    if (page.querySelector("[data-route-loading]")) {
      root.dataset.routeRevealWaiting = "";
      page.inert = true;
      // If streaming stalls, surface Next’s loading state and release the snapshot.
      waitLimit = setTimeout(cleanup, 1500);
      observer = new MutationObserver(() => {
        if (page.querySelector("[data-route-loading]")) return;
        observer?.disconnect();
        clearTimeout(waitLimit);
        page.inert = false;
        measure(page);
        delete root.dataset.routeRevealWaiting;
      });
      observer.observe(page, { childList: true, subtree: true });
    }
    stopReveal.current = cleanup;
    return cleanup;
  }

  return (
    <ViewTransition key={pathname} name="route-content" default="none" share="route-change" onShare={reveal}>
      <div ref={content} className="route-fade">{children}</div>
    </ViewTransition>
  );
}
