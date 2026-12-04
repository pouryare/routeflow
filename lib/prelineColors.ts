/** Color themes offered by Preline's block demos. */
export const PRELINE_COLORS = [
  { id: "default", label: "آبی", swatch: "#1d4ed8" },
  { id: "harvest", label: "کهربایی", swatch: "#b45309" },
  { id: "retro", label: "ارغوانی", swatch: "#a21caf" },
  { id: "ocean", label: "اقیانوسی", swatch: "#0e7490" },
  { id: "autumn", label: "پاییزی", swatch: "#a16207" },
  { id: "moon", label: "ماه", swatch: "#374151" },
  { id: "bubblegum", label: "صورتی", swatch: "#be185d" },
  { id: "cashmere", label: "کشمیر", swatch: "oklch(45.5% .04 342.1)" },
  { id: "olive", label: "زیتونی", swatch: "oklch(42.4% .07 120)" },
] as const;
export type PrelineColor = (typeof PRELINE_COLORS)[number]["id"];
export const DEFAULT_PRELINE_COLOR: PrelineColor = "default";
export function isPrelineColor(value: unknown): value is PrelineColor {
  return PRELINE_COLORS.some((color) => color.id === value);
}

export function applyPrelineColor(color: PrelineColor) {
  document.documentElement.dataset.prelineColor = color;
}
