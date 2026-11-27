"use client";

import { Button } from "@heroui/react";
import Avatar from "@/components/meridian/Avatar";
import { Icon } from "@/components/meridian/Icon";
import { faNum } from "@/lib/format";
import { ROLE_LABEL, type Role } from "@/lib/roles";
import { hasAllGroups } from "@/lib/userGroups";

interface RoleNode {
  role: Role;
  children?: RoleNode[];
}

const hierarchy: RoleNode = {
  role: "owner",
  children: [
    { role: "rep_manager", children: [
      { role: "group_manager", children: [
        { role: "phone_sales" },
        { role: "field_rep" },
        { role: "delivery_driver" },
      ] },
    ] },
    { role: "accountant" },
    { role: "shareholder" },
  ],
};

export default function RoleHierarchy({ users, groups, onFilter }: {
  users: { id: number; roles: Role[]; display_name: string; avatar_url: string | null; group_id: number | null; additional_group_ids: number[] }[];
  groups: { id: number; name: string }[];
  onFilter: (role: Role) => void;
}) {
  function renderNode({ role, children }: RoleNode) {
    const members = users.filter((user) => user.roles.includes(role));
    const groupNames = (members: typeof users) => {
      const ids = new Set(members.flatMap((user) => [user.group_id, ...(role === "group_manager" ? user.additional_group_ids : [])]));
      return groups.filter((group) => ids.has(group.id)).map((group) => group.name);
    };
    const names = groupNames(members);
    const summary = hasAllGroups(role) ? "همه گروه‌ها" : names.length ? `${faNum(names.length)} گروه` : "بدون گروه";
    return (
      <li key={role} className="role-chart__node">
        <div className="role-chart__card min-w-0 rounded-lg border border-border bg-surface p-2">
          <div className="px-2 py-2">
            <h3 className="break-words font-medium">{ROLE_LABEL[role]}</h3>
            <p className="text-xs text-text-muted">{faNum(members.length)} حساب · {summary}</p>
          </div>
          {members.length > 0 && <div className="border-t border-border px-2 pt-2">
            <ul className="space-y-2 text-sm">
              {members.map((user) => <li key={user.id} className="flex min-w-0 items-center gap-2">
                <Avatar userId={user.id} name={user.display_name} src={user.avatar_url} />
                <div className="min-w-0 break-words">
                  <span className="block">{user.display_name}</span>
                  {!hasAllGroups(role) && <small className="block text-text-muted">{groupNames([user]).join("، ") || "بدون گروه"}</small>}
                </div>
              </li>)}
            </ul>
            <Button variant="ghost" size="sm" className="touch mt-1 h-auto min-h-11 max-w-full whitespace-normal px-2 text-accent"
              aria-label={`نمایش حساب‌های ${ROLE_LABEL[role]}`} onPress={() => onFilter(role)}>
              <Icon name="users" size="sm" />
              نمایش در حساب‌ها
            </Button>
          </div>}
        </div>
        {children && <ul className="role-chart__branches">{children.map(renderNode)}</ul>}
      </li>
    );
  }

  return (
    <section aria-labelledby="role-chart-title" className="rounded-lg border border-border bg-surface p-4" data-tour="admin-role-chart">
      <h2 id="role-chart-title" className="sechead__title mb-3">سلسله‌مراتب نقش‌ها</h2>
      <ul className="role-chart" dir="rtl">{renderNode(hierarchy)}</ul>
    </section>
  );
}
