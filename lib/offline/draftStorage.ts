export type DraftRevision = { key: string; revision: string };
export type DraftRecord<T> = { revision: string; values: T };
export const DRAFT_ACK = "routeflow-draft-acknowledged";

export function readDraft<T>(key: string): DraftRecord<T> | null {
  const row = JSON.parse(localStorage.getItem(key) ?? "null") as Partial<DraftRecord<T>> | null;
  return row && typeof row.revision === "string" && row.values && typeof row.values === "object"
    ? { revision: row.revision, values: row.values } : null;
}

export function acknowledgeDraft({ key, revision }: DraftRevision) {
  try {
    if (readDraft(key)?.revision !== revision) return false;
    localStorage.removeItem(key);
    window.dispatchEvent(new CustomEvent<DraftRevision>(DRAFT_ACK, { detail: { key, revision } }));
    return true;
  } catch {
    return false;
  }
}
