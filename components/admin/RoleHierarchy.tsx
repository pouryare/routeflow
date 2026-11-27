"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { Button } from "@heroui/react";
import Avatar from "@/components/meridian/Avatar";
import { Icon } from "@/components/meridian/Icon";
import { faNum } from "@/lib/format";
import { ROLE_LABEL, ROLES, type Role } from "@/lib/roles";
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

type ChartUser = {
  id: number;
  roles: Role[];
  display_name: string;
  avatar_url: string | null;
  active?: number;
  direct_manager_id?: number | null;
  group_id: number | null;
  additional_group_ids: number[];
};
type ChartGroup = { id: number; name: string; active?: number };
type MemberRenderer = (user: ChartUser, context: string, caption?: string) => React.ReactNode;

function groupsForRole(user: ChartUser, role: Role) {
  if (hasAllGroups(role)) return [];
  return allowsMultipleGroups(role) ? userGroupIds(user) : userGroupIds(user).slice(0, 1);
}

function ProfileLink({ user, returnQuery }: { user: ChartUser; returnQuery: string }) {
  return (
    <Link className="flex min-h-11 min-w-0 items-center gap-2 break-words" href={`/people/users/${user.id}?back=${encodeURIComponent(returnQuery)}&source=chart`}>
      <Avatar userId={user.id} name={user.display_name} src={user.avatar_url} />
      <span className="min-w-0">{user.display_name}{user.active === 0 && <small className="block text-text-muted">حساب غیرفعال</small>}</span>
    </Link>
  );
}

function ReportingLine({ user, manager, returnQuery }: { user: ChartUser; manager: ChartUser; returnQuery: string }) {
  return (
    <figure className="my-1 rounded border border-accent p-2" aria-label={`گزارش‌دهی ${user.display_name} به ${manager.display_name}`}>
      <figcaption className="text-xs font-medium text-accent">مدیر مستقیم</figcaption>
      <div className="chart-report-pair">
        <ProfileLink user={manager} returnQuery={returnQuery} />
        <div className="chart-report-line">
          <ProfileLink user={user} returnQuery={returnQuery} />
        </div>
      </div>
    </figure>
  );
}

function GroupView({ users, groups, renderMember }: { users: ChartUser[]; groups: ChartGroup[]; renderMember: MemberRenderer }) {
  const byGroup = new Map<number, Map<Role, ChartUser[]>>(groups.map(({ id }) => [id, new Map()]));
  const global = users.filter((user) => user.roles.some(hasAllGroups));
  const unassigned = new Map<Role, ChartUser[]>();
  for (const user of users) {
    for (const role of user.roles) {
      if (hasAllGroups(role)) continue;
      const groupRoles = groupsForRole(user, role).flatMap((id) => {
        const roles = byGroup.get(id);
        return roles ? [roles] : [];
      });
      const buckets = groupRoles.length ? groupRoles : [unassigned];
      for (const bucket of buckets) {
        const members = bucket.get(role);
        if (members) members.push(user);
        else bucket.set(role, [user]);
      }
    }
  }

  return (
    <div>
      {global.length > 0 && <details className="mx-auto w-full max-w-md rounded-lg border border-border p-3">
        <summary className="min-h-11 cursor-pointer break-words font-medium">
          همهٔ گروه‌ها <span className="ms-2 text-xs font-normal text-text-muted">{faNum(global.length)} همکار</span>
        </summary>
        <ul className="mt-2 space-y-1">
          {global.map((user) => <li key={user.id}>
            {renderMember(user, `global:${user.id}`, user.roles.filter(hasAllGroups).map((role) => ROLE_LABEL[role]).join("، "))}
          </li>)}
        </ul>
      </details>}
      {(groups.length > 0 || unassigned.size > 0) && (
        <div className="chart-group-viewport">
          <ul aria-label="گروه‌های سازمان" className="chart-group-row">
            {groups.map((group) => <li key={group.id}>
              <GroupBranch title={group.name} roles={byGroup.get(group.id)!} renderMember={renderMember} branch={`group:${group.id}`} group={group} />
            </li>)}
            {unassigned.size > 0 && <li>
              <GroupBranch title="بدون گروه" roles={unassigned} renderMember={renderMember} branch="unassigned" />
            </li>}
          </ul>
        </div>
      )}
      {!groups.length && <p className="mt-2 text-sm text-text-muted">هنوز گروهی تعریف نشده است.</p>}
    </div>
  );
}

