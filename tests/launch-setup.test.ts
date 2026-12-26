import { expect,it } from "vitest";
import { withDbScope } from "@/lib/database/scope";
import { getDb } from "@/lib/db";
import { historyEvidence,observation } from "@/lib/launch/reconciliation";
import { decideLaunchEvidence,launchHistory,stageLaunchEvidence } from "@/lib/repo/launchHistory";
import { saveLaunchComparison } from "@/lib/repo/launchReconciliation";
import { openingEntry } from "@/lib/launch/inputs";
import { addActiveOpening, correctLaunchEntry } from "@/lib/repo/launchCorrections";
import { completeLaunchPeriod, extendLaunchPeriod, periodComparison, setCashOpening } from "@/lib/repo/launchPeriods";
import { recordMovementsTxn } from "@/lib/repo/stock";
import { launchActivation } from "@/lib/repo/launchActivation";
import { approveLaunchSetup,createLaunchSetup,launchSetup,selectLaunchRecords,stageOpeningEntry } from "@/lib/repo/launchSetup";
import { onHand } from "@/lib/repo/stock";
import { applyCreditToOrder } from "@/lib/repo/onAccount";
import { customerDebt, recordPaymentTxn } from "@/lib/repo/payments";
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
    const extra = await db.prepare(`INSERT INTO customers (organization_id,customer_code,business_name,synced_at)
      VALUES (?,'EXTRA','Extra customer',?) RETURNING id`).get(a.orgId,at) as {id:number};
    const credit = openingEntry({id:crypto.randomUUID(),kind:"credit",customerId:extra.id,amount:400,currency:"toman"})!;
    await addActiveOpening(a.orgId,setup.id,a.ownerId,credit);
    await addActiveOpening(a.orgId,setup.id,a.ownerId,credit);
    const extraOrder = await db.prepare(`INSERT INTO orders (organization_id,order_no,customer_id,order_date,status,
      delivered_at,created_by,created_at,updated_at)
      VALUES (?,'EXTRA-ORDER',?,'2026-02-04','DELIVERED','2026-02-04',?,?,?) RETURNING id`).get(a.orgId,extra.id,a.ownerId,at,at) as {id:number};
    await db.prepare(`INSERT INTO order_lines (order_id,product_id,packaging_id,packs_ordered,packs_delivered,
      unit_price_toman,unit_cost_toman,qty_per_pack,kg_per_base_unit,is_reversal,created_at)
      VALUES (?,?,?,1,1,400,0,12,1,0,?)`).run(extraOrder.id,a.productId,carton.id,at);
    await applyCreditToOrder(a.orgId,extraOrder.id);
    const cash = await db.prepare("SELECT id FROM accounts WHERE code='1101'").get() as {id:number};
    await setCashOpening(a.orgId,setup.id,a.ownerId,`${cash.id}:`,900);
    const earlier = "2026-01-01T20:30:00.000Z";
    await extendLaunchPeriod(a.orgId,setup.id,a.ownerId,earlier);
    expect(await onHand(a.orgId,{ product_id:a.productId })).toBe(24);
    expect(await customerDebt(a.orgId,a.customerId)).toMatchObject({ total:3000 });
    expect(await periodComparison(a.orgId,setup.id)).toMatchObject({ differences:[] });
    await correctLaunchEntry(a.orgId,setup.id,a.ownerId,{ id:crypto.randomUUID(), openingId:entry.id,value:30,reason:"Earlier verified opening" });
    expect(await periodComparison(a.orgId,setup.id)).toMatchObject({ differences:[{kind:"stock",expected:24,actual:30}] });
    await expect(completeLaunchPeriod(a.orgId,setup.id)).rejects.toThrow();
    await recordMovementsTxn(db,a.orgId,[{facility_id:warehouse.id,product_id:a.productId,batch_id:null,base_qty:-6,
      kind:"WRITE_OFF",ref_type:"historical_stock",occurred_at:"2026-01-15T12:00:00.000Z",created_by:a.ownerId}]);
    await correctLaunchEntry(a.orgId,setup.id,a.ownerId,{id:crypto.randomUUID(),openingId:debt.id,value:3500,reason:"Earlier balance"});
    await setCashOpening(a.orgId,setup.id,a.ownerId,`${cash.id}:`,0);
    await db.tx(()=>recordPaymentTxn(db,a.orgId,{customer_id:a.customerId,amount_toman:500,method:"CASH",
      received_at:"2026-01-15T12:00:00.000Z",received_by:a.ownerId,allocations:[{order_id:null,amount_toman:500}]},{historical:true}));
    await correctLaunchEntry(a.orgId,setup.id,a.ownerId,{id:crypto.randomUUID(),openingId:credit.id,value:0,reason:"Earlier credit explained by receipt"});
    await db.tx(()=>recordPaymentTxn(db,a.orgId,{customer_id:extra.id,amount_toman:400,method:"CASH",
      received_at:"2026-01-15T12:00:00.000Z",received_by:a.ownerId,allocations:[{order_id:null,amount_toman:400}]},{historical:true}));
    expect(await customerDebt(a.orgId,a.customerId)).toMatchObject({total:3000});
    expect(await periodComparison(a.orgId,setup.id)).toMatchObject({ differences:[] });
    await completeLaunchPeriod(a.orgId,setup.id);
    expect(await periodComparison(a.orgId,setup.id)).toBeNull();
    const paid = await db.prepare("SELECT paid_toman FROM orders WHERE id=?").get(extraOrder.id);
    expect(paid).toMatchObject({paid_toman:400});
    expect(await db.prepare("SELECT 1 FROM launch_credit_allocations WHERE order_id=?").get(extraOrder.id)).toBeUndefined();
    expect(await onHand(a.orgId,{ product_id:a.productId })).toBe(24);
    await extendLaunchPeriod(a.orgId,setup.id,a.ownerId,"2025-12-01T20:30:00.000Z");
    expect(await periodComparison(a.orgId,setup.id)).toMatchObject({ differences:[] });
    await completeLaunchPeriod(a.orgId,setup.id);
    expect(await customerDebt(a.orgId,a.customerId)).toMatchObject({total:3000});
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
