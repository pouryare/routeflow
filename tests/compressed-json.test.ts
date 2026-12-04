import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { compressedJson, etagJson } from "@/lib/httpCache";

const ask = (enc?: string) => new NextRequest("http://x/api/y", { headers: enc ? { "accept-encoding": enc } : {} });
const big = { rows: Array.from({ length: 300 }, (_, i) => ({ id: i, name: "مشتری شمارهٔ " + i })) };

describe("route JSON before server compression", () => {
  it.each([undefined, "gzip", "br", "gzip, br"])("returns readable identity bytes for %s", async (encoding) => {
    const res = await compressedJson(ask(encoding), big);
    expect(res.headers.get("content-encoding")).toBeNull();
    expect(JSON.parse(await res.text())).toEqual(big);
  });
  it("keeps the status and extra headers", async () => {
    const res = await compressedJson(ask("br"), { ok: false }, { status: 400, headers: { "X-A": "1" } });
    expect(res.status).toBe(400);
    expect(res.headers.get("x-a")).toBe("1");
  });
  it("keeps ETag responses readable even when compression is accepted", async () => {
    const res = etagJson(ask("br, gzip"), "test-identity", big);
    expect(res.headers.get("content-encoding")).toBeNull();
    expect(res.headers.get("etag")).toBe('W/"test-identity"');
    expect(JSON.parse(await res.text())).toEqual(big);
  });
});