function GroupBranch({ title, roles, renderMember, branch, group }: {
  title: string;
  roles: Map<Role, ChartUser[]>;
  renderMember: MemberRenderer;
  branch: string;
  group?: ChartGroup;
}) {
  const members = new Set([...roles.values()].flatMap((members) => members.map(({ id }) => id)));
  const managers = (roles.get("group_manager") ?? []).filter((user) => user.active !== 0);
  return (
    <details className="min-w-0 rounded-lg border border-border bg-surface p-3">
      <summary className="min-h-11 cursor-pointer break-words">
        <span className="font-medium">{title}</span>
        <span className="ms-2 text-xs text-text-muted">{faNum(members.size)} همکار{group?.active === 0 ? " · غیرفعال" : ""}</span>
        {group && <span className="block pt-1 text-xs text-text-muted">
          {managers.length ? `مدیران: ${managers.map(({ display_name }) => display_name).join("، ")}` : "مدیر فعال تعیین نشده است"}
        </span>}
      </summary>
      {roles.size ? <ul className="chart-group-branches chart-group-roles">
        {ROLES.map((role) => {
          const people = roles.get(role);
          if (!people) return null;
          return (
            <li key={role} className="chart-group-role">
              <h4 className="text-sm font-medium">{ROLE_LABEL[role]}</h4>
              <ul className="chart-group-branches chart-group-members">
                {people.map((user) => (
                  <li key={user.id}>
                    {renderMember(user, `${branch}:${role}:${user.id}`, group ? (user.group_id === group.id ? "گروه اصلی" : "گروه اضافی") : undefined)}
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul> : <p className="mt-2 text-sm text-text-muted">هنوز همکار ثبت‌شده‌ای در این گروه نیست.</p>}
    </details>
  );
}

export default function RoleHierarchy({ users, groups, returnQuery, onFilter }: {
  users: ChartUser[];
  groups: ChartGroup[];
  returnQuery: string;
  onFilter: (role: Role) => void;
}) {
  const [view, setView] = useState<"groups" | "roles">("groups");
  const [selected, setSelected] = useState<string>();
  const controlId = useId();
  const usersById = new Map(users.map((user) => [user.id, user]));
  const groupsById = new Map(groups.map((group) => [group.id, group]));

  function renderMember(user: ChartUser, context: string, caption?: string) {
    const manager = user.direct_manager_id == null ? undefined : usersById.get(user.direct_manager_id);
    const expanded = selected === context;
    return <>
      <div className="flex flex-wrap items-center gap-x-3">
        <ProfileLink user={user} returnQuery={returnQuery} />
        {manager && <Button variant="ghost" size="sm" className="touch min-h-11 whitespace-normal text-accent"
          aria-expanded={expanded} aria-label={`رابطهٔ مدیر مستقیم ${user.display_name}`}
          onPress={() => setSelected(expanded ? undefined : context)}>
          مدیر مستقیم
        </Button>}
      </div>
      {caption && <p className="text-xs text-text-muted">{caption}</p>}
      {manager && expanded && <ReportingLine {...{ user, manager, returnQuery }} />}
    </>;
  }

  function renderNode({ role, children }: RoleNode) {
    const members = users.filter((user) => user.roles.includes(role));
    const companyWide = hasAllGroups(role);
    const groupsFor = (user: ChartUser) => groupsForRole(user, role);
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
                const memberships = groupsFor(user).flatMap((id) => {
                  const group = groupsById.get(id);
                  return group ? [group] : [];
                });
                return (
                  <li key={user.id} className="min-w-0">
                  <div className="min-w-0 break-words">
                    {renderMember(user, `role:${role}:${user.id}`)}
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
      <h2 id="role-chart-title" className="sechead__title mb-3">چارت سازمانی</h2>
      <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="نمای چارت">
        <Button size="sm" variant={view === "groups" ? "primary" : "secondary"} className="touch min-h-11"
          data-tour="admin-chart-groups" aria-pressed={view === "groups"} aria-controls={controlId} onPress={() => setView("groups")}>
          بر اساس گروه
        </Button>
        <Button size="sm" variant={view === "roles" ? "primary" : "secondary"} className="touch min-h-11"
          aria-pressed={view === "roles"} aria-controls={controlId} onPress={() => setView("roles")}>
          بر اساس نقش
        </Button>
      </div>
      <div id={controlId}>
        {view === "groups" ? <GroupView {...{ users, groups, renderMember }} /> : (
          <ul className="role-chart" dir="rtl">
            {users.some((user) => user.roles.includes("platform_owner")) && renderNode({ role: "platform_owner" })}
            {renderNode(hierarchy)}
          </ul>
        )}
      </div>
    </section>
  );
}
