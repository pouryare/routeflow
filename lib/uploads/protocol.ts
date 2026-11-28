export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MIN_CHUNK_BYTES = 64 * 1024;

export function chunkSize(total: number): number {
  return total < 1024 * 1024 ? MIN_CHUNK_BYTES : 256 * 1024;
}

export const UPLOAD_ID = "x-routeflow-upload-id";
export const UPLOAD_SIZE = "x-routeflow-upload-size";
export const UPLOAD_PART = "x-routeflow-upload-part";
export const UPLOAD_CONTENT_TYPE = "x-routeflow-upload-content-type";
