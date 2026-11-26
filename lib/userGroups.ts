import type { Role } from "@/lib/roles";

export function hasAllGroups(role: Role): boolean {
  return role === "owner" || role === "rep_manager" || role === "platform_owner";
}

export function validGroupIds(value: unknown): number[] | null {
  if (!Array.isArray(value) || !value.every((id) => Number.isSafeInteger(id) && id > 0)) return null;
  return [...new Set<number>(value)];
}
