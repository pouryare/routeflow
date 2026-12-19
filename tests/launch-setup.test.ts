import { expect,it } from "vitest";
import { withDbScope } from "@/lib/database/scope";
import { getDb } from "@/lib/db";
import { historyEvidence,observation } from "@/lib/launch/reconciliation";
import { decideLaunchEvidence,launchHistory,stageLaunchEvidence } from "@/lib/repo/launchHistory";
import { saveLaunchComparison } from "@/lib/repo/launchReconciliation";
import { openingEntry } from "@/lib/launch/inputs";
import { correctLaunchEntry } from "@/lib/repo/launchCorrections";
import { launchActivation } from "@/lib/repo/launchActivation";
import { approveLaunchSetup,createLaunchSetup,launchSetup,selectLaunchRecords,stageOpeningEntry } from "@/lib/repo/launchSetup";
import { onHand } from "@/lib/repo/stock";
import { customerDebt } from "@/lib/repo/payments";
import { seedTwoOrgs } from "./helpers/twoOrgs";

it("rehearses and rolls back, then posts exactly one opening to the disposable company",async () => {
  const db = getDb();
  const { a,b } = await withDbScope("system",() => seedTwoOrgs(db));
  await withDbScope(`org:${a.orgId}`,async () => {
    const at = "2026-02-01T20:30:00.000Z";
    const setup = await createLaunchSetup(a.orgId,a.ownerId,at);
    const warehouse = await db.prepare("SELECT facility_id AS id FROM stock_movements WHERE id = ?").get(a.stockMovementId) as {id:number};
    const carton = await db.prepare("INSERT INTO packagings (product_id,name,qty_per_pack,created_at) VALUES (?,'carton',12,?) RETURNING id").get(a.productId,at) as {id:number};
    await db.prepare("INSERT INTO product_prices (product_id,packaging_id,price_toman,valid_from,created_at) VALUES (?,?,10000,'2026-01-01',?)")
      .run(a.productId,carton.id,at);
    await db.prepare("UPDATE orders SET status = 'CANCELLED' WHERE id = ?").run(a.orderId);
    const unverified = await db.prepare(`
      INSERT INTO customers (organization_id,customer_code,business_name,synced_at)
      VALUES (?,'UNVERIFIED','Unverified',?) RETURNING id
    `).get(a.orgId, at) as { id: number };
    await selectLaunchRecords(a.orgId,setup.id,"customers",[a.customerId, unverified.id]);
    await selectLaunchRecords(a.orgId,setup.id,"products",[a.productId]);
    const entry = openingEntry({ id:crypto.randomUUID(),kind:"stock",productId:a.productId,facilityId:warehouse.id,
      method:"packages",packagingId:carton.id,amount:2,countedAt:at })!;
    const debt = openingEntry({ id:crypto.randomUUID(),kind:"debt",customerId:a.customerId,amount:30_000,currency:"rial" })!;
    await stageOpeningEntry(a.orgId,a.ownerId,setup.id,entry,true);
    await stageOpeningEntry(a.orgId,a.ownerId,setup.id,debt,true);
    const revision = (await launchSetup(a.orgId))!.revision;
    await approveLaunchSetup(a.orgId,a.ownerId,setup.id,revision);
    expect(await launchActivation(a.orgId,a.ownerId,setup.id,revision,true)).toMatchObject({ stockRows:1,customerRows:1 });
    expect((await launchSetup(a.orgId))?.activatedAt).toBeNull();
    expect(await onHand(a.orgId,{ product_id:a.productId })).toBe(50);
    const active = await launchActivation(a.orgId,a.ownerId,setup.id,revision,false);
    expect(await launchActivation(a.orgId,a.ownerId,setup.id,revision,false)).toEqual(active);
    expect(await onHand(a.orgId,{ product_id:a.productId })).toBe(24);
    expect(await customerDebt(a.orgId,a.customerId)).toMatchObject({ total:3000 });
    const unknown = await db.prepare("SELECT id,kind,quantity FROM launch_opening_entries WHERE organization_id = ? AND customer_id = ?")
      .get(a.orgId, unverified.id) as { id: string; kind: string; quantity: number | null };
    expect(unknown).toMatchObject({ kind: "unknown", quantity: null });
    const confirmation = { id: crypto.randomUUID(), openingId: unknown.id, value: 0, reason: "Verified zero against books" };
    expect(await correctLaunchEntry(a.orgId, setup.id, a.ownerId, confirmation)).toBe(confirmation.id);
    expect(await correctLaunchEntry(a.orgId, setup.id, a.ownerId, confirmation)).toBe(confirmation.id);
    expect(await customerDebt(a.orgId,unverified.id)).toMatchObject({ total:0 });
    const evidence = historyEvidence({ id:crypto.randomUUID(),day:"2026-01-01",kind:"invoice",
      customerId:a.customerId,amount:50_000,currency:"rial",reference:"original-invoice",evidence:"archive copy" })!;
    await stageLaunchEvidence(a.orgId,a.ownerId,evidence);
    await decideLaunchEvidence(a.orgId,a.ownerId,evidence.id,"accepted","Verified invoice");
    expect((await launchHistory(a.orgId,setup.id)).comparison).toEqual([
      expect.objectContaining({ amount:5000,opening:3000,customer:a.customerId }),
    ]);
    expect(await customerDebt(a.orgId,a.customerId)).toMatchObject({ total:3000 });
    const record = observation({ id:crypto.randomUUID(),metric:"receipts",day:"2026-02-03",
      amount:0,currency:"toman",source:"Parallel books" })!;
    const first = await saveLaunchComparison(a.orgId,a.ownerId,record,true);
    expect(first).toMatchObject({ observed:0,expected:0,status:"accepted" });
    expect(await saveLaunchComparison(a.orgId,a.ownerId,record,true)).toEqual(first);
    expect(await db.prepare("SELECT id FROM orders WHERE id = ?").get(a.orderId)).toBeUndefined();
    expect(await db.prepare("SELECT id FROM payments WHERE id = ?").get(a.paymentId)).toBeUndefined();
    expect(await db.prepare("SELECT id FROM orders WHERE id = ?").get(b.orderId)).toBeUndefined();
  });
  await withDbScope(`org:${b.orgId}`,async () => {
    expect(await db.prepare("SELECT id FROM orders WHERE id = ?").get(b.orderId)).toBeDefined();
    expect(await launchSetup(b.orgId)).toBeUndefined();
  });
});
