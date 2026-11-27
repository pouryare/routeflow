"use client";

import Link from "next/link";
import { Button } from "@heroui/react";
import Avatar from "@/components/meridian/Avatar";
import { Icon } from "@/components/meridian/Icon";
import { faNum } from "@/lib/format";
import { ROLE_LABEL, type Role } from "@/lib/roles";
import { allowsMultipleGroups, hasAllGroups, userGroupIds } from "@/lib/userGroups";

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

export default function RoleHierarchy({ users, groups, returnQuery, onFilter }: {
  users: { id: number; roles: Role[]; display_name: string; avatar_url: string | null; active?: number; direct_manager_id?: number | null; group_id: number | null; additional_group_ids: number[] }[];
  groups: { id: number; name: string; active?: number }[];
  returnQuery: string;
  onFilter: (role: Role) => void;
}) {
  const usersById = new Map(users.map((user) => [user.id, user]));
  const groupsById = new Map(groups.map((group) => [group.id, group]));

  function renderNode({ role, children }: RoleNode) {
    const members = users.filter((user) => user.roles.includes(role));
    const companyWide = hasAllGroups(role);
    const groupsFor = (user: typeof members[number]) => {
      const ids = userGroupIds(user);
      return allowsMultipleGroups(role) ? ids : ids.slice(0, 1);
    };
    const groupCount = new Set(members.flatMap(groupsFor).filter((id) => groupsById.has(id))).size;
    const summary = companyWide ? "همه گروه‌ها" : groupCount ? `${faNum(groupCount)} گروه` : "بدون گروه";
    return (
      <li key={role} className="role-chart__node">
        <div className="role-chart__card min-w-0 rounded-lg border border-border bg-surface p-2">
          <div className="px-2 py-2">
            <h3 className="break-words font-medium">{ROLE_LABEL[role]}</h3>
            <p className="text-xs text-text-muted">{faNum(members.length)} حساب · {summary}</p>
            {companyWide && members.length > 0 && groups.length > 0 && <details className="mt-1 text-xs text-text-muted">
              <summary className="min-h-11 cursor-pointer py-2">فهرست گروه‌ها ({faNum(groups.length)})</summary>
              <ul className="flex flex-wrap gap-1">
                {groups.map((group) => <li key={group.id} className="rounded border border-border px-1.5">
                  {group.name}{group.active === 0 ? " · غیرفعال" : ""}
                </li>)}
              </ul>
            </details>}
          </div>
          {members.length > 0 && <div className="border-t border-border px-2 pt-2">
            <ul className="space-y-2 text-sm">
              {members.map((user) => {
                const manager = user.direct_manager_id ? usersById.get(user.direct_manager_id) : undefined;
                const memberships = groupsFor(user).flatMap((id) => {
                  const group = groupsById.get(id);
                  return group ? [group] : [];
                });
                return (
                  <li key={user.id} className="flex min-w-0 items-center gap-2">
                  <div className="min-w-0 break-words">
                    <Link className="flex min-h-11 items-center gap-2" href={`/people/users/${user.id}?back=${encodeURIComponent(returnQuery)}&source=chart`}>
                      <Avatar userId={user.id} name={user.display_name} src={user.avatar_url} />
                      <span>{user.display_name}{user.active === 0 && <small className="block text-text-muted">حساب غیرفعال</small>}</span>
                    </Link>
                    {manager && <small className="block text-text-muted">مدیر مستقیم: {manager.display_name}</small>}
                    {companyWide || memberships.length === 0 ? (
                      <small className="block text-text-muted">{companyWide ? "همه گروه‌ها" : "بدون گروه"}</small>
                    ) : (
                      <ul className="mt-1 flex flex-wrap gap-1" aria-label={`گروه‌های ${user.display_name}`}>
                        {memberships.map((group) => (
                          <li key={group.id} className="rounded border border-border px-1.5 text-xs text-text-muted">
                            {group.name}{memberships.length > 1 && group.id === user.group_id ? " · اصلی" : ""}
                            {group.active === 0 ? " · غیرفعال" : ""}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </li>
                );
              })}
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
      <ul className="role-chart" dir="rtl">
        {users.some((user) => user.roles.includes("platform_owner")) && renderNode({ role: "platform_owner" })}
        {renderNode(hierarchy)}
      </ul>
    </section>
  );
}
