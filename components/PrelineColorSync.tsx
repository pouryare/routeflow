"use client";

import { useEffect } from "react";
import { PREFS_CHANGED_EVENT, prefsOnce } from "@/lib/prefsOnce";
import { DEFAULT_PRELINE_COLOR, isPrelineColor } from "@/lib/prelineColors";

/** Do not use a browser-wide cached personal color: a shared device may switch accounts. */
export default function PrelineColorSync() {
  useEffect(() => {
    let active = true;
    let generation = 0;
    const refresh = () => {
      const current = ++generation;
      void prefsOnce().then(({ status, data }) => {
      if (!active || current !== generation || status < 200 || status >= 300 || !data?.ok) return;
      const prefs = data.prefs as { preline_color?: unknown } | undefined;
      const color = isPrelineColor(prefs?.preline_color) ? prefs.preline_color :
        isPrelineColor(data.prelineColor) ? data.prelineColor : DEFAULT_PRELINE_COLOR;
      document.documentElement.dataset.prelineColor = color;
      }).catch(() => undefined);
    };
    refresh();
    window.addEventListener(PREFS_CHANGED_EVENT, refresh);
    return () => { active = false; window.removeEventListener(PREFS_CHANGED_EVENT, refresh); };
  }, []);
  return null;
}
