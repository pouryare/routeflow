import { HISTORICAL_STAFF_KINDS, type HistoricalStaffKind } from "@/lib/historicalStaff";
import { validHistoricalDay } from "@/lib/historicalEntry";
import { day, id, object, text, toman, ToolInputError } from "./inputs";

type Allocation = { order_id: number | null; amount_toman: number };
type Amount = ReturnType<typeof toman>;
type Common = { date: string; source: string };
export const CORRECTION_KINDS = ["receipt", "allocation", "return", "refund", "stock", "commission_rate", "staff_assignment", "review_question"] as const;
export type CorrectionKind = typeof CORRECTION_KINDS[number];
export type Correction = Common & (
  | { kind: "receipt"; customerId: number; method: "CASH" | "POS" | "CARD_TO_CARD"; reference: string; amount: Amount; allocations?: Allocation[] }
  | { kind: "allocation"; paymentId: number; allocations: Allocation[] }
  | { kind: "return"; orderId: number; selection?: { lines: { lineId: number; packs: number }[]; creditToman: number; taxToman: number } }
  | { kind: "refund"; orderId: number; paymentId: number; amount: Amount }
  | { kind: "stock"; productId: number; facilityId: number; batchId: number | null; quantity: number; movement: "adjustment" | "count" | "sample" | "writeoff" | "transfer"; destinationId: number | null }
  | { kind: "commission_rate"; userId: number; rate: Amount; worker: "salesperson" | "driver" }
  | { kind: "staff_assignment"; userId: number; assignment: HistoricalStaffKind; through: string | null; detail: string }
  | { kind: "review_question"; question: string; subject: "currency" | "customer_match" | "duplicate" | "missing_evidence" | "new_contact" | "order_draft" | "purchase_draft"; sourceKey?: string; draft?: object }
);

export function postsBusinessDraft(proposal: Correction) {
  return proposal.kind === "review_question" &&
    (proposal.subject === "new_contact" || proposal.subject === "order_draft" || proposal.subject === "purchase_draft");
}

function allocationsOf(raw: unknown): Allocation[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 25) throw new ToolInputError("Provide one to 25 allocations.");
  const result = raw.map(x => {
    const row = object(x);
    const amount_toman = id(row.amountToman, "allocation amount in toman");
    return { order_id: row.orderId === null ? null : id(row.orderId, "order ID"), amount_toman };
  });
  if (new Set(result.map(row => row.order_id)).size !== result.length) throw new ToolInputError("Duplicate allocation target.");
  return result.sort((a, b) => (a.order_id ?? 0) - (b.order_id ?? 0));
}

export function parseCorrection(raw: unknown): Correction {
  const data = object(raw);
  const date = day(data.date);
  const source = text(data.source, "source evidence", 500);
  const kind = data.kind;
  if (kind !== "review_question" && !validHistoricalDay(date)) throw new ToolInputError("Use a past business date.");
  switch (kind) {
    case "receipt": {
      const amount = toman(data.amount, "receipt");
      const method = data.method;
      const allocations = data.allocations === undefined ? undefined : allocationsOf(data.allocations);
      if (amount.toman <= 0 || (method !== "CASH" && method !== "POS" && method !== "CARD_TO_CARD")) throw new ToolInputError("Invalid receipt amount or method.");
      if (allocations && allocations.reduce((sum, row) => sum + row.amount_toman, 0) !== amount.toman) throw new ToolInputError("Allocations must equal the receipt amount.");
      return { kind, date, source, amount, method, reference: text(data.reference, "receipt reference", 100), customerId: id(data.customerId, "customer ID"), ...(allocations ? { allocations } : {}) };
    }
    case "allocation":
      return { kind, date, source, paymentId: id(data.paymentId, "payment ID"), allocations: allocationsOf(data.allocations) };
    case "return": {
      const orderId = id(data.orderId, "order ID");
      if (data.selection === undefined) return { kind, date, source, orderId };
      const raw = object(data.selection);
      if (!Array.isArray(raw.lines) || !raw.lines.length || raw.lines.length > 50) throw new ToolInputError("Select one to 50 return lines.");
      const lines = raw.lines.map(x => {
        const line = object(x);
        if (typeof line.packs !== "number" || !Number.isFinite(line.packs) || line.packs <= 0) throw new ToolInputError("Invalid return quantity.");
        return { lineId: id(line.lineId, "sale line ID"), packs: line.packs };
      });
      if (new Set(lines.map(line => line.lineId)).size !== lines.length) throw new ToolInputError("Duplicate sale line.");
      const creditToman = toman(raw.credit, "return credit").toman, taxToman = toman(raw.tax, "return tax").toman;
      if (creditToman < 0 || taxToman < 0 || taxToman > creditToman) throw new ToolInputError("Invalid return amounts.");
      return { kind, date, source, orderId, selection: { lines, creditToman, taxToman } };
    }
    case "refund": {
      const amount = toman(data.amount, "refund");
      if (amount.toman <= 0) throw new ToolInputError("Refund amount must be positive.");
      return { kind, date, source, amount, orderId: id(data.orderId, "order ID"), paymentId: id(data.paymentId, "payment ID") };
    }
    case "stock": {
      const movement = data.movement;
      const quantity = data.quantity;
      const facilityId = id(data.facilityId, "facility ID");
      if (movement !== "adjustment" && movement !== "count" && movement !== "sample" && movement !== "writeoff" && movement !== "transfer") throw new ToolInputError("Invalid stock movement.");
      if (typeof quantity !== "number" || !Number.isFinite(quantity) || Math.abs(quantity) > 1_000_000_000 ||
          (movement !== "adjustment" && quantity < 0) || (movement !== "count" && quantity === 0)) throw new ToolInputError("Invalid stock quantity.");
      const destinationId = movement === "transfer" ? id(data.destinationId, "destination ID") : null;
      if (destinationId === facilityId) throw new ToolInputError("Select a different destination.");
      return { kind, date, source, movement, quantity, facilityId, destinationId,
        productId: id(data.productId, "product ID"), batchId: data.batchId == null ? null : id(data.batchId, "batch ID") };
    }
    case "commission_rate": {
      const worker = data.worker, rate = toman(data.rate, "rate per kilogram");
      if ((worker !== "salesperson" && worker !== "driver") || rate.toman < 0) throw new ToolInputError("Invalid worker or commission rate.");
      return { kind, date, source, worker, rate, userId: id(data.userId, "worker ID") };
    }
    case "staff_assignment": {
      const assignment = data.assignment as HistoricalStaffKind;
      if (!Object.hasOwn(HISTORICAL_STAFF_KINDS,assignment)) throw new ToolInputError("Invalid historical assignment kind.");
      const through = data.through == null ? null : day(data.through, "end date");
      if (through && through < date) throw new ToolInputError("Assignment end precedes start.");
      return { kind, date, source, assignment, through, userId: id(data.userId, "worker ID"), detail: text(data.detail, "assignment details", 500) };
    }
    case "review_question": {
      const subject = data.subject;
      if (subject !== "currency" && subject !== "customer_match" && subject !== "duplicate" && subject !== "missing_evidence") throw new ToolInputError("Invalid review subject.");
      const sourceKey = data.sourceKey === undefined ? undefined : text(data.sourceKey, "stable workbook reference", 200);
      return { kind, date, source, subject, question: text(data.question, "review question", 500),
        ...(subject === "currency" && sourceKey ? { sourceKey } : {}) };
    }
    default: throw new ToolInputError("Unknown correction kind.");
  }
}
