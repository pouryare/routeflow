import { describe, expect, it } from "vitest";
import { allowsHistoricalEntry, DEFAULT_HISTORICAL_ENTRY_POLICY, parseHistoricalEntryPolicy, validHistoricalDay } from "@/lib/historicalEntry";

describe("historical entry policy", () => {
  it("requires a company opt-in, an authorized role and an in-range date", () => {
    const policy = parseHistoricalEntryPolicy({
      enabled: true, roles: ["accountant"], from: "2026-01-01", through: "2026-02-28",
    })!;
    expect(allowsHistoricalEntry(DEFAULT_HISTORICAL_ENTRY_POLICY, "owner")).toBe(false);
    expect(allowsHistoricalEntry(policy, "owner", "2026-02-28")).toBe(false);
    expect(allowsHistoricalEntry(policy, "accountant", "2026-01-01")).toBe(true);
    expect(allowsHistoricalEntry(policy, "accountant", "2026-02-28")).toBe(true);
    expect(allowsHistoricalEntry(policy, "accountant", "2026-03-01")).toBe(false);
  });

  it("rejects malformed or inverted dates and unknown roles", () => {
    const policy = { enabled: true, roles: ["owner"], from: null, through: "2026-03-01" };
    expect(parseHistoricalEntryPolicy({ ...policy, from: "2026-03-02" })).toBeNull();
    expect(parseHistoricalEntryPolicy({ ...policy, from: "2026-02-30" })).toBeNull();
    expect(parseHistoricalEntryPolicy({ ...policy, roles: ["shareholder"] })).toBeNull();
    expect(validHistoricalDay("2026-02-28T00:00:00Z", "2026-03-01")).toBe(false);
    expect(validHistoricalDay("2026-03-01", "2026-03-01")).toBe(false);
    expect(validHistoricalDay("2026-02-28", "2026-03-01")).toBe(true);
  });
});
