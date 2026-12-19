import { createHash, randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { getDb } from "@/lib/db";
import { readTables } from "@/lib/repo/dataIO";
import { cutoverInstant, openingEntry, type OpeningEntry } from "@/lib/launch/inputs";
import { LaunchError, launchSetup, lockLaunchDraft, openingQuantity, stageOpeningEntry } from "@/lib/repo/launchSetup";
import { launchWorkspace } from "@/lib/repo/launchWorkspace";

const CUSTOMER = ["customer_id","kind","amount","currency","note"];
const STOCK = ["facility_id","product_id","amount","unit","packaging_id","count_day","note"];

export async function launchWorkbook(org: number, user: number, setupId: string) {
  const book = await launchWorkspace(org,user,true);
  if (!book.setup || book.setup.id !== setupId || book.setup.activatedAt) throw new LaunchError("پیش‌نویس پیدا نشد");
  const file = new ExcelJS.Workbook();
  file.addWorksheet("balances").addRow(CUSTOMER);
  file.addWorksheet("stock").addRow(STOCK);
  const choices = file.addWorksheet("reference");
  choices.addRow(["kind","id","label"]);
  for (const [kind, list] of [["customer",book.customers],["facility",book.facilities],["product",book.products],["packaging",book.packaging]] as const) {
    for (const row of list) choices.addRow([kind,row.id,row.label]);
  }
  const notes = file.addWorksheet("guide");
  for (const line of [
    "balances: kind = unknown, settled, debt, credit. Positive debt and credit amounts require rial or toman.",
    "stock: unit = units, kg, packages. For packages supply packaging_id. count_day = Gregorian YYYY-MM-DD.",
    "Use reference IDs from this company. A zero count confirms no stock. Leave an unreviewed balance unknown.",
  ]) notes.addRow([line]);
  return await file.xlsx.writeBuffer();
}

export async function previewLaunchWorkbook(org: number, user: number, setupId: string, file: Buffer, fileName: string) {
  const book = await launchWorkspace(org,user,true);
  if (!book.setup || book.setup.id !== setupId || book.setup.activatedAt) throw new LaunchError("پیش‌نویس پیدا نشد");
  const tables = await readTables(file,fileName);
  const money = tables.find(t => t.sheetName === "balances");
  const stock = tables.find(t => t.sheetName === "stock");
  if (!money && !stock) throw new LaunchError("از قالب اکسل مانده و موجودی استفاده کنید");
  const issues: string[] = [];
  const entries: OpeningEntry[] = [];
  const seen = new Set<string>();
  const groups = [[money,CUSTOMER],[stock,STOCK]] as const;
  for (const [table,headers] of groups) {
    if (!table) continue;
    if (table.headers.join(",") !== headers.join(",")) { issues.push(`${table.sheetName} · ستون‌ها معتبر نیستند`); continue; }
    if (table.rows.length > 1500) throw new LaunchError("حداکثر ۱۵۰۰ ردیف در هر برگه مجاز است");
    for (const [n,row] of table.rows.entries()) {
      if (row.every(cell => !cell)) continue;
      const values = Object.fromEntries(headers.map((name,i) => [name,row[i] ?? ""]));
      const common = { id:randomUUID(),note:values.note,amount:values.amount };
      const input = table === money ? openingEntry({ ...common, kind:values.kind, customerId:Number(values.customer_id),currency:values.currency })
        : openingEntry({ ...common,kind:"stock",facilityId:Number(values.facility_id),productId:Number(values.product_id),
          method:values.unit,packagingId:Number(values.packaging_id),countedAt:cutoverInstant(values.count_day) });
      const label = `${table.sheetName} · ردیف ${n + 2}`;
      if (!input) { issues.push(`${label} · اطلاعات نامعتبر است`); continue; }
      const key = input.kind === "stock" ? `s:${input.facilityId}:${input.productId}` : `c:${input.customerId}`;
      if (seen.has(key)) { issues.push(`${label} · ردیف تکراری است`); continue; }
      seen.add(key);
      if (input.kind === "stock") {
        const { productId,facilityId,method,packagingId } = input;
        if (!book.setup.products.includes(productId) || !book.facilities.some(f => Number(f.id) === facilityId)
          || (method === "packages" && !book.packaging.some(p => Number(p.id) === packagingId && Number(p.productId) === productId))) {
          issues.push(`${label} · محل، کالا یا بسته‌بندی انتخاب نشده است`);
          continue;
        }
        try { await openingQuantity(org,input); } catch (error) {
          if (error instanceof LaunchError) { issues.push(`${label} · ${error.message}`); continue; }
          throw error;
        }
      } else if (!book.customers.some(row => Number(row.id) === input.customerId)) {
        issues.push(`${label} · مشتری پیدا نشد`);
        continue;
      }
      entries.push(input);
    }
  }
  return { entries, issues, fingerprint:createHash("sha256").update(file).digest("hex"), revision:book.setup.revision };
}

export async function stageLaunchWorkbook(org: number, user: number, setupId: string, input: Awaited<ReturnType<typeof previewLaunchWorkbook>>) {
  if (input.issues.length || !input.entries.length) throw new LaunchError("خطاهای فایل را اصلاح کنید و دوباره پیش‌نمایش بگیرید");
  return await getDb().tx(async () => {
    await lockLaunchDraft(org,setupId);
    if ((await launchSetup(org))?.revision !== input.revision) throw new LaunchError("پیش‌نویس تغییر کرده است؛ دوباره پیش‌نمایش بگیرید");
    for (const entry of input.entries) await stageOpeningEntry(org,user,setupId,entry,true);
    return input.entries.length;
  });
}
