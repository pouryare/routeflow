import { describe, expect, it } from "vitest";
import { customersInRadius, recencyBucket } from "@/lib/geo";

const CENTER = { lat: 35.6892, lng: 51.389 };

describe("customersInRadius", () => {
  const near = { id: 1, lat: 35.6892, lng: 51.389 };
  const approx1km = { id: 2, lat: 35.6982, lng: 51.389 }; // ~1.0 km north
  const far = { id: 3, lat: 35.8, lng: 51.389 }; // ~12 km north
  const noCoords = { id: 4, lat: null as number | null, lng: null as number | null };

  it("includes customers inside the radius and excludes the rest", () => {
    expect(customersInRadius([near, approx1km, far, noCoords], CENTER, 2).map((c) => c.id)).toEqual([1, 2]);
  });

  it("excludes a customer just outside the boundary", () => {
    expect(customersInRadius([approx1km], CENTER, 0.5)).toEqual([]);
    expect(customersInRadius([approx1km], CENTER, 1.5).map((c) => c.id)).toEqual([2]);
  });

  it("a non-positive radius matches nobody", () => {
    expect(customersInRadius([near], CENTER, 0)).toEqual([]);
  });
});

describe("recencyBucket", () => {
  const now = "2026-12-08T12:00:00Z";

  it("buckets by age: recent ≤30d, aging ≤90d, dormant beyond, never for null", () => {
    expect(recencyBucket("2026-12-01T12:00:00Z", now)).toBe("recent");
    expect(recencyBucket("2026-11-08T12:00:00Z", now)).toBe("recent"); // exactly 30d
    expect(recencyBucket("2026-10-09T12:00:00Z", now)).toBe("aging"); // 60d
    expect(recencyBucket("2026-09-09T12:00:00Z", now)).toBe("aging"); // exactly 90d
    expect(recencyBucket("2026-09-01T12:00:00Z", now)).toBe("dormant");
    expect(recencyBucket(null, now)).toBe("never");
  });

  it("an unparseable timestamp reads as never, not recent", () => {
    expect(recencyBucket("not-a-date", now)).toBe("never");
  });
});
