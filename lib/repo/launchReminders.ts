import { getDb } from "@/lib/db";
import { tehranTodayIso } from "@/lib/jalali";
import { weekStart } from "@/lib/launch/reconciliation";
import { launchSetup } from "@/lib/repo/launchSetup";
import { setPref } from "@/lib/repo/notifications";

const CODE = "launch.reconciliation";

type Preferences = { dailyTime:string | null; weeklyTime:string | null; weeklyDay:number | null; push:boolean };

export async function launchReminderPreferences(org:number,user:number): Promise<Preferences> {
  return await getDb().prepare(`SELECT daily_time AS "dailyTime",weekly_time AS "weeklyTime",weekly_day AS "weeklyDay",push_enabled AS push
    FROM launch_reconciliation_preferences WHERE organization_id = ? AND user_id = ?`).get(org,user) as Preferences | undefined
    ?? { dailyTime:null, weeklyTime:null, weeklyDay:null, push:false };
}

export async function saveLaunchReminderPreferences(org:number,user:number,prefs:Preferences) {
  const db = getDb();
  await db.tx(async () => {
    await db.prepare(`
      INSERT INTO launch_reconciliation_preferences (organization_id,user_id,daily_time,weekly_day,weekly_time,push_enabled)
      VALUES (?,?,?,?,?,?)
      ON CONFLICT (organization_id,user_id) DO UPDATE SET
        daily_time=excluded.daily_time,weekly_day=excluded.weekly_day,weekly_time=excluded.weekly_time,push_enabled=excluded.push_enabled
    `).run(org,user,prefs.dailyTime,prefs.weeklyDay,prefs.weeklyTime,prefs.push);
    await setPref(user,CODE,"push",prefs.push);
  });
}

export async function queueLaunchReminders(org:number,now = new Date()) {
  const setup = await launchSetup(org);
  if (!setup?.activatedAt) return;
  const day = tehranTodayIso(now);
  const begin = weekStart(day);
  const hhmm = now.toLocaleTimeString("en-GB",{ hour12:false,timeZone:"Asia/Tehran" }).slice(0,5);
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  const db = getDb();
  const settings = await db.prepare(`
    SELECT p.user_id AS user,p.daily_time AS "dailyTime",p.weekly_day AS "weeklyDay",p.weekly_time AS "weeklyTime"
    FROM launch_reconciliation_preferences p JOIN users u ON u.organization_id = p.organization_id AND u.id = p.user_id
    WHERE p.organization_id = ? AND u.active = 1 AND u.role = 'owner'
  `).all(org) as (Omit<Preferences,"push"> & {user:number})[];
  for (const pref of settings) {
    const due = [
      ...(pref.dailyTime && hhmm >= pref.dailyTime ? [{ period:"day", from:day,title:"تطبیق روزانه آماده ثبت است" }] : []),
      ...(pref.weeklyDay === weekday && pref.weeklyTime && hhmm >= pref.weeklyTime ? [{ period:"week",from:begin,title:"تطبیق هفتگی را بررسی کنید" }] : []),
    ];
    for (const item of due) {
      const matched = await db.prepare(`
        SELECT 1 FROM launch_comparisons WHERE organization_id = ? AND setup_id = ?::uuid AND period = ?
          AND business_day BETWEEN ?::date AND ?::date GROUP BY business_day HAVING count(DISTINCT metric) >= ?
      `).get(org,setup.id,item.period,item.from,day,item.period === "day" ? 3 : 4);
      if (matched) continue;
      const key = `${CODE}:${item.period}:${item.from}`;
      await db.tx(async () => {
        await db.prepare("SELECT pg_advisory_xact_lock(hashtext(?),hashtext(?))").get(`launch-reminder:${pref.user}`,key);
        await db.prepare(`
          INSERT INTO notifications (organization_id,user_id,type_code,title_fa,body_fa,group_key,priority,created_at)
          SELECT ?,?,?,?,'ارقام را با دفتر موازی و شمارش انبار ببینید.',?,'NORMAL',?
          WHERE NOT EXISTS (SELECT 1 FROM notifications WHERE organization_id = ? AND user_id = ? AND group_key = ?)
        `).run(org,pref.user,CODE,item.title,key,now.toISOString(),org,pref.user,key);
      });
    }
  }
}
