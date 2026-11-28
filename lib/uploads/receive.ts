import { createHash, randomUUID } from "node:crypto";
import { link, lstat, mkdir, readdir, readFile, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest, NextResponse } from "next/server";
import type { Session } from "@/lib/session";
import { chunkSize, MIN_CHUNK_BYTES, UPLOAD_CONTENT_TYPE, UPLOAD_ID, UPLOAD_PART, UPLOAD_SIZE } from "./protocol";

const EXPIRES_MS = 30 * 60_000;
const MAX_PENDING = 8;
const MULTIPART_OVERHEAD = 64 * 1024;
const MAX_JSON_FIELDS_BYTES = 64 * 1024;
const instance = createHash("sha256").update(process.cwd()).digest("hex").slice(0, 16);
const root = join(tmpdir(), `routeflow-upload-parts-${instance}`);
const dirs = (path: string) => readdir(path, { withFileTypes: true }).catch(() => []);

async function privateRoot() {
  await mkdir(root, { mode: 0o700, recursive: true });
  const info = await lstat(root);
  if (!info.isDirectory() || (info.mode & 0o077) || (process.getuid && info.uid !== process.getuid())) {
    throw new Error("Upload staging directory must be private");
  }
}

async function removeExpired() {
  await privateRoot();
  const cutoff = Date.now() - EXPIRES_MS;
  for (const scope of await dirs(root)) {
    if (!scope.isDirectory()) continue;
    const folder = join(root, scope.name);
    for (const upload of await dirs(folder)) {
      if (!upload.isDirectory()) continue;
      const path = join(folder, upload.name);
      const info = await stat(path).catch(() => null);
      if (info && info.mtimeMs < cutoff) await rm(path, { recursive: true, force: true });
    }
    const info = await stat(folder).catch(() => null);
    if (info && info.mtimeMs < cutoff) await rmdir(folder).catch(() => {});
  }
}

setInterval(() => void removeExpired().catch(() => {}), 5 * 60_000).unref();

function refuse(status: number, error: string) {
  return NextResponse.json({ ok: false, error }, { status });
}

function isFsError(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

async function readBytes(req: NextRequest, length: number, exact = true): Promise<Uint8Array | null> {
  const stream = req.body?.getReader();
  if (!stream) return null;
  const part = new Uint8Array(length);
  let offset = 0;
  while (true) {
    const { done, value } = await stream.read();
    if (done) return !exact || offset === length ? part.subarray(0, offset) : null;
    if (offset + value.length > length) {
      await stream.cancel().catch(() => {});
      return null;
    }
    part.set(value, offset);
    offset += value.length;
  }
}

/** Routes call this after their permission checks. The existing handler sees the same body and
 *  still owns validation, authorization against the selected record, and permanent storage. */
export async function receiveUpload(
  req: NextRequest,
  session: Session,
  maxFileBytes: number,
  handle: (request: NextRequest) => Promise<Response>,
): Promise<Response> {
  const id = req.headers.get(UPLOAD_ID);
  if (id === null) return handle(req);

  const size = Number(req.headers.get(UPLOAD_SIZE));
  const contentType = req.headers.get(UPLOAD_CONTENT_TYPE) ?? "";
  const multipart = contentType.startsWith("multipart/form-data;");
  if (!/^[a-f0-9]{32}$/.test(id) || !Number.isSafeInteger(size) || size <= MIN_CHUNK_BYTES ||
      (!multipart && contentType !== "application/json")) {
    return refuse(400, "درخواست بارگذاری نامعتبر است");
  }
  if (size > maxFileBytes + (multipart ? MULTIPART_OVERHEAD : 0)) {
    return refuse(413, "حجم فایل بیش از حد مجاز است");
  }

  const scope = createHash("sha256").update(JSON.stringify([
    session.organizationId, session.user.id, session.actorId ?? null,
  ])).digest("hex");
  const target = createHash("sha256").update(JSON.stringify([
    req.method, new URL(req.url).pathname, id, size, contentType,
  ])).digest("hex");
  const folder = join(root, scope);
  const directory = join(folder, target);
  const claim = join(directory, "finalizing");
  const step = chunkSize(size);
  const count = Math.ceil(size / step);
  const lengthOf = (index: number) => Math.min(step, size - index * step);
  const partFile = (index: number) => join(directory, String(index));
  const part = req.headers.get(UPLOAD_PART);

  if (part !== null) {
    const index = Number(part);
    if (!/^\d+$/.test(part) || !Number.isSafeInteger(index) || index >= count) {
      return refuse(400, "شمارهٔ قطعه نامعتبر است");
    }
    const bytes = await readBytes(req, lengthOf(index)).catch(() => null);
    if (!bytes) return refuse(400, "اندازهٔ قطعه نامعتبر است");

    await privateRoot();
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const created = await mkdir(directory, { mode: 0o700 }).then(() => true).catch((error: unknown) => {
      if (isFsError(error, "EEXIST")) return false;
      throw error;
    });
    if (created && (await dirs(folder)).length > MAX_PENDING) {
      await rm(directory, { recursive: true, force: true });
      return refuse(429, "تعداد بارگذاری‌های هم‌زمان زیاد است");
    }

    // Publish only a complete part. A retry can never overwrite a part already acknowledged.
    const staging = join(directory, randomUUID());
    try {
      await writeFile(staging, bytes, { mode: 0o600 });
      await link(staging, partFile(index)).catch((error: unknown) => {
        if (!isFsError(error, "EEXIST")) throw error;
      });
    } finally {
      await rm(staging, { force: true }).catch(() => {});
    }
    return new NextResponse(null, { status: 204 });
  }

  try {
    await mkdir(claim);
  } catch (error) {
    if (isFsError(error, "ENOENT") || isFsError(error, "EEXIST")) {
      return refuse(409, "بارگذاری کامل نشده یا قبلاً ارسال شده است");
    }
    throw error;
  }

  let keepParts = true;
  try {
    const bytes = new Uint8Array(size);
    for (let index = 0; index < count; index++) {
      const piece = await readFile(partFile(index)).catch(() => null);
      if (piece?.length !== lengthOf(index)) return refuse(409, "همهٔ قطعه‌های فایل دریافت نشد");
      bytes.set(piece, index * step);
    }
    let assembled = bytes;
    if (!multipart && req.body) {
      const fields = await readBytes(req, MAX_JSON_FIELDS_BYTES, false).catch(() => null);
      if (!fields) return refuse(413, "اندازهٔ اطلاعات همراه فایل بیش از حد مجاز است");
      try {
        const decode = new TextDecoder();
        const metadata = JSON.parse(decode.decode(fields));
        const attachment = JSON.parse(decode.decode(bytes));
        assembled = new TextEncoder().encode(JSON.stringify({ ...metadata, ...attachment }));
      } catch {
        return refuse(400, "اطلاعات همراه فایل نامعتبر است");
      }
    }
    const headers = new Headers(req.headers);
    headers.delete(UPLOAD_ID);
    headers.delete(UPLOAD_SIZE);
    headers.delete(UPLOAD_PART);
    headers.delete(UPLOAD_CONTENT_TYPE);
    headers.set("Content-Type", contentType);
    headers.set("Content-Length", String(assembled.length));
    keepParts = false;
    const response = await handle(new NextRequest(req.url, { method: req.method, headers, body: assembled }));
    if (response.status === 403) {
      const json = await response.clone().json().catch(() => null);
      keepParts = !!json?.step_up;
    }
    return response;
  } finally {
    await rm(keepParts ? claim : directory, { recursive: true, force: true }).catch(() => {});
  }
}
