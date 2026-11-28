/** Theme selection, persisted per browser.
 *
 *  Dark is the product's identity, not merely its default -- the map, the markers and the
 *  status glows are all tuned for a near-black ground, and it is what the app looks like
 *  in a vehicle at night. Light is a first-class equal with its own palette and its own
 *  elevation model (see MASTER.md), but it is opt-in.
 */
import { circleClips, motionAllowed, pressPoint } from "./pressReveal";
import { playSound } from "./sound";

export type Theme = "dark" | "light";

export const THEME_KEY = "coverage-theme";
/** The same stored preference, surfaced to /reports/sales-summary under its own attribute.
 *
 *  The map reads `data-theme`; the مریدین scope reads `data-skin`, because `.meridian`
 *  defaults to light and its dark block is selected by `:root[data-skin="dark"] .meridian`.
 *  Writing both from one place is what stops the two scopes drifting apart.
 *
 *  `data-theme` is written for dark too (it used to be removed). HeroUI treats a missing
 *  attribute as its LIGHT theme and selects dark only on `[data-theme="dark"]`, so an
 *  absent attribute painted HeroUI's light tokens on our dark skin. */
export const SKIN_KEY = THEME_KEY;
export const DEFAULT_THEME: Theme = "dark";
export const THEME_CHANGE_EVENT = "coverage-theme-change";

export function isTheme(v: unknown): v is Theme {
  return v === "dark" || v === "light";
}

/** Runs before first paint, from a blocking inline script in the root layout.
 *
 *  Two things have to be true and neither survives being done in React. The attribute has
 *  to be on <html> before the browser paints, or every load of a light-mode session starts
 *  with a black flash. And the OS preference has to be read *once* and then written down:
 *  a delivery app that flipped to light under the driver at sunrise, because the phone
 *  decided to, would be changing the interface of someone who is driving. So the OS is a
 *  first-run guess that immediately becomes a stored choice, and after that only the
 *  toggle moves it.
 *
 *  Everything is inside try/catch because localStorage throws outright in a private
 *  window on some browsers, and a theme preference is never worth a blank page.
 */
export const THEME_INIT_SCRIPT = `(function(){try{
var k=${JSON.stringify(THEME_KEY)},s;try{s=localStorage.getItem(k);}catch(e){}
if(s!=="dark"&&s!=="light"){s=matchMedia("(prefers-color-scheme: light)").matches?"light":"dark";}
document.documentElement.setAttribute("data-skin",s);
document.documentElement.setAttribute("data-theme",s);
try{localStorage.setItem(k,s);}catch(e){}
if(s==="light"){var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content","#F0F3F6");}
}catch(e){}})();`;

/** Writes the choice and tells every mounted consumer in this tab.
 *
 *  localStorage fires no storage event in the tab that wrote it, so without the custom
 *  event a toggle in the header would not reach a second copy of the control in settings.
 *  Same missing half that lib/navApps' consumers work around.
 */
/** Canvas colours, duplicated from globals.css for the one consumer that cannot read CSS:
 *  the browser's own chrome. Kept next to each other so a change to either is obvious. */
const THEME_COLOR: Record<Theme, string> = { dark: "#0F1214", light: "#F0F3F6" };

export function applyTheme(theme: Theme) {
  // Both attributes, positive on both sides -- see SKIN_KEY.
  document.documentElement.setAttribute("data-theme", theme);
  document.documentElement.setAttribute("data-skin", theme);

  // Keeps the phone's status bar and the PWA's title bar in step. Installed to the home
  // screen this is the difference between the app filling the notch area and a black band
  // across the top of a light-mode session.
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", THEME_COLOR[theme]);
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Private-window storage denial. The attribute is already set, so the choice holds
    // for this page; it just will not survive a reload.
  }
  window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
}

export function readTheme(): Theme {
  const visibleTheme = typeof document === "undefined" ? undefined : document.documentElement.dataset.theme;
  if (isTheme(visibleTheme)) return visibleTheme;
  try {
    const stored = localStorage.getItem(THEME_KEY);
    return isTheme(stored) ? stored : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

let activeTransition: ViewTransition | undefined;
let request = 0;

export function switchTheme(theme: Theme, event: Pick<MouseEvent, "clientX" | "clientY" | "detail">) {
  const point = pressPoint(event);
  const root = document.documentElement;
  const ticket = ++request;
  activeTransition?.skipTransition();
  playSound(theme === "light" ? "theme.light" : "theme.dark");
  if (!motionAllowed() || typeof document.startViewTransition !== "function") {
    delete root.dataset.themeReveal;
    applyTheme(theme);
    return;
  }

  if (point) {
    const { closed, open } = circleClips(point, { left: 0, top: 0, width: innerWidth, height: innerHeight });
    root.style.setProperty("--theme-reveal-closed", closed);
    root.style.setProperty("--theme-reveal-open", open);
  }
  root.dataset.themeReveal = !point ? "fade" : theme === "dark" ? "shrink" : "grow";
  const clearReveal = () => {
    delete root.dataset.themeReveal;
    root.style.removeProperty("--theme-reveal-closed");
    root.style.removeProperty("--theme-reveal-open");
  };
  let transition: ViewTransition;
  try {
    transition = document.startViewTransition(() => {
      if (ticket === request) applyTheme(theme);
    });
  } catch {
    clearReveal();
    applyTheme(theme);
    return;
  }
  activeTransition = transition;
  // A viewport change or competing navigation can skip the animation. The
  // browser still runs the update callback and settles the transition.
  void transition.ready.catch(() => {});
  const cleanup = () => {
    if (activeTransition === transition) {
      activeTransition = undefined;
      clearReveal();
    }
  };
  void transition.finished.then(cleanup, cleanup);
}
