import { getDb } from "@/lib/db";
import { crmFilter, type Session } from "@/lib/session";
import { nextOpenAt, parseHours } from "@/lib/crm/hours";
import { createTask } from "@/lib/repo/tasks";
import { CrmError } from "./write";

interface FollowUpCandidate {
  id: number; group_id: number | null; owner_user_id: number | null;
  working_hours_json: string | null; has_task: boolean;
}

export async function scheduleFollowUps(session: Session, ids: number[], due: string, preview: boolean, expected?: number[]) {
  const db = getDb();
  const selected = [...new Set(ids)].sort((a, b) => a - b);
  return db.tx(async () => {
    const scope = crmFilter(session, "c");
    const rows = await db.prepare(`SELECT c.id, c.group_id, c.owner_user_id, c.working_hours_json,
      EXISTS (SELECT 1 FROM tasks t WHERE t.organization_id = c.organization_id AND t.status = 'open'
        AND (t.id = c.next_task_id OR (t.entity_type = 'customer' AND t.entity_id = c.id AND t.kind = 'call'))) AS has_task
      FROM customers c WHERE c.id = ANY(?::bigint[]) AND c.organization_id = ?
        AND c.merged_into_id IS NULL AND c.closed_at IS NULL${scope.sql}
      ORDER BY c.id ${preview ? "" : "FOR UPDATE OF c"}`).all(`{${selected.join(",")}}`, session.organizationId, ...scope.params) as unknown as FollowUpCandidate[];
    const ready = rows.filter((row) => !row.has_task);
    const eligible = ready.map((row) => Number(row.id));
    const result = { eligible, alreadyScheduled: rows.length - ready.length, unavailable: selected.length - rows.length };
    if (preview) return result;
    if (eligible.length !== expected?.length || eligible.some((id, index) => id !== expected[index])) {
      throw new CrmError(409, "فهرست تغییر کرده است؛ پیش‌نمایش را دوباره بررسی کنید");
    }
    for (const row of ready) {
      const id = await createTask(session.organizationId, {
        assignee_user_id: row.owner_user_id ?? session.user.id,
        group_id: row.group_id, title: "پیگیری مشتری", kind: "call", entity_type: "customer",
        entity_id: row.id, due_at: nextOpenAt(parseHours(row.working_hours_json), due), created_by: session.user.id,
      });
      await db.prepare("UPDATE customers SET next_task_id = ? WHERE id = ? AND organization_id = ?").run(id, row.id, session.organizationId);
    }
    return result;
  });
}
