import { isIsoDay } from "@/lib/inputChecks";
import { isToman, toNumber } from "@/lib/money";

export const validId = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

export const validUuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);

export function cutoverInstant(day: unknown): string | null {
  if (!isIsoDay(day)) return null;
  return new Date(`${day}T00:00:00+03:30`).toISOString();
}

export function openingMoney(value: unknown, currency: unknown) {
  if (currency !== "toman" && currency !== "rial") return null;
  const amount = typeof value === "number" ? value : typeof value === "string" ? toNumber(value) : null;
  if (amount === null || !Number.isSafeInteger(amount)) return null;
  const toman = currency === "rial" ? amount / 10 : amount;
  return isToman(toman) ? toman : null;
}

function quantity(value: unknown) {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? toNumber(value) : null;
  return number !== null && number >= 0 && Number.isSafeInteger(Math.round(number * 1_000_000)) &&
    Number(number.toFixed(6)) === number ? number : null;
}

type CustomerEntry = { kind: "unknown" | "settled" | "debt" | "credit"; customerId: number; amount: number | null };
type StockEntry = { kind: "stock"; facilityId: number; productId: number; method: "units" | "kg" | "packages"; amount: number; packagingId: number | null; countedAt: string };
export type OpeningEntry = (CustomerEntry | StockEntry) & { id: string; note: string | null };

export function openingEntry(body: Record<string, unknown>): OpeningEntry | null {
  if (!validUuid(body.id) || (body.note != null && (typeof body.note !== "string" || body.note.length > 1000))) return null;
  const common = { id: body.id, note: typeof body.note === "string" ? body.note.trim() || null : null };
  if (body.kind === "stock") {
    const amount = quantity(body.amount);
    const { facilityId, productId, method, countedAt } = body;
    const date = typeof countedAt === "string" ? new Date(countedAt) : null;
    const packagingId = method === "packages" && validId(body.packagingId) ? body.packagingId : null;
    if (!validId(facilityId) || !validId(productId) || amount === null || !date || !Number.isFinite(date.getTime()) ||
      (method !== "units" && method !== "kg" && method !== "packages")) return null;
    if (method === "packages" && (packagingId === null || !Number.isInteger(amount))) return null;
    return { ...common, kind: "stock", facilityId, productId, method, amount, packagingId, countedAt: date.toISOString() };
  }
  if (!validId(body.customerId)) return null;
  if (body.kind === "unknown" || body.kind === "settled") {
    return { ...common, kind: body.kind, customerId: body.customerId, amount: body.kind === "settled" ? 0 : null };
  }
  if (body.kind !== "credit" && body.kind !== "debt") return null;
  const amount = openingMoney(body.amount, body.currency);
  return amount !== null && amount > 0 ? { ...common, kind: body.kind, customerId: body.customerId, amount } : null;
}
