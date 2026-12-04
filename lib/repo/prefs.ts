import { getDb } from "@/lib/db";
import { WHATS_NEW_VERSIONS } from "@/lib/whatsNew";
import type { TutorialProgress } from "@/lib/tutorials/types";
import { isProgress } from "@/lib/tutorials/engine";
import { TUTORIAL_IDS } from "@/lib/tutorials/catalog";
import { PRELINE_COLORS, type PrelineColor } from "@/lib/prelineColors";

/** Per-member UI preferences for the Board & Pocket. Stored server-side (a blob on
 *  `users`) so a member's board choice follows them across devices. Merge-patched;
 *  unknown keys and bad values are rejected rather than stored. */
export interface BoardPrefs {
  /** A personal color or the company default; follows the user across devices. */
  preline_color?: PrelineColor | "company";
  board_mobile_mode?: "pager" | "stack";
  board_default_view?: "status" | "time" | "workflow";
  /** F112: the newest what's-new version this person dismissed. */
  whats_new_seen?: string;
  /** F117: this person's sound switch (lib/sound.ts). Unset is the default, on. */
  sound?: "on" | "off";
  /** How loud the sounds are, in percent (20 to 100, steps of 10). Unset is full. */
  sound_volume?: number;
  /** This person's own switch for decorative effects (lib/fx.ts). Unset follows the company and the phone. */
  effects?: "on" | "off";
  /** The customers this person hearted (the CRM list's «دلخواه‌ها»). Whole ids only, newest last. */
  favourite_customers?: number[];
  /** Tutorials this person finished, when the chip asked, and which badge already played. */
  tutorials?: TutorialProgress;
}

/** The most favourites one person can keep: a list, not a database. */
const MAX_FAVOURITES = 500;

function validFavourites(v: unknown): v is number[] {
  return Array.isArray(v) && v.length <= MAX_FAVOURITES && v.every((n) => Number.isInteger(n) && n > 0);
}

const ALLOWED: Record<Exclude<keyof BoardPrefs, "favourite_customers" | "tutorials">, readonly string[]> = {
  board_mobile_mode: ["pager", "stack"],
  board_default_view: ["status", "time", "workflow"],
  whats_new_seen: WHATS_NEW_VERSIONS,
  sound: ["on", "off"],
  sound_volume: ["20", "30", "40", "50", "60", "70", "80", "90", "100"],
  effects: ["on", "off"],
  preline_color: ["company", ...PRELINE_COLORS.map((color) => color.id)],
};

export async function getPrefs(userId: number): Promise<BoardPrefs> {
  const row = await getDb()
    .prepare("SELECT prefs_json FROM users WHERE id = ?")
    .get(userId) as { prefs_json: string | null } | undefined;
  if (!row?.prefs_json) return {};
  try {
    const parsed = JSON.parse(row.prefs_json) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as BoardPrefs;
  } catch {
    return {};
  }
}

export async function setPrefs(userId: number, partial: BoardPrefs): Promise<BoardPrefs> {
  for (const [k, v] of Object.entries(partial)) {
    if (k === "favourite_customers") {
      if (!validFavourites(v)) throw new Error("prefs: bad value for favourite_customers");
      continue;
    }
    if (k === "tutorials") {
      if (!isProgress(v, TUTORIAL_IDS)) throw new Error("prefs: bad value for tutorials");
      continue;
    }
    const allowed = (ALLOWED as Record<string, readonly string[] | undefined>)[k];
    if (!allowed) throw new Error(`prefs: unknown key ${k}`);
    if (!allowed.includes(String(v))) throw new Error(`prefs: bad value for ${k}: ${String(v)}`);
  }
  const merged = { ...await getPrefs(userId), ...partial };
  await getDb().prepare("UPDATE users SET prefs_json = ? WHERE id = ?").run(JSON.stringify(merged), userId);
  return merged;
}
