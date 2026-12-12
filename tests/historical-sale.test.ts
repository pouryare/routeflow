import { describe, expect, it } from "vitest";
import { parseHistoricalSale } from "@/lib/historicalSale";

const today = "2026-12-12";
const line = { productId: 4, packagingId: 5, packs: 2, unitsPerPack: 12, kgPerUnit: 1.2, priceToman: 8_000_000, costToman: null };
const sale = {
  customerId: 1, facilityId: 2, salespersonId: 3, driverId: null,
  orderDate: "2024-03-20", deliveryDate: "2024-03-21", source: "Invoice photo",
  invoiceReference: "Old-17", discountToman: 500_000, lines: [line], payment: null,
};

describe("historical sale input", () => {
  it("preserves evidenced price, quantity, unknown cost and older dates", () => {
    expect(parseHistoricalSale(sale, today)).toEqual(sale);
  });

  it("rejects bad chronology, impossible dates, malformed packaging quantities and no source", () => {
    for (const bad of [
      { deliveryDate: "2024-03-19" }, { orderDate: "2024-02-30" },
      { deliveryDate: today }, { source: "" }, { lines: [{ ...line, kgPerUnit: 0 }] },
      { lines: [{ ...line, priceToman: 1.2 }] },
      { payment: { date: "2024-03-19", amountToman: 1, method: "CASH", reference: "paid" } },
    ]) expect(parseHistoricalSale({ ...sale, ...bad }, today)).toBeNull();
  });
});
