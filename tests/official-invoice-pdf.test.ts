import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { faToman } from "@/lib/format";
import { officialInvoicePdf } from "@/lib/officialInvoicePdf";
import type { InvoiceView } from "@/lib/repo/invoice";

const line = { product_name: "کالای نمونه", packaging_name: "بسته", packs: 2, unit_price_toman: 100, total_toman: 200, vat_pct: 10 };
const invoice: InvoiceView = {
  order_no: "RF-42",
  invoice_year: 1405,
  invoice_no: 1,
  order_date: "2026-11-28",
  seller: { name: "فروشنده نمونه", taxId: "1234" },
  buyer: { name: "خریدار نمونه", taxId: "5678", address: "تهران", phone: null },
  lines: [line],
  discount_toman: 10,
  totals: { gross: 200, net: 190, beforeVat: 173, vat: 17 },
};

function reuseCanvas() {
  const fillText = vi.fn();
  const ctx = { measureText: (text: string) => ({ width: text.length * 12 }), fillText, fillRect: vi.fn() };
  const deleteFont = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array(readFileSync("public/fonts/Vazirmatn-Regular.ttf")))));
  vi.stubGlobal("FontFace", class { async load() { return this; } });
  vi.stubGlobal("document", {
    fonts: { add: vi.fn(), delete: deleteFont },
    createElement: () => ({
      getContext: () => ctx,
      toBlob: (callback: (value: Blob) => void) => callback(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])])),
    }),
  });
  return { fillText, deleteFont };
}

afterEach(() => vi.unstubAllGlobals());

describe("official invoice download", () => {
  it("writes an A4 PDF and draws the authorized invoice totals", async () => {
    const { fillText, deleteFont } = reuseCanvas();
    const pdf = new TextDecoder().decode(await officialInvoicePdf(invoice));
    expect(pdf).toMatch(/^%PDF-1\.4/);
    expect(pdf).toContain("/MediaBox [0 0 595.28 841.89]");
    expect(pdf).toContain("/Count 1");
    expect(pdf).toContain("/FontFile2");
    expect(pdf).toContain("/ToUnicode");
    expect(pdf).toContain("/ActualText <feff06420627062806440020067e0631062f0627062e062a");
    expect(fillText.mock.calls.map(([value]) => value)).toContain(`قابل پرداخت  ${faToman(190)}`);
    expect(deleteFont).toHaveBeenCalledOnce();
  });

  it("repeats table headings and keeps all line items when the invoice spans pages", async () => {
    const { fillText } = reuseCanvas();
    const pdf = new TextDecoder().decode(await officialInvoicePdf({ ...invoice, lines: Array.from({ length: 70 }, () => line) }));
    const pageCount = Number(pdf.match(/\/Count (\d+)/)?.[1]);
    expect(pageCount).toBeGreaterThan(1);
    expect(fillText.mock.calls.filter(([value]) => value === "کالا")).toHaveLength(pageCount);
    expect(fillText.mock.calls.filter(([value]) => value === "کالای نمونه · بسته")).toHaveLength(70);
    expect(fillText.mock.calls.filter(([value]) => typeof value === "string" && value.startsWith("قابل پرداخت"))).toHaveLength(1);
  });
});
