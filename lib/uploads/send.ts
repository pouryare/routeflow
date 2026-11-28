import { chunkSize, MAX_FILE_BYTES, MIN_CHUNK_BYTES, UPLOAD_CONTENT_TYPE, UPLOAD_ID, UPLOAD_PART, UPLOAD_SIZE } from "./protocol";

const CONNECTIONS = 4;
const RETRIES = 2;

type JsonUpload = { fields: Record<string, unknown>; attachment: string };

async function sendPart(url: string, request: RequestInit): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    request.signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(60_000);
    const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
    const response = await fetch(url, { ...request, signal }).catch(() => null);
    request.signal?.throwIfAborted();
    if (response && (response.ok || (response.status < 500 && response.status !== 408))) return response;
    if (attempt === RETRIES) {
      if (response) return response;
      throw new Error("Upload connection lost");
    }
    await response?.body?.cancel().catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** attempt));
  }
}

/** Sends a normal upload or sends its encoded body in parallel, then submits it once. */
export async function sendUpload(url: string, body: FormData | JsonUpload, {
  method = "POST",
  onPercent,
  signal,
}: { method?: "POST" | "PATCH"; onPercent?: (percent: number) => void; signal?: AbortSignal } = {}): Promise<Response> {
  signal?.throwIfAborted();
  const multipart = body instanceof FormData;
  const file = multipart ? body.get("file") : null;
  if (file instanceof File && file.size > MAX_FILE_BYTES) {
    return Response.json({ ok: false, error: "حجم فایل بیش از حد مجاز است" }, { status: 413 });
  }

  const originalHeaders = multipart ? undefined : { "Content-Type": "application/json" };
  const attachment = multipart ? body : JSON.stringify({ [body.attachment]: body.fields[body.attachment] });
  const encoded = new Response(attachment, { headers: originalHeaders });
  const bytes = await encoded.blob();

  if (bytes.size <= MIN_CHUNK_BYTES) {
    return fetch(url, { method, headers: originalHeaders, body: multipart ? body : JSON.stringify(body.fields), signal });
  }

  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const headers = {
    [UPLOAD_CONTENT_TYPE]: encoded.headers.get("content-type") ?? "",
    [UPLOAD_ID]: id,
    [UPLOAD_SIZE]: String(bytes.size),
  };
  const step = chunkSize(bytes.size);
  const count = Math.ceil(bytes.size / step);
  let next = 0;
  let sent = 0;
  let failure: Response | null = null;
  let interrupted = false;

  async function worker() {
    try {
      while (!failure && !interrupted && next < count) {
        const index = next++;
        const part = bytes.slice(index * step, (index + 1) * step);
        const response = await sendPart(url, {
          method, headers: { ...headers, "Content-Type": "application/octet-stream", [UPLOAD_PART]: String(index) }, body: part, signal,
        });
        if (!response.ok) {
          failure ??= response;
          return;
        }
        sent += part.size;
        onPercent?.(Math.floor(sent * 100 / bytes.size));
      }
    } catch {
      interrupted = true;
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONNECTIONS, count) }, worker));
  signal?.throwIfAborted();
  if (failure) return failure;
  if (interrupted) throw new Error("Upload connection lost");
  // The normal fetch path preserves the app's step-up confirmation and response handling.
  const finalBody = multipart ? undefined : JSON.stringify({ ...body.fields, [body.attachment]: undefined });
  return fetch(url, { method, headers: { ...headers, ...originalHeaders }, body: finalBody, signal });
}
