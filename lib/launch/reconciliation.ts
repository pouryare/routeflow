import { isIsoDay } from "@/lib/inputChecks";
import { toNumber } from "@/lib/money";
import { openingMoney, validId, validUuid } from "./inputs";

export const COMPARISON_METRICS = ["sales","receipts","deliveries","stock"] as const;
export type Metric = typeof COMPARISON_METRICS[number];
export const ISSUE_STATES = ["open","investigating","waiting","corrected","accepted"] as const;
export type IssueState = typeof ISSUE_STATES[number];
const HISTORY_KINDS = ["invoice","receipt","credit","stock"] as const;
type HistoryKind = typeof HISTORY_KINDS[number];

export function weekStart(day: string) {
  const instant = new Date(`${day}T00:00:00Z`);
  instant.setUTCDate(instant.getUTCDate() - (instant.getUTCDay() + 1) % 7);
  return instant.toISOString().slice(0,10);
}

function numeric(value: unknown, decimals: boolean) {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? toNumber(value) : null;
  if (number === null) return null;
  if (!decimals) return Number.isSafeInteger(number) ? number : null;
  return Number.isSafeInteger(Math.round(number * 1_000_000)) && Number(number.toFixed(6)) === number ? number : null;
}

export interface Observation {
  id: string; day: string; metric: Metric; period: "day" | "week"; observed: number;
  source: string; facility: number | null; product: number | null; countedAt: string | null;
}

export function observation(body: Record<string,unknown>): Observation | null {
  const metric = COMPARISON_METRICS.find(key => key === body.metric);
  if (!validUuid(body.id) || !isIsoDay(body.day) || !metric ||
    typeof body.source !== "string" || !body.source.trim() || body.source.length > 1000) return null;
  const observed = metric === "sales" || metric === "receipts" ? openingMoney(body.amount,body.currency) : numeric(body.amount,metric === "stock");
  if (observed === null || observed < 0) return null;
  const base = { id:body.id,day:body.day,metric,observed,source:body.source.trim() };
  if (metric !== "stock") return { ...base, period:body.period === "week" ? "week" : "day", facility:null,product:null,countedAt:null };
  const counted = typeof body.countedAt === "string" ? new Date(body.countedAt) : null;
  if (!validId(body.facilityId) || !validId(body.productId) || !counted || !Number.isFinite(counted.getTime())) return null;
  return { ...base,period:"week",facility:body.facilityId,product:body.productId,countedAt:counted.toISOString() };
}

export interface HistoryEvidence {
  id:string; day:string; kind:HistoryKind; signed:number; customer:number | null;
  facility:number | null; product:number | null; reference:string; evidence:string;
}

export function historyEvidence(body: Record<string,unknown>): HistoryEvidence | null {
  const kind = HISTORY_KINDS.find(key => key === body.kind);
  if (!kind || !validUuid(body.id) || !isIsoDay(body.day) || typeof body.reference !== "string" ||
    !body.reference.trim() || body.reference.length > 200 || typeof body.evidence !== "string" || !body.evidence.trim() || body.evidence.length > 2000) return null;
  const core = { id:body.id, day:body.day,kind,reference:body.reference.trim(),evidence:body.evidence.trim() };
  if (kind === "stock") {
    const signed = numeric(body.amount,true);
    return signed && validId(body.facilityId) && validId(body.productId)
      ? { ...core,signed,customer:null,facility:body.facilityId,product:body.productId } : null;
  }
  const amount = openingMoney(body.amount,body.currency);
  if (amount === null || amount <= 0 || !validId(body.customerId)) return null;
  return { ...core,signed:kind === "invoice" ? amount : -amount,customer:body.customerId,facility:null,product:null };
}
