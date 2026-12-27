import { getDb } from "@/lib/db";
import { tehranTodayIso } from "@/lib/jalali";
import { LaunchError } from "./launchSetup";
import { postJournal } from "./ledgerCore";
import { recomputeOrderPaymentTxn } from "./payments";
import { recordMovementsTxn } from "./stock";

type Balance = { customer: number; amount: number };
type Stock = { facility: number; product: number; batch: number | null; amount: number };
type Cash = { account: number; bank: number | null; amount: number };
type Extension = { from: string; through: string; customers: Balance[]; stock: Stock[]; cash?: Cash[]; actor: number; completedAt?: string };

async function lockPeriod(org: number, setup: string) {
  const db = getDb();
  // Historical entry takes this organization lock before its own stock lock.
  await db.prepare("SELECT id FROM organizations WHERE id = ? FOR UPDATE").get(org);
  await db.prepare("SELECT pg_advisory_xact_lock(hashtextextended(?::text,0))").get(`historical-sales:${org}`);
  await db.prepare("SELECT pg_advisory_xact_lock(hashtextextended(?::text,0))").get(`launch-credit:${org}`);
  await db.exec("LOCK TABLE customers, journals, ledger_entries, stock_movements IN SHARE ROW EXCLUSIVE MODE");
  const row = await db.prepare(`SELECT cutover_at AS at, extension_history AS history
    FROM launch_setups WHERE organization_id = ? AND id = ?::uuid AND activated_at IS NOT NULL FOR UPDATE`)
    .get(org,setup) as { at: Date | string; history: Extension[] } | undefined;
  if (!row) throw new LaunchError("دوره فعال پیدا نشد");
  return row;
}

