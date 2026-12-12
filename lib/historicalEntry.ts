import { isIsoDay } from "@/lib/inputChecks";
import { tehranTodayIso } from "@/lib/jalali";
import { ROLES, type Role } from "@/lib/roles";

export const HISTORICAL_ENTRY_ROLES: readonly Role[] = ROLES.filter(role => role !== "shareholder");
export interface HistoricalEntryPolicy {
  enabled: boolean;
  roles: Role[];
  from: string | null;
  through: string | null;
}

export const DEFAULT_HISTORICAL_ENTRY_POLICY: HistoricalEntryPolicy = {
  enabled: false, roles: [], from: null, through: null,
};

function day(value: unknown): value is string {
  return typeof value === "string" && value.length === 10 && isIsoDay(value);
}

export function parseHistoricalEntryPolicy(value: unknown): HistoricalEntryPolicy | null {
  if (!value || typeof value !== "object") return null;
  const p = value as Partial<HistoricalEntryPolicy>;
  if (typeof p.enabled !== "boolean" || !Array.isArray(p.roles) ||
    !p.roles.every(role => HISTORICAL_ENTRY_ROLES.includes(role)) ||
    (p.from !== null && !day(p.from)) || (p.through !== null && !day(p.through)) ||
    (p.from && p.through && p.from > p.through)) return null;
  return { enabled: p.enabled, roles: [...new Set(p.roles)], from: p.from, through: p.through };
}

export function validHistoricalDay(value: unknown, today = tehranTodayIso()): value is string {
  return day(value) && value < today;
}

export function allowsHistoricalEntry(policy: HistoricalEntryPolicy, role: Role, date?: string): boolean {
  return policy.enabled && policy.roles.includes(role) &&
    (date === undefined || ((!policy.from || date >= policy.from) && (!policy.through || date <= policy.through)));
}

export const HISTORICAL_CUSTOMER_ACTIVITY = {
  note: "یادداشت", first_seen: "آشنایی اولیه", call: "تماس", visit: "بازدید", sample: "نمونه",
  address: "نشانی تاریخی", complaint: "شکایت", resolution: "رفع شکایت",
  promise: "قول پرداخت", assignment: "واگذاری مشتری", dispatch: "ارسال کالا",
  failed_delivery: "تحویل ناموفق", pickup: "جمع‌آوری", cancellation: "لغو سفارش",
} as const;
