import type { InvoiceView } from "@/lib/repo/invoice";
import { invoiceNumberText } from "@/lib/invoice";
import { faJalaliDate } from "@/lib/jalali";
import { faNum, faToman } from "@/lib/format";
import { writePdf } from "@/lib/receiptPdf";
import { invoicePdfFont } from "@/lib/officialInvoicePdfFont";

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const WIDTH = 1190;
const HEIGHT = 1684;
const MARGIN = 68;
const FONT = "RouteflowInvoice";
const FONT_URL = "/fonts/Vazirmatn-Regular.ttf";
const RIGHT = WIDTH - MARGIN;
const BOTTOM = HEIGHT - MARGIN;
const COLUMN_WIDTHS = [370, 110, 202, 116, 256];
const HEADINGS = ["کالا", "تعداد", "قیمت واحد", "مالیات", "جمع"];

function linesFor(ctx: CanvasRenderingContext2D, value: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of value.trim().split(/\s+/u)) {
    const combined = line ? `${line} ${word}` : word;
    if (ctx.measureText(combined).width <= width) {
      line = combined;
      continue;
    }
    if (line) lines.push(line);
    line = "";
    for (const character of word) {
      if (line && ctx.measureText(line + character).width > width) {
        lines.push(line);
        line = "";
      }
      line += character;
    }
  }
  lines.push(line);
  return lines;
}

function pageImage(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(async (blob) => {
      if (!blob) { reject(new Error("Invoice page could not be encoded")); return; }
      try { resolve(new Uint8Array(await blob.arrayBuffer())); }
      catch (error) { reject(error); }
    }, "image/jpeg", 0.94);
  });
}

