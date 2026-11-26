import type { FlowConfig, FlowContext, FlowOption } from "@/lib/crm/flows/types";
import { ROLE_LABEL, type Role } from "@/lib/roles";

import { hasAllGroups } from "@/lib/userGroups";

/** Creates accounts with generated credentials and role-specific group selection. */
type Vals = { values: Record<string, string> };

export const ASSIGNABLE_ROLES = (roles: readonly Role[]): Role[] => roles.filter((r) => r !== "platform_owner");

export function userAddFlow(roles: readonly Role[]): FlowConfig {
  return {
    id: "user_add",
    start: () => "role",
    budget: { common: 4, longest: 5 },
    steps: {
      role: {
        id: "role",
        kind: "choice",
        q: "این حساب برای چه نقشی است؟",
        options: ASSIGNABLE_ROLES(roles).map(
          (r): FlowOption => ({ id: r, label: ROLE_LABEL[r], put: { role: r }, next: hasAllGroups(r) ? "name" : r === "group_manager" ? "groups" : "group" }),
        ),
      },
      group: {
        id: "group",
        kind: "choice",
        q: "در کدام گروه کار می‌کند؟",
        options: (ctx): FlowOption[] => (ctx.lists?.group ?? []).map((g) => ({ id: `g${g.id}`, label: g.label, put: { group: String(g.id) }, next: "name" })),
      },
      groups: {
        id: "groups",
        kind: "multi",
        q: "مدیر فروش در کدام گروه‌ها کار می‌کند؟",
        minChoices: 1,
        choices: (ctx) => (ctx.lists?.group ?? []).map((g) => ({ id: String(g.id), label: g.label })),
        options: [{ id: "ok", label: "ادامه", next: "name" }],
      },
      name: {
        id: "name",
        kind: "input",
        q: "نام او چیست؟",
        input: { field: "display_name", placeholder: "نام و نام خانوادگی" },
        options: [{ id: "ok", label: "ادامه", tone: "rec", next: "phone" }],
      },
      phone: {
        id: "phone",
        kind: "choice",
        q: "شمارهٔ تماس را ثبت کنیم؟",
        options: [
          { id: "addphone", label: "بله، شماره را وارد می‌کنم", next: "phonenum" },
          { id: "nophone", label: "بدون شماره", save: true },
        ],
      },
      phonenum: {
        id: "phonenum",
        kind: "input",
        q: "شمارهٔ تماس",
        input: { field: "phone", placeholder: "۰۹۱۲…", ltr: true, shape: "phone" },
        options: [{ id: "ok", label: "ثبت حساب", tone: "rec", save: true }],
      },
    },
  };
}

/** The body POST /api/admin/users expects. */
export function userAddRequest(ctx: FlowContext, st: Vals) {
  return {
    username: ctx.vars.username,
    password: ctx.vars.password,
    display_name: (st.values.display_name ?? "").trim(),
    role: st.values.role,
    ...(st.values.groups ? { group_ids: st.values.groups.split(",").map(Number) } : {}),
    group_id: st.values.group ? Number(st.values.group) : null,
    staff_code: null,
    phone: st.values.phone ? st.values.phone.trim() : null,
  };
}

/** What the new person is told: enough to sign in, nothing else. */
export function credentialsMessage(name: string, username: string, password: string): string {
  return `${name}\nنام کاربری: ${username}\nرمز عبور: ${password}`;
}

export function userAddChips(ctx: FlowContext, st: Vals): string[] {
  const role = st.values.role as Role;
  const ids = (st.values.groups ?? st.values.group ?? "").split(",");
  const groups = (ctx.lists?.group ?? []).filter((g) => ids.includes(String(g.id))).map((g) => g.label);
  return [(st.values.display_name ?? "").trim(), ROLE_LABEL[role] ?? "نامشخص", ...(hasAllGroups(role) ? ["همه گروه‌ها"] : groups)];
}
