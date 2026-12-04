/** FB9 phase 1: a chat thread on an order or a customer. Pure. */

import { SELL_ROLES, type Role } from "@/lib/roles";

/** Who may chat: the people who sell and deliver, and the rep manager. Not shareholders or the back office. */
export const CHAT_ROLES: Role[] = [...SELL_ROLES, "rep_manager"];
export const canChat = (r: Role | string | null | undefined): boolean => CHAT_ROLES.includes(r as Role);

const CHAT_RECORDS = ["order", "customer"] as const;
export type ChatRecord = (typeof CHAT_RECORDS)[number];
export const isChatRecord = (v: unknown): v is ChatRecord => CHAT_RECORDS.includes(v as ChatRecord);

export const MAX_CHAT_CHARS = 1000;
export const CHAT_PAGE = 50;

/** The text to save, or null when it is empty or too long. Never render this text as HTML. */
export function cleanBody(v: unknown): string | null {
  const s = typeof v === "string" ? v.replace(/\r\n/g, "\n").trim() : "";
  return s.length >= 1 && s.length <= MAX_CHAT_CHARS ? s : null;
}

export type ChatTextStyle = "bold" | "italic";
export function chatTextStyle(value: unknown): ChatTextStyle | null {
  return value === "bold" || value === "italic" ? value : null;
}

export interface ChatRange { start: number; end: number; style: ChatTextStyle }

/** Formatting is data, never HTML. Only ordered, non-overlapping ranges are accepted. */
export function chatRanges(value: unknown, body: string): ChatRange[] | null {
  if (!Array.isArray(value) || value.length > 32) return null;
  const result: ChatRange[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") return null;
    const { start, end, style } = entry as Record<string, unknown>;
    if (typeof start !== "number" || typeof end !== "number" || !Number.isInteger(start) || !Number.isInteger(end) ||
      start < (result.at(-1)?.end ?? 0) || end <= start || end > body.length || !chatTextStyle(style)) return null;
    result.push({ start, end, style: style as ChatTextStyle });
  }
  return result;
}

/** Preserve ranges unaffected by an edit; discard a range touched by the edit. */
export function adjustChatRanges(before: string, after: string, ranges: ChatRange[]): ChatRange[] {
  let prefix = 0;
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix++;
  let oldEnd = before.length, newEnd = after.length;
  while (oldEnd > prefix && newEnd > prefix && before[oldEnd - 1] === after[newEnd - 1]) { oldEnd--; newEnd--; }
  const shift = newEnd - oldEnd;
  return ranges.flatMap((range) => range.end <= prefix ? [range] : range.start >= oldEnd ?
    [{ ...range, start: range.start + shift, end: range.end + shift }] : []);
}

export interface ChatMessage { id: number; authorId: number; author: string; body: string; at: string; textStyle?: ChatTextStyle | null; ranges?: ChatRange[] }
