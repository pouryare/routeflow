import { isIsoDay } from "@/lib/inputChecks";

export class ToolInputError extends Error {}
export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ToolInputError("Expected an object.");
  return value as Record<string, unknown>;
}
export function text(value: unknown, label: string, max = 200) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) throw new ToolInputError(`Invalid ${label}.`);
  return value.trim();
}
export function id(value: unknown, label: string) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) throw new ToolInputError(`Invalid ${label}.`);
  return value;
}
export function day(value: unknown, label = "day") {
  if (!isIsoDay(value) || value.length !== 10 || !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 10) !== value) throw new ToolInputError(`Invalid ${label}. Use YYYY-MM-DD.`);
  return value;
}
export function toman(value: unknown, label: string) {
  const input = object(value);
  const money = input.amount;
  if (typeof money !== "number" || !Number.isSafeInteger(money) || !["rial", "toman"].includes(String(input.currency))) {
    throw new ToolInputError(`Specify the whole amount and its confirmed currency (rial or toman) for ${label}.`);
  }
  if (input.currency === "rial" && money % 10 !== 0) throw new ToolInputError(`${label} is fractional after conversion to toman.`);
  return { amount: money, currency: input.currency as "rial" | "toman", toman: input.currency === "rial" ? money / 10 : money };
}
