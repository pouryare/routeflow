import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Session } from "@/lib/session";
import { chunkSize, MIN_CHUNK_BYTES, UPLOAD_CONTENT_TYPE, UPLOAD_ID, UPLOAD_PART, UPLOAD_SIZE } from "@/lib/uploads/protocol";
import { receiveUpload } from "@/lib/uploads/receive";
import { sendUpload } from "@/lib/uploads/send";

const url = "http://localhost/api/photos";
const session = { organizationId: 1, user: { id: 91 } } as Session;
const max = 2 * 1024 * 1024;

afterEach(() => vi.unstubAllGlobals());

describe("shared upload transport", () => {
  it("sends parts concurrently, retries one failure and submits the original multipart form once", async () => {
    const payload = new Uint8Array(chunkSize(max) * 7);
    for (let i = 0; i < payload.length; i++) payload[i] = (i + Math.floor(i / MIN_CHUNK_BYTES)) % 251;

    const form = new FormData();
    form.set("file", new File([payload], "photo.png", { type: "image/png" }));
    form.set("caption", "سررسید");
    let active = 0;
    let peak = 0;
    let failed = false;
    const progress: number[] = [];

    const handle = vi.fn(async (req: NextRequest) => {
      const result = await req.formData();
      const file = result.get("file") as File;
      expect(file.name).toBe("photo.png");
      expect(file.type).toBe("image/png");
      expect(new Uint8Array(await file.arrayBuffer())).toEqual(payload);
      expect(result.get("caption")).toBe("سررسید");
      return Response.json({ ok: true }, { status: 201 });
    });
    vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
      const request = new NextRequest(input, { ...init, signal: init.signal ?? undefined });
      const index = request.headers.get(UPLOAD_PART);
      if (index === null) return receiveUpload(request, session, max, handle);
      peak = Math.max(peak, ++active);
      try {
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (index === "1" && !failed) {
          failed = true;
          return new Response(null, { status: 503 });
        }
        return await receiveUpload(request, session, max, handle);
      } finally {
        active--;
      }
    });

    const result = await sendUpload(url, form, { onPercent: (percent) => progress.push(percent) });
    expect(result.status).toBe(201);
    expect(failed).toBe(true);
    expect(peak).toBe(4);
    expect(progress.at(-1)).toBe(100);
    expect(handle).toHaveBeenCalledTimes(1);
  });

  it("isolates uploads by organization, rejects invalid parts and preserves a final submission for step-up", async () => {
    const body = JSON.stringify({ screenshot: "x".repeat(MIN_CHUNK_BYTES + 50) });
    const headers = new Headers({
      [UPLOAD_ID]: crypto.randomUUID().replaceAll("-", ""),
      [UPLOAD_SIZE]: String(body.length),
      [UPLOAD_CONTENT_TYPE]: "application/json",
    });
    const step = chunkSize(body.length);
    const handle = vi.fn(async (req: NextRequest) => {
      expect(await req.text()).toBe(body);
      return req.cookies.has("trust") ? Response.json({ ok: true }) : Response.json({ step_up: { method: "totp" } }, { status: 403 });
    });
    const chunk = (index: number, data: string) => new NextRequest(url, {
      method: "POST", body: data, headers: { ...Object.fromEntries(headers), [UPLOAD_PART]: String(index) },
    });
    const finish = (trusted = false, target = url) => new NextRequest(target, {
      method: "POST", headers: { ...Object.fromEntries(headers), ...(trusted ? { cookie: "trust=1" } : {}) },
    });

    expect((await receiveUpload(chunk(0, "too short"), session, max, handle)).status).toBe(400);
    expect((await receiveUpload(chunk(1, body.slice(step)), session, max, handle)).status).toBe(204);
    expect((await receiveUpload(finish(), session, max, handle)).status).toBe(409);
    expect((await receiveUpload(chunk(0, body.slice(0, step)), session, max, handle)).status).toBe(204);
    expect((await receiveUpload(chunk(0, "z".repeat(step)), session, max, handle)).status).toBe(204);
    expect((await receiveUpload(finish(), { ...session, organizationId: 2 }, max, handle)).status).toBe(409);
    expect((await receiveUpload(finish(false, "http://localhost/api/photos/avatar"), session, max, handle)).status).toBe(409);
    expect((await receiveUpload(finish(), session, max, handle)).status).toBe(403);
    expect((await receiveUpload(finish(true), session, max, handle)).status).toBe(200);
    expect((await receiveUpload(finish(true), session, max, handle)).status).toBe(409);
    expect(handle).toHaveBeenCalledTimes(2);
  });

  it("sends JSON form fields only with finalization", async () => {
    const fields = { password: "test-password", logo: "x".repeat(150_000) };
    const handle = vi.fn(async (req: NextRequest) => {
      expect(req.method).toBe("PATCH");
      expect(await req.json()).toEqual(fields);
      return Response.json({ ok: true });
    });
    vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
      const request = new NextRequest(input, { ...init, signal: init.signal ?? undefined });
      if (request.headers.has(UPLOAD_PART)) {
        expect(request.headers.get("Content-Type")).toBe("application/octet-stream");
        expect(await request.clone().text()).not.toContain(fields.password);
      } else {
        expect(await request.clone().json()).toEqual({ password: fields.password });
      }
      return receiveUpload(request, session, max, handle);
    });
    const response = await sendUpload(url, { attachment: "logo", fields }, { method: "PATCH" });
    expect(response.status).toBe(200);
    expect(handle).toHaveBeenCalledOnce();
  });
});
