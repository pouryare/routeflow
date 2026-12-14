import type { Role } from "@/lib/roles";

export const DEFAULT_INTEGRATION_KEY_DAYS = 30;
export const MAX_INTEGRATION_KEY_DAYS = 365;

export const INTEGRATION_ROLES: Role[] = ["owner", "group_manager", "rep_manager", "phone_sales"];
export const INTEGRATION_SCOPES = {
  "customers:read": "جست‌وجوی مشتریان",
  "orders:read": "مشاهدهٔ سفارش و تحویل",
  "finance:reconcile": "تطبیق حساب مشتریان",
  "operations:read": "مشاهدهٔ موجودی و نرخ‌ها",
  "payroll:read": "مشاهدهٔ سوابق و پورسانت",
  "drafts:sales": "پیشنهاد مخاطب و سفارش",
  "history:proposals": "پیشنهاد اصلاح تاریخی",
  "history:notes": "ثبت یادداشت تاریخی",
  "history:sales-preview": "پیش‌نمایش فروش تاریخی",
} as const;
export type IntegrationScope = keyof typeof INTEGRATION_SCOPES;

export function integrationScopesFor(role: Role): IntegrationScope[] {
  if (!INTEGRATION_ROLES.includes(role)) return [];
  return role === "owner"
    ? ["customers:read", "orders:read", "finance:reconcile", "operations:read", "payroll:read", "drafts:sales", "history:proposals", "history:notes", "history:sales-preview"]
    : ["customers:read", "orders:read", "drafts:sales", "history:notes"];
}
