export const HISTORICAL_STAFF_KINDS = {
  employment: "سابقهٔ همکاری",
  role: "نقش تاریخی",
  group: "گروه تاریخی",
  territory: "محدودهٔ تاریخی",
  leave: "مرخصی",
} as const;
export type HistoricalStaffKind = keyof typeof HISTORICAL_STAFF_KINDS;
