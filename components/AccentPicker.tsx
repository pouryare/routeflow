"use client";

import { useEffect, useState } from "react";
import { ACCENT_CHANGE_EVENT, applyAccent, readAccent, type AccentId } from "@/lib/accent";
import { DEFAULT_ACCENT } from "@/lib/accentThemes";

/** The map still uses its separate geometry palette for visibility on different basemaps. */
export function useAccent(): [AccentId, (accent: AccentId) => void] {
  const [accent, setAccent] = useState<AccentId>(DEFAULT_ACCENT);
  useEffect(() => {
    const read = () => setAccent(readAccent());
    read();
    window.addEventListener(ACCENT_CHANGE_EVENT, read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener(ACCENT_CHANGE_EVENT, read);
      window.removeEventListener("storage", read);
    };
  }, []);
  return [accent, applyAccent];
}
