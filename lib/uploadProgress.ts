import { sendUpload } from "./uploads/send";
import { MIN_CHUNK_BYTES } from "./uploads/protocol";

/** Photo upload with a % ring (owner, 2026-11-05): fetch cannot report upload progress, so the
 *  file goes up with XMLHttpRequest, whose `upload.onprogress` can. */

/** Whole percent sent, 0 to 100; unknown totals count as 0 until the end. Pure, so it is tested. */
export function uploadPercent(loaded: number, total: number): number {
  if (!(total > 0)) return 0;
  return Math.min(100, Math.max(0, Math.round((loaded / total) * 100)));
}

/** POSTs `body` to `url`, calling `onPercent` as it goes. Resolves with the status and the JSON
 *  answer (null when it is not JSON); a network failure resolves with status 0. Never rejects. */
export function postWithProgress(url: string, body: FormData, onPercent: (p: number) => void, signal?: AbortSignal): Promise<{ status: number; json: unknown }> {
  if (signal?.aborted) return Promise.resolve({ status: 0, json: null });
  const file = body.get("file");
  if (file instanceof File && file.size > MIN_CHUNK_BYTES) {
    return sendUpload(url, body, { onPercent, signal })
      .then(async (res) => ({ status: res.status, json: await res.json().catch(() => null) }))
      .catch(() => ({ status: 0, json: null }));
  }

  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.upload.onprogress = (e) => onPercent(uploadPercent(e.loaded, e.lengthComputable ? e.total : 0));
    const abort = () => xhr.abort();
    const finish = (result: { status: number; json: unknown }) => {
      signal?.removeEventListener("abort", abort);
      resolve(result);
    };
    xhr.onload = () => {
      let json: unknown = null;
      try { json = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      finish({ status: xhr.status, json });
    };
    xhr.onerror = () => finish({ status: 0, json: null });
    xhr.onabort = () => finish({ status: 0, json: null });
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) { finish({ status: 0, json: null }); return; }
    try { xhr.send(body); } catch { finish({ status: 0, json: null }); }
  });
}
