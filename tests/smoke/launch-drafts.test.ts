import { afterAll,beforeAll,expect,it } from "vitest";
import { chromium,type Browser } from "playwright";
import { getDb } from "@/lib/db";
import { BASE,startDevServer } from "./server";
import { sessionCookie } from "./session";

let browser:Browser;
let stop:() => Promise<void>;
beforeAll(async () => {
  stop = await startDevServer();
  browser = await chromium.launch({ executablePath:process.env.ROUTEFLOW_TEST_CHROMIUM || undefined });
});
afterAll(async () => { await browser?.close(); await getDb().close(); await stop?.(); });

it.each([["desktop",1280,900],["mobile",390,844]] as const)("recovers a draft across navigation on %s",async (kind,width,height) => {
  const context = await browser.newContext({ viewport:{ width,height },isMobile:kind==="mobile",hasTouch:kind==="mobile" });
  try {
    await context.addCookies([{ ...await sessionCookie(),url:BASE }]);
    const page = await context.newPage();
    const label = `گروه آزمایش ${kind}`;
    await page.goto(`${BASE}/people/groups`);
    await page.locator('[role="radiogroup"] button').first().waitFor();
    const input = page.getByRole("textbox",{ name:"نام گروه",exact:true });
    await input.fill(label);
    await page.waitForFunction(value => Object.keys(localStorage).some(key =>
      key.startsWith("routeflow.draft.group.v1:") && JSON.parse(localStorage.getItem(key) ?? "{}").values?.name === value),label);
    const waitForDraft = () => page.waitForFunction(value =>
      [...document.querySelectorAll("input")].some(input => input.value === value), label, { timeout: 15_000 });
    await page.goto(`${BASE}/work/today`);
    await page.goBack();
    await page.waitForURL("**/people/groups");
    await waitForDraft();
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForDraft().catch(async error => {
      const diagnostic = await page.evaluate(() => ({
        path: location.pathname,
        drafts: Object.keys(localStorage).filter(key => key.startsWith("routeflow.draft.group.v1:")),
        inputs: [...document.querySelectorAll("input")].map(input => ({ value: input.value, name: input.name })),
      }));
      throw new Error(`Draft did not restore: ${JSON.stringify(diagnostic)}`, { cause: error });
    });
    const saved = page.waitForResponse(r => r.url().endsWith("/api/admin/groups") && r.request().method() === "POST");
    await page.getByRole("button",{ name:"ساخت گروه",exact:true }).click();
    expect((await saved).ok()).toBe(true);
    await page.waitForFunction(() => !Object.keys(localStorage).some(key => key.startsWith("routeflow.draft.group.v1:")));
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect.poll(() => input.inputValue()).toBe("");
  } finally { await context.close(); }
});
