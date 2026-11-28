"use client";

import { useEffect, useLayoutEffect, useRef, ViewTransition, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { motionAllowed, pressPoint, revealFrames } from "@/lib/pressReveal";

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
    lastRevealed.current = page;
    const press = pending.current;
    const point = press?.path === location.pathname ? press.point : null;
    pending.current = null;
    const root = document.documentElement;
    // Snapshots paint in the top layer, above sticky chrome. Restrict that layer
    // to the visible content strip, including when the departing page was scrolled.
    const top = Math.max(0, document.querySelector(".chrome")?.getBoundingClientRect().bottom ?? 0);
    const bar = document.querySelector(".bottomnav")?.getBoundingClientRect();
    const bottom = bar?.height ? Math.max(0, innerHeight - bar.top) : 0;
    const inset = `inset(${top}px 0 ${bottom}px)`;
    const boundary = root.animate([{ clipPath: inset }, { clipPath: inset }], {
      pseudoElement: "::view-transition", duration: 1, fill: "forwards",
    });
    const clip = root.animate(revealFrames(point, page.getBoundingClientRect()), {
      pseudoElement: "::view-transition-new(route-content)",
      duration: point ? 220 : 150, easing: "ease-out", fill: "backwards",
    });

    // A streamed loading boundary may commit ahead of its page. Keep the outgoing
    // snapshot visible, leaving chrome live for a second navigation.
    let observer: MutationObserver | undefined;
    let waitLimit: ReturnType<typeof setTimeout> | undefined;
    if (page.querySelector("[data-route-loading]")) {
      clip.pause();
      // If streaming stalls, surface Next’s loading state and release the snapshot.
      waitLimit = setTimeout(() => stopReveal.current?.(), 1500);
      page.inert = true;
      observer = new MutationObserver(() => {
        if (page.querySelector("[data-route-loading]")) return;
        observer?.disconnect();
        clearTimeout(waitLimit);
        page.inert = false;
        (clip.effect as KeyframeEffect).setKeyframes(revealFrames(point, page.getBoundingClientRect()));
        clip.play();
      });
      observer.observe(page, { childList: true, subtree: true });
    }
    function cleanup() {
      if (stopReveal.current === cleanup) stopReveal.current = null;
      clearTimeout(waitLimit);
      observer?.disconnect();
      page.inert = false;
      clip.cancel();
      boundary.cancel();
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
