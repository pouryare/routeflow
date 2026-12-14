import type { NextRequest } from "next/server";
import { parseHistoricalSale } from "@/lib/historicalSale";
import { integrationError, integrationInput, integrationJson, withIntegration } from "@/lib/integrationHttp";
import { HistoricalSaleError } from "@/lib/repo/historicalSales";
import { previewSaleBatchForApproval } from "@/lib/repo/historicalSaleBatchApprovals";
import { LedgerError } from "@/lib/repo/ledgerCore";
import { PaymentError } from "@/lib/repo/payments";
import { StockError } from "@/lib/repo/stock";

export const POST = (req: NextRequest) => withIntegration(req, "history:sales-preview", async (session, keyId) => {
  const data = await integrationInput(req);
  if (!Array.isArray(data?.sales) || data.sales.length < 1 || data.sales.length > 25) {
    return integrationError(400, "invalid_batch", "یک تا ۲۵ فروش وارد کنید");
  }
  const sales = data.sales.map(entry => parseHistoricalSale(entry));
  if (sales.some(sale => sale === null)) return integrationError(400, "invalid_sale", "اطلاعات فروش تاریخی نامعتبر است");
  try {
    return integrationJson({ ok: true, ...await previewSaleBatchForApproval(session, keyId, sales.filter(sale => sale !== null)) });
  } catch (error) {
    if (error instanceof HistoricalSaleError || error instanceof LedgerError || error instanceof PaymentError || error instanceof StockError) {
      return integrationError(409, "preview_conflict", error.message);
    }
    throw error;
  }
});