export async function extendLaunchPeriod(org: number, setup: string, by: number, at: string) {
  const db = getDb();
  return db.tx(async () => {
    const row = await lockPeriod(org,setup);
    const oldAt = new Date(row.at).toISOString();
    if (oldAt === at) return;
    if (at >= oldAt || !Number.isFinite(Date.parse(at))) throw new LaunchError("تاریخ جدید باید پیش از آغاز فعلی باشد");
    if (row.history.some(window => !window.completedAt)) throw new LaunchError("ابتدا دوره قبلی را تطبیق دهید");

    const customers = await db.prepare(`SELECT id AS customer, opening_balance_toman AS amount FROM customers
      WHERE organization_id = ? AND opening_balance_toman <> 0 ORDER BY id`).all(org) as Balance[];
    const stock = await db.prepare(`SELECT facility_id AS facility,product_id AS product,batch_id AS batch,
        SUM(base_qty)::float8 AS amount FROM stock_movements WHERE organization_id = ?
        AND ref_type IN ('launch_opening','launch_correction')
        GROUP BY facility_id,product_id,batch_id HAVING abs(SUM(base_qty)) > 0.000001`).all(org) as Stock[];
    const stockByDate = await db.prepare(`SELECT facility_id AS facility,product_id AS product,batch_id AS batch,
        occurred_at AS day,SUM(base_qty)::float8 AS amount FROM stock_movements WHERE organization_id = ?
        AND ref_type IN ('launch_opening','launch_correction')
        GROUP BY facility_id,product_id,batch_id,occurred_at HAVING abs(SUM(base_qty)) > 0.000001`).all(org) as (Stock & { day: string })[];
    // Retain the immutable original entries and cancel each one's effective amount at its own date.
    const ledger = await db.prepare(`SELECT e.customer_id AS customer,e.group_id AS "groupId",j.posted_at AS day,
        SUM(CASE e.side WHEN 'D' THEN e.amount_toman ELSE -e.amount_toman END)::float8 AS amount
      FROM ledger_entries e JOIN journals j ON j.id=e.journal_id JOIN accounts a ON a.id=e.account_id
      WHERE e.organization_id = ? AND j.organization_id=e.organization_id AND j.source_type='OPENING'
        AND a.code='1201' AND e.customer_id IS NOT NULL
      GROUP BY e.customer_id,e.group_id,j.posted_at HAVING SUM(CASE e.side WHEN 'D' THEN e.amount_toman ELSE -e.amount_toman END)<>0`)
      .all(org) as (Balance & { day: string; groupId: number | null })[];
    const cashByDate = await db.prepare(`SELECT e.account_id AS account,j.bank_account_id AS bank,j.posted_at AS day,
      SUM(CASE e.side WHEN 'D' THEN e.amount_toman ELSE -e.amount_toman END)::float8 AS amount
      FROM ledger_entries e JOIN journals j ON j.id=e.journal_id JOIN accounts a ON a.id=e.account_id
      WHERE e.organization_id=? AND j.organization_id=e.organization_id AND j.source_type='OPENING' AND a.code IN ('1101','1102')
      GROUP BY e.account_id,j.bank_account_id,j.posted_at`).all(org) as (Cash & {day:string})[];
    const cashMap = new Map<string,Cash>();
    for (const item of cashByDate) {
      const key = `${item.account}:${item.bank??""}`;
      const prior = cashMap.get(key)?.amount ?? 0;
      cashMap.set(key,{account:item.account,bank:item.bank,amount:prior+item.amount});
    }
    const cash = [...cashMap.values()].filter(item => item.amount!==0);
    const accounts = await db.prepare("SELECT code,id FROM accounts WHERE code IN ('1201','3101')").all() as {code:string;id:number}[];
    const receivable = accounts.find(a => a.code === "1201");
    const offset = accounts.find(a => a.code === "3101");
    if (!receivable || !offset) throw new LaunchError("حساب‌های مانده آغاز دوره پیدا نشد");
    for (const customer of customers) {
      if (ledger.filter(l => l.customer === customer.customer).reduce((total,l) => total+l.amount,0) !== customer.amount) {
        throw new LaunchError("مانده مشتری با دفتر حسابداری تطبیق ندارد");
      }
    }
    const history = [...row.history,{ from:at, through:oldAt, customers, stock, cash, actor:by }];
    await db.prepare(`UPDATE launch_setups SET cutover_at = ?::timestamptz,extension_history=?::jsonb,revision=revision+1
      WHERE organization_id=? AND id=?::uuid`).run(at,JSON.stringify(history),org,setup);
    const movement = (s: Stock, date: string, amount: number) => ({
      facility_id:s.facility,product_id:s.product,batch_id:s.batch,base_qty:amount,kind:"ADJUSTMENT" as const,
      ref_type:"launch_opening",occurred_at:date,created_by:by,notes:"انتقال مانده به آغاز دوره قدیمی‌تر",
    });
    await recordMovementsTxn(db,org,[
      ...stockByDate.map(s => movement(s,s.day,-s.amount)),
      ...stock.map(s => movement(s,at,s.amount)),
    ]);
    async function journal(customer:number, groupId:number|null, day:string, amount:number) {
      if (!amount) return;
      await postJournal(db,{ organizationId:org,createdBy:by,sourceType:"OPENING",postedAt:day,
        memo:"انتقال مانده به آغاز دوره قدیمی‌تر",legs:[
          { accountId:receivable!.id,customerId:customer,groupId,side:amount>0?"D":"C",amountToman:Math.abs(amount) },
          { accountId:offset!.id,side:amount>0?"C":"D",amountToman:Math.abs(amount) },
        ] });
    }
    for (const item of ledger) await journal(item.customer,item.groupId,item.day,-item.amount);
    for (const customer of customers) {
      const group = await db.prepare("SELECT group_id FROM customers WHERE organization_id=? AND id=?").get(org,customer.customer) as {group_id:number|null};
      await journal(customer.customer,group.group_id,tehranTodayIso(new Date(at)),customer.amount);
    }
    for (const item of cashByDate) await cashJournal(org,by,item.account,item.bank,item.day,-item.amount);
    for (const item of cash) await cashJournal(org,by,item.account,item.bank,tehranTodayIso(new Date(at)),item.amount);
    // Extend the existing permission window without granting any new role.
    await db.prepare(`UPDATE organizations SET historical_entry_policy =
      jsonb_set(historical_entry_policy,'{from}',to_jsonb(?::text))
      WHERE id=? AND historical_entry_policy IS NOT NULL AND historical_entry_policy->>'from' IS NOT NULL
        AND historical_entry_policy->>'from' > ?`).run(tehranTodayIso(new Date(at)),org,tehranTodayIso(new Date(at)));
  });
}

