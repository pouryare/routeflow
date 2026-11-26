"use client";

import { Button } from "@heroui/react";
import { useState } from "react";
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
  users: { id: number; role: Role; display_name: string; group_id: number | null; additional_group_ids: number[] }[];
  groups: { id: number; name: string }[];
  onFilter: (role: Role) => void;
}) {
  const [expanded, setExpanded] = useState<Role | null>(null);

  function renderNode({ role, children }: RoleNode) {
    const members = users.filter((user) => user.role === role);
    const groupNames = (members: typeof users) => {
      const ids = new Set(members.flatMap((user) => [user.group_id, ...(user.additional_group_ids ?? [])]));
      return groups.filter((group) => ids.has(group.id)).map((group) => group.name);
    };
    const names = groupNames(members);
    const summary = hasAllGroups(role) ? "همه گروه‌ها" : names.length ? `${faNum(names.length)} گروه` : "بدون گروه";
    const open = expanded === role;
    return (
      <li key={role} className="role-chart__node">
        <div className="role-chart__card min-w-0 rounded-lg border border-border bg-surface p-2">
          <Button variant="ghost" className="touch flex h-auto min-h-11 w-full min-w-0 justify-between whitespace-normal px-2 py-2 text-start"
            aria-expanded={open} aria-controls={open ? `role-details-${role}` : undefined}
            onPress={() => setExpanded(open ? null : role)}>
            <span className="min-w-0">
              <span className="block font-medium">{ROLE_LABEL[role]}</span>
              <span className="block text-xs text-text-muted">{faNum(members.length)} حساب · {summary}</span>
            </span>
            <Icon name="chevron-down" className={open ? "rotate-180" : undefined} size="sm" />
          </Button>
          {open && <div id={`role-details-${role}`} className="border-t border-border px-2 pt-2">
            {members.length ? <ul className="space-y-2 text-sm">
              {members.map((user) => <li key={user.id} className="break-words">
                {user.display_name}
                {!hasAllGroups(role) && <small className="block text-text-muted">{groupNames([user]).join("، ") || "بدون گروه"}</small>}
              </li>)}
            </ul> : <p className="text-sm text-text-muted">حسابی برای این نقش ثبت نشده است.</p>}
            <Button variant="ghost" size="sm" className="touch mt-1 min-h-11 px-2 text-accent" onPress={() => onFilter(role)}>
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
