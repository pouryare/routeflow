import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import { gunzipSync } from "node:zlib";
import { getDb } from "@/lib/db";
import { startDevServer, BASE } from "./server";
import { sessionCookie } from "./session";

let stop: () => Promise<void>;
beforeAll(async () => { stop = await startDevServer(); }, 240_000);
afterAll(async () => { await getDb().close(); await stop?.(); });

describe("HTTP compression after the Next proxy", () => {
  it.each(["identity", "gzip", "br"])("returns readable district JSON for %s", async (encoding) => {
    const cookie = await sessionCookie();
    const response = await new Promise<{ encoding: string | undefined; bytes: Buffer; status: number }>((resolve, reject) => {
      http.get(`${BASE}/api/districts`, { headers: { cookie: `${cookie.name}=${cookie.value}`, "accept-encoding": encoding } }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => resolve({ encoding: res.headers["content-encoding"], bytes: Buffer.concat(chunks), status: res.statusCode ?? 0 }));
      }).on("error", reject);
    });
    expect(response.status).toBe(200);
    const decoded = response.encoding === "gzip" ? gunzipSync(response.bytes) : response.bytes;
    expect(JSON.parse(decoded.toString("utf8"))).toHaveProperty("districts");
  }, 90_000);
});