export async function periodComparison(org:number,setup:string) {
  const db = getDb();
  const row = await db.prepare("SELECT extension_history AS history FROM launch_setups WHERE organization_id=? AND id=?::uuid")
    .get(org,setup) as {history:Extension[]} | undefined;
  const window = row?.history.find(item => !item.completedAt);
  if (!window) return null;
  const day = tehranTodayIso(new Date(window.through));
  const actualCustomers = await db.prepare(`SELECT e.customer_id AS customer,
      SUM(CASE e.side WHEN 'D' THEN e.amount_toman ELSE -e.amount_toman END)::float8 AS amount
      FROM ledger_entries e JOIN journals j ON j.id=e.journal_id JOIN accounts a ON a.id=e.account_id
      WHERE e.organization_id=? AND j.organization_id=e.organization_id AND a.code='1201'
      AND e.customer_id IS NOT NULL AND left(j.posted_at,10) < ? GROUP BY e.customer_id`).all(org,day) as Balance[];
  const actualStock = await db.prepare(`SELECT facility_id AS facility,product_id AS product,batch_id AS batch,
      SUM(base_qty)::float8 AS amount FROM stock_movements WHERE organization_id=?
      AND occurred_at::timestamptz < ?::timestamptz GROUP BY facility_id,product_id,batch_id`).all(org,window.through) as Stock[];
  const differences = [];
  const customerIds = new Set([...window.customers,...actualCustomers].map(item => item.customer));
  for (const id of customerIds) {
    const expected = window.customers.find(item => item.customer===id)?.amount ?? 0;
    const actual = actualCustomers.find(item => item.customer===id)?.amount ?? 0;
    if (expected!==actual) differences.push({kind:"customer",id:String(id),expected,actual});
  }
  const key = (s:Stock) => `${s.facility}:${s.product}:${s.batch??""}`;
  const stockKeys = new Set([...window.stock,...actualStock].map(key));
  for (const id of stockKeys) {
    const expected = window.stock.find(item => key(item)===id)?.amount ?? 0;
    const actual = actualStock.find(item => key(item)===id)?.amount ?? 0;
    if (Math.abs(expected-actual)>0.000001) differences.push({kind:"stock",id,expected,actual});
  }
  const actualCash = await db.prepare(`SELECT e.account_id AS account,j.bank_account_id AS bank,
      SUM(CASE e.side WHEN 'D' THEN e.amount_toman ELSE -e.amount_toman END)::float8 AS amount
      FROM ledger_entries e JOIN journals j ON j.id=e.journal_id JOIN accounts a ON a.id=e.account_id
      WHERE e.organization_id=? AND j.organization_id=e.organization_id
        AND a.code IN ('1101','1102') AND left(j.posted_at,10)<? GROUP BY e.account_id,j.bank_account_id`).all(org,day) as Cash[];
  const cashKey = (item:Cash) => `${item.account}:${item.bank??""}`;
  for (const id of new Set([...(window.cash??[]),...actualCash].map(cashKey))) {
    const expected = window.cash?.find(item => cashKey(item)===id)?.amount ?? 0;
    const actual = actualCash.find(item => cashKey(item)===id)?.amount ?? 0;
    if (expected!==actual) differences.push({kind:"cash",id,expected,actual});
  }
  return {from:window.from,through:window.through,differences};
}

export async function completeLaunchPeriod(org:number,setup:string) {
  const db = getDb();
  return db.tx(async () => {
    const row = await lockPeriod(org,setup);
    const comparison = await periodComparison(org,setup);
    if (!comparison) return;
    if (comparison.differences.length) throw new LaunchError("ابتدا اختلاف مانده‌ها و موجودی در آغاز دوره بعد را برطرف کنید");
    await reconcileOpeningCredit(org,setup,new Date(comparison.through).toISOString());
    const history = row.history.map(item => item.completedAt ? item : {...item,completedAt:new Date().toISOString()});
    await db.prepare("UPDATE launch_setups SET extension_history=?::jsonb WHERE organization_id=? AND id=?::uuid")
      .run(JSON.stringify(history),org,setup);
  });
}

async function cashJournal(org:number,by:number,account:number,bank:number|null,day:string,amount:number) {
  if (!amount) return;
  const db = getDb();
  const offset = await db.prepare("SELECT id FROM accounts WHERE code='3101'").get() as {id:number}|undefined;
  if (!offset) throw new LaunchError("حساب سرمایه اولیه پیدا نشد");
  await postJournal(db,{organizationId:org,createdBy:by,sourceType:"OPENING",postedAt:day,bankAccountId:bank,
    memo:"مانده آغاز دوره صندوق یا بانک",legs:[
      {accountId:account,side:amount>0?"D":"C",amountToman:Math.abs(amount)},
      {accountId:offset.id,side:amount>0?"C":"D",amountToman:Math.abs(amount)},
    ]});
}

export async function cashOpenings(org:number) {
  const db = getDb();
  const rows = await db.prepare(`SELECT a.id AS account,b.id AS bank,b.name AS label FROM bank_accounts b
      CROSS JOIN accounts a WHERE b.organization_id=? AND a.code='1102'
    UNION ALL SELECT id,NULL,name_fa FROM accounts WHERE code IN ('1101','1102') ORDER BY account,bank NULLS FIRST`).all(org) as unknown as {account:number;bank:number|null;label:string}[];
  const values = await db.prepare(`SELECT e.account_id AS account,j.bank_account_id AS bank,
      SUM(CASE e.side WHEN 'D' THEN e.amount_toman ELSE -e.amount_toman END)::float8 AS amount
      FROM ledger_entries e JOIN journals j ON j.id=e.journal_id JOIN accounts a ON a.id=e.account_id
      WHERE e.organization_id=? AND j.organization_id=e.organization_id AND j.source_type='OPENING'
        AND a.code IN ('1101','1102') GROUP BY e.account_id,j.bank_account_id`).all(org) as Cash[];
  return rows.map(row => ({...row,id:`${row.account}:${row.bank??""}`,
    amount:values.find(value => value.account===row.account && value.bank===row.bank)?.amount ?? 0}));
}

