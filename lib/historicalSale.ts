import { validHistoricalDay } from "./historicalEntry";

export interface HistoricalSaleLine {
  productId: number;
  packagingId: number;
  packs: number;
  deliveredPacks?: number;
  batchId?: number | null;
  unitsPerPack: number;
  kgPerUnit: number;
  priceToman: number;
  costToman: number | null;
}

export interface HistoricalSale {
  customerId: number;
  facilityId: number;
  salespersonId: number | null;
  driverId: number | null;
  orderDate: string;
  deliveryDate: string;
  source: string;
  invoiceReference: string;
  discountToman: number;
  taxToman?: number;
  lines: HistoricalSaleLine[];
  payment: { date: string; amountToman: number; method: "CASH" | "CARD_TO_CARD"; reference: string } | null;
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function integer(value: unknown, min = 1): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min;
}

function quantity(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 1_000_000;
}

function lineOf(raw: unknown): HistoricalSaleLine | null {
  const { productId, packagingId, packs, deliveredPacks, batchId, unitsPerPack, kgPerUnit, priceToman, costToman } = object(raw);
  if (!integer(productId) || !integer(packagingId) || !quantity(packs) || !quantity(unitsPerPack) ||
      !quantity(kgPerUnit) || !integer(priceToman, 0) || !(costToman === null || integer(costToman, 0))) return null;
  if (packs * unitsPerPack > 1_000_000_000 || !Number.isSafeInteger(Math.round(packs * priceToman)) ||
      !Number.isSafeInteger(Math.round(packs * (costToman ?? 0)))) return null;
  if ((deliveredPacks !== undefined && deliveredPacks !== 0 && (!quantity(deliveredPacks) || deliveredPacks > packs)) ||
      (batchId !== undefined && batchId !== null && !integer(batchId))) return null;
  return { productId, packagingId, packs, unitsPerPack, kgPerUnit, priceToman, costToman,
    ...(typeof deliveredPacks === "number" ? { deliveredPacks } : {}),
    ...(typeof batchId === "number" ? { batchId } : {}) };
}

export function parseHistoricalSale(raw: unknown, today?: string): HistoricalSale | null {
  const { customerId, facilityId, salespersonId, driverId, orderDate, deliveryDate, discountToman, taxToman, lines, payment, source: rawSource, invoiceReference: rawInvoice } = object(raw);
  const source = (typeof rawSource === "string" ? rawSource : "").trim();
  const invoiceReference = (typeof rawInvoice === "string" ? rawInvoice : "").trim();
  if (!integer(customerId) || !integer(facilityId) || !(salespersonId === null || integer(salespersonId)) || !(driverId === null || integer(driverId)) ||
      !validHistoricalDay(orderDate, today) || !validHistoricalDay(deliveryDate, today) || deliveryDate < orderDate ||
      !source || source.length > 500 || !invoiceReference || invoiceReference.length > 100 ||
      !integer(discountToman, 0) || (taxToman !== undefined && !integer(taxToman, 0)) || !Array.isArray(lines) || lines.length < 1 || lines.length > 50) return null;
  const parsedLines: HistoricalSaleLine[] = [];
  for (const line of lines) {
    const parsed = lineOf(line);
    if (!parsed) return null;
    parsedLines.push(parsed);
  }
  if (!parsedLines.some(line => (line.deliveredPacks ?? line.packs) > 0)) return null;
  let receipt: HistoricalSale["payment"] = null;
  if (payment !== null) {
    const { date, amountToman, method, reference } = object(payment);
    if (!validHistoricalDay(date, today) || date < orderDate || !integer(amountToman) ||
        (method !== "CASH" && method !== "CARD_TO_CARD") || typeof reference !== "string" ||
        !reference.trim() || reference.length > 100) return null;
    receipt = { date, amountToman, method, reference: reference.trim() };
  }
  return { customerId, facilityId, salespersonId, driverId, orderDate, deliveryDate, source, invoiceReference, discountToman, ...(typeof taxToman === "number" ? { taxToman } : {}), lines: parsedLines, payment: receipt };
}