/** Draw the shaped Persian page in the browser and attach its selectable text. */
export async function officialInvoicePdf(invoice: InvoiceView): Promise<Uint8Array> {
  const fontResponse = await fetch(FONT_URL, { cache: "force-cache" });
  if (!fontResponse.ok) throw new Error("Invoice font is unavailable");
  const fontBuffer = await fontResponse.arrayBuffer();
  const embedded = invoicePdfFont(new Uint8Array(fontBuffer));
  const font = new FontFace(FONT, fontBuffer);
  document.fonts.add(await font.load());
  try {
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Invoice preview is unavailable");
    const ctx = context;

    ctx.direction = "rtl";
    ctx.textAlign = "right";
    ctx.textBaseline = "top";
    const pages: { image: Uint8Array; text: string }[] = [];
    let pageText = "";
    const number = invoiceNumberText(invoice.invoice_year, invoice.invoice_no);
    let y = MARGIN;

    function text(value: string, x = RIGHT, size = 26, width = WIDTH - 2 * MARGIN) {
      ctx.font = `${size}px "${FONT}"`;
      ctx.fillStyle = "#171717";
      ctx.fillText(value, x, y, width);
      const ink = ctx.measureText(value);
      const measured = Math.min(width, ink.width);
      const baseline = y + (ink.fontBoundingBoxAscent || size);
      pageText += embedded.text(value, (x - measured) * A4_WIDTH / WIDTH,
        A4_HEIGHT - baseline * A4_HEIGHT / HEIGHT, size * A4_HEIGHT / HEIGHT, measured * A4_WIDTH / WIDTH);
    }
    function rule() {
      ctx.fillStyle = "#d4d4d4";
      ctx.fillRect(MARGIN, y, WIDTH - 2 * MARGIN, 2);
    }
    function beginPage() {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
      y = MARGIN;
      text(`فاکتور رسمی ${number}`, RIGHT, 42);
      y += 58;
      text(`سفارش ${invoice.order_no} · تاریخ ${faJalaliDate(invoice.order_date)}`);
      y += 52;
    }
    function tableHeading() {
      let right = RIGHT;
      ctx.fillStyle = "#f5f5f5";
      ctx.fillRect(MARGIN, y - 6, WIDTH - 2 * MARGIN, 44);
      HEADINGS.forEach((heading, i) => {
        text(heading, right - 12, 24, COLUMN_WIDTHS[i] - 24);
        right -= COLUMN_WIDTHS[i];
      });
      y += 45;
    }
    async function pageBreak(withTable: boolean) {
      pages.push({ image: await pageImage(canvas), text: pageText });
      pageText = "";
      beginPage();
      if (withTable) tableHeading();
    }

    beginPage();
    for (const detail of [
      `فروشنده: ${invoice.seller.name} · کد اقتصادی ${invoice.seller.taxId ?? "—"}`,
      `خریدار: ${invoice.buyer.name} · کد اقتصادی ${invoice.buyer.taxId ?? "—"}`,
      [invoice.buyer.address, invoice.buyer.phone].filter(Boolean).join(" · "),
    ]) {
      if (!detail) continue;
      ctx.font = `26px "${FONT}"`;
      for (const line of linesFor(ctx, detail, WIDTH - 2 * MARGIN)) {
        if (y + 34 > BOTTOM) await pageBreak(false);
        text(line);
        y += 34;
      }
    }
    y += 24;
    if (y + 92 > BOTTOM) await pageBreak(false);
    tableHeading();

    for (const item of invoice.lines) {
      ctx.font = `24px "${FONT}"`;
      const productLines = linesFor(ctx, [item.product_name, item.packaging_name].filter(Boolean).join(" · "), COLUMN_WIDTHS[0] - 24);
      if (y + Math.min(productLines.length * 30 + 20, BOTTOM - MARGIN - 155) > BOTTOM) await pageBreak(true);
      for (const [index, line] of productLines.entries()) {
        if (y + 40 > BOTTOM) await pageBreak(true);
        text(line, RIGHT - 12, 24);
        if (index === 0) {
          let right = RIGHT - COLUMN_WIDTHS[0];
          const values = [faNum(item.packs), faToman(item.unit_price_toman), `${faNum(item.vat_pct)}٪`, faToman(item.total_toman)];
          values.forEach((value, column) => {
            text(value, right - 12, 24, COLUMN_WIDTHS[column + 1] - 24);
            right -= COLUMN_WIDTHS[column + 1];
          });
        }
        y += 30;
      }
      y += 8;
      rule();
      y += 12;
    }

    if (y + 196 > BOTTOM) await pageBreak(false);
    y += 20;
    for (const [label, amount] of [
      ...(invoice.discount_toman > 0 ? [["تخفیف", invoice.discount_toman] as const] : []),
      ["جمع بدون مالیات", invoice.totals.beforeVat] as const,
      ["مالیات بر ارزش افزوده", invoice.totals.vat] as const,
      ["قابل پرداخت", invoice.totals.net] as const,
    ]) {
      text(`${label}  ${faToman(amount)}`);
      y += 36;
    }
    pages.push({ image: await pageImage(canvas), text: pageText });

    const kids = pages.map((_, index) => `${index * 3 + 3} 0 R`).join(" ");
    const fontId = pages.length * 3 + 3;
    const objects: Parameters<typeof writePdf>[0] = [
      "<< /Type /Catalog /Pages 2 0 R /Lang (fa-IR) >>",
      `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`,
    ];
    pages.forEach(({ image, text }, index) => {
      const pageId = index * 3 + 3;
      const stream = new TextEncoder().encode(`q ${A4_WIDTH} 0 0 ${A4_HEIGHT} 0 0 cm /InvoicePage Do Q\n${text}`);
      objects.push(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4_WIDTH} ${A4_HEIGHT}] /Resources << /XObject << /InvoicePage ${pageId + 1} 0 R >> /Font << /InvoiceFont ${fontId} 0 R >> >> /Contents ${pageId + 2} 0 R >>`,
        { head: `<< /Type /XObject /Subtype /Image /Width ${WIDTH} /Height ${HEIGHT} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>`, body: image },
        { head: `<< /Length ${stream.length} >>`, body: stream },
      );
    });
    objects.push(...await embedded.objects(fontId));
    return writePdf(objects);
  } finally {
    document.fonts.delete(font);
  }
}
