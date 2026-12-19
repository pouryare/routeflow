"use client";

import { useEffect,useState } from "react";
import { useDraftScope } from "@/lib/useFormDraft";

type StoredFile = { key:string;revision:string;file:File };
const MAX_BYTES = 5 * 1024 * 1024;

async function fileTransaction<T>(mode:IDBTransactionMode, task:(store:IDBObjectStore) => IDBRequest<T>) {
  const db = await new Promise<IDBDatabase>((resolve,reject) => {
    const request = indexedDB.open("routeflow-form-files",1);
    request.onupgradeneeded = () => request.result.createObjectStore("files",{ keyPath:"key" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve,reject) => {
      const transaction = db.transaction("files",mode);
      const request = task(transaction.objectStore("files"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}

async function deleteRevision(key:string,revision:string) {
  await fileTransaction("readwrite",store => {
    const request = store.get(key) as IDBRequest<StoredFile | undefined>;
    request.onsuccess = () => { if (request.result?.revision === revision) store.delete(key); };
    return request;
  });
}

export function useDraftFile(form:string,record:string) {
  const scope = useDraftScope();
  const key = scope ? `${form}:${scope}:${record}` : "";
  const [selected,setSelected] = useState<StoredFile | null>(null);
  const [message,setMessage] = useState("");
  const [loaded,setLoaded] = useState("");
  const selection = selected?.key === key ? selected : null;
  useEffect(() => {
    if (!key) return;
    let active = true;
    void fileTransaction("readonly",store => store.get(key) as IDBRequest<StoredFile | undefined>).then(file => {
      if (active && file) setSelected(current => current?.key === key ? current : file);
    }).catch(() => { if (active) setMessage("ذخیره محلی فایل در دسترس نیست"); }).finally(() => {
      if (active) setLoaded(key);
    });
    return () => { active = false; };
  },[key]);

  async function clear(revision:string) {
    if (!selection || selection.revision !== revision) return;
    try {
      if (key) await deleteRevision(key,revision);
      setSelected(current => current?.key === key && current.revision === revision ? null : current);
    } catch {
      setMessage("پاک کردن نسخه محلی فایل انجام نشد");
    }
  }

  async function choose(file:File) {
    const row = { key,revision:crypto.randomUUID(),file };
    setSelected(row);
    setMessage("");
    if (!key || file.size > MAX_BYTES) {
      if (selection && key) await deleteRevision(key,selection.revision).catch(() => undefined);
      setMessage("این فایل پس از بستن صفحه در دستگاه نمی‌ماند");
      return;
    }
    await fileTransaction("readwrite",store => store.put(row)).catch(() => setMessage("ذخیره محلی فایل انجام نشد"));
  }

  return { selection,choose,clear,message,ready: loaded === key };
}
