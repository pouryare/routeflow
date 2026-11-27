import { isVanRole, ROLES, type Role } from "@/lib/roles";

export function hasAllGroups(role: Role): boolean {
  return role === "owner" || role === "rep_manager" || role === "platform_owner" || role === "shareholder" || role === "accountant";
}

export function allowsMultipleGroups(role: Role): boolean {
  return role === "group_manager" || isVanRole(role);
}

export function userGroupIds(user: { group_id: number | null; additional_group_ids?: (number | string)[] }): number[] {
  return [...new Set([user.group_id, ...(user.additional_group_ids ?? []).map(Number)].filter(
    (id): id is number => id !== null && Number.isSafeInteger(id) && id > 0,
  ))];
}

export function validGroupIds(value: unknown): number[] | null {
  if (!Array.isArray(value) || !value.every((id) => Number.isSafeInteger(id) && id > 0)) return null;
  return [...new Set<number>(value)];
}

/** Group assignments are shared by the roles that use them. Company-wide roles
 *  still see the entire company when active. */
export function groupAssignmentRole(roles: Role[]): Role {
  if (roles.includes("group_manager")) return "group_manager";
  return roles.find(allowsMultipleGroups) ?? roles.find((role) => !hasAllGroups(role)) ?? roles[0];
}

export function validUserRoles(value: unknown): Role[] | null {
  if (!Array.isArray(value) || !value.length || !value.every((role) => ROLES.includes(role))) return null;
  return [...new Set<Role>(value)];
}

export function primaryUserRole(roles: Role[], current?: Role): Role {
  // Owner lookups and impersonation rely on owners having this primary role.
  if (roles.includes("owner")) return "owner";
  return current && roles.includes(current) ? current : roles[0];
}
