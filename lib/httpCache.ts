import { NextRequest, NextResponse } from "next/server";

// Weak-ETag helpers for read endpoints backed by frequently-polled-but-rarely-changed
// tables. The tag is built from a cheap COUNT + MAX(updated_at) query, not a hash of
// the full payload, and must change the instant the underlying rows do -- callers
// check it *before* running the real query, so a 304 skips the row fetch entirely,
// not just the network transfer.
//
// Cache-Control is always "no-cache" (always revalidate), never a timed max-age --
// this endpoint backs UI that must reflect a write immediately, so nothing here may
// let the browser skip asking the server at all.

export function etagFor(scope: string, count: number, maxUpdatedAt: string | null): string {
  return `${scope}-${count}-${maxUpdatedAt}`;
}

export function notModified(req: NextRequest, tag: string): NextResponse | null {
  if (req.headers.get("if-none-match") !== `W/"${tag}"`) return null;
  return new NextResponse(null, {
    status: 304,
    headers: { ETag: `W/"${tag}"`, "Cache-Control": "private, no-cache" },
  });
}

// Next's proxy strips Content-Encoding from route responses. Return identity bytes here;
// the HTTP server can gzip them after the proxy, keeping the body and header consistent.
const MAX_CACHED_TAGS = 8;
const bodyCache = new Map<string, Buffer>();

function encode(tag: string, data: unknown): Buffer {
  const hit = bodyCache.get(tag);
  if (hit) return hit;

  const body = Buffer.from(JSON.stringify(data), "utf8");

  // Insertion-ordered eviction. Tags only turn over when the underlying table changes,
  // so this holds the current generation of every endpoint using these helpers with
  // room to spare.
  if (bodyCache.size >= MAX_CACHED_TAGS) {
    const oldest = bodyCache.keys().next().value;
    if (oldest !== undefined) bodyCache.delete(oldest);
  }
  bodyCache.set(tag, body);
  return body;
}

export function etagJson(_req: NextRequest, tag: string, data: unknown): NextResponse {
  const body = encode(tag, data);

  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": String(body.length),
    ETag: `W/"${tag}"`,
    "Cache-Control": "private, no-cache",
    Vary: "Accept-Encoding",
  });
  return new NextResponse(new Uint8Array(body), { status: 200, headers });
}
/** JSON response for large lists. Compression is applied after the Next proxy, not here. */
export async function compressedJson(_req: NextRequest, data: unknown, init: { status?: number; headers?: HeadersInit } = {}): Promise<NextResponse> {
  const identity = Buffer.from(JSON.stringify(data), "utf8");
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.append("Vary", "Accept-Encoding");

  headers.set("Content-Length", String(identity.length));
  return new NextResponse(new Uint8Array(identity), { status: init.status ?? 200, headers });
}
