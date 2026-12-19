import type { Role } from "@/lib/roles";

export const DEFAULT_INTEGRATION_KEY_DAYS = 30;
export const MAX_INTEGRATION_KEY_DAYS = 365;

export const PERMANENT_DELETE_SCOPE = "records:purge" as const;

export const INTEGRATION_ROLES: Role[] = ["owner", "group_manager", "rep_manager", "phone_sales"];
export const INTEGRATION_SCOPES = {
  "customers:write": "ثبت و مدیریت مشتریان",
  "orders:write": "ثبت و تغییر سفارش‌ها",
  "delivery:manage": "مدیریت مسیرها و تحویل",
  "catalogue:write": "مدیریت کالا، قیمت و تأمین‌کننده",
  "inventory:write": "ثبت خرید و تغییرات موجودی",
  "finance:write": "ثبت و اصلاح عملیات مالی",
  "payroll:write": "مدیریت سوابق و پورسانت",
  "reports:read": "مشاهده و دریافت گزارش‌ها",
  "keys:manage": "مدیریت کلیدهای API خودم",
  "company:manage": "مدیریت تنظیمات و کاربران شرکت",
  "approvals:decide": "تأیید پیشنهادهای ثبت و اصلاح",
  "events:write": "مدیریت وب‌هوک‌ها",
  "events:read": "خواندن رویدادهای شرکت",
  [PERMANENT_DELETE_SCOPE]: "حذف همیشگی رکوردها",
  "launch:read": "مشاهده آماده‌سازی و تطبیق دوره",
  "launch:prepare": "آماده‌سازی مانده و مدارک دوره",
  "customers:read": "جستجوی مشتریان",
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
  if (role === "owner") return Object.keys(INTEGRATION_SCOPES) as IntegrationScope[];
  return ["keys:manage", "customers:read", "customers:write", "orders:read", "orders:write", "drafts:sales", "history:notes"];
}

export function mcpScopesFor(role: Role) {
  const scopes = integrationScopesFor(role);
  return scopes.filter(scope => MCP_SCOPES.includes(scope));
}

export const MCP_SCOPES: IntegrationScope[] = [
  "launch:read", "launch:prepare",
  "customers:read", "orders:read", "finance:reconcile", "operations:read", "payroll:read",
  "drafts:sales", "history:proposals", "history:notes", "history:sales-preview",
];