export async function setCashOpening(org:number,setup:string,by:number,key:string,amount:number) {
  const db = getDb();
  return db.tx(async () => {
    const row = await lockPeriod(org,setup);
    const target = (await cashOpenings(org)).find(item => item.id===key);
    if (!target || !Number.isSafeInteger(amount)) throw new LaunchError("حساب یا مبلغ معتبر نیست");
    const delta = amount-target.amount;
    if (!Number.isSafeInteger(delta)) throw new LaunchError("مبلغ معتبر نیست");
    await cashJournal(org,by,target.account,target.bank,tehranTodayIso(new Date(row.at)),delta);
  });
}

/** The previous opening credit may now be explained by actual receipts from the earlier period.
 * Transfer the already-applied slices without changing the order's paid amount or posting money twice. */
async function reconcileOpeningCredit(org:number,setup:string,through:string) {
  const db = getDb();
  const customers = await db.prepare(`SELECT c.id AS customer,GREATEST(0,SUM(a.amount_toman)-GREATEST(0,-c.opening_balance_toman))::float8 AS excess
    FROM launch_credit_allocations a JOIN customers c ON c.id=a.customer_id AND c.organization_id=a.organization_id
    JOIN orders o ON o.id=a.order_id AND o.organization_id=a.organization_id
    WHERE a.organization_id=? AND a.setup_id=?::uuid AND o.status IN ('DELIVERED','PARTIALLY_DELIVERED','CLOSED')
    GROUP BY c.id,c.opening_balance_toman HAVING SUM(a.amount_toman)>GREATEST(0,-c.opening_balance_toman)`)
    .all(org,setup) as {customer:number;excess:number}[];
  for (const customer of customers) {
    let excess = customer.excess;
    const allocations = await db.prepare(`SELECT a.order_id AS "order",a.amount_toman AS amount
      FROM launch_credit_allocations a JOIN orders o ON o.id=a.order_id AND o.organization_id=a.organization_id
      WHERE a.organization_id=? AND a.setup_id=?::uuid AND a.customer_id=?
        AND o.status IN ('DELIVERED','PARTIALLY_DELIVERED','CLOSED') ORDER BY o.order_date,o.id FOR UPDATE OF a`)
      .all(org,setup,customer.customer) as {order:number;amount:number}[];
    const receipts = await db.prepare(`SELECT a.id,a.payment_id AS payment,a.amount_toman AS amount,a.created_at AS created
      FROM payment_allocations a JOIN payments p ON p.id=a.payment_id
      WHERE p.organization_id=? AND p.customer_id=? AND p.voided_at IS NULL AND a.order_id IS NULL
        AND p.received_at::timestamptz<?::timestamptz ORDER BY p.received_at,a.id FOR UPDATE OF a`)
      .all(org,customer.customer,through) as {id:number;payment:number;amount:number;created:string}[];
    if (receipts.reduce((sum,item)=>sum+item.amount,0)<excess) {
      throw new LaunchError("برای اعتبار مصرف‌شده قبلی، رسیدهای تاریخی روی حساب کافی نیست");
    }
    for (const allocation of allocations) {
      if (!excess) break;
      const moved = Math.min(excess,allocation.amount);
      let remaining = moved;
      for (const receipt of receipts) {
        if (!remaining) break;
        const take = Math.min(receipt.amount,remaining);
        if (!take) continue;
        if (take===receipt.amount) {
          await db.prepare("UPDATE payment_allocations SET order_id=? WHERE id=?").run(allocation.order,receipt.id);
        } else {
          await db.prepare("UPDATE payment_allocations SET amount_toman=amount_toman-? WHERE id=?").run(take,receipt.id);
          await db.prepare("INSERT INTO payment_allocations(payment_id,order_id,amount_toman,created_at) VALUES (?,?,?,?)")
            .run(receipt.payment,allocation.order,take,receipt.created);
        }
        receipt.amount-=take;
        remaining-=take;
      }
      if (moved===allocation.amount) await db.prepare("DELETE FROM launch_credit_allocations WHERE organization_id=? AND setup_id=?::uuid AND order_id=?")
        .run(org,setup,allocation.order);
      else await db.prepare("UPDATE launch_credit_allocations SET amount_toman=amount_toman-? WHERE organization_id=? AND setup_id=?::uuid AND order_id=?")
        .run(moved,org,setup,allocation.order);
      await recomputeOrderPaymentTxn(db,org,allocation.order);
      excess-=moved;
    }
  }
}
