"use client";

import type { AnalysisRecord, AnalysisResult } from "./types";

/*
  The visitor's library, kept in their own browser (IndexedDB).

    records  id → AnalysisRecord              (small; listed for the library and sidebar)
    blobs    "<id>:result"   → AnalysisResult (structured clone)
             "<id>:audio"    → Blob           (the file they uploaded)
             "<id>:clap"     → Blob           (CLAP embeddings, Deep mode)
             "<id>:visual:<kind>" → Uint8Array (spectrogram matrices)

  Nothing here is sent anywhere unless the server needs a copy back (see api.ts → restore).
*/

const DB_NAME = "sonora";
const VERSION = 1;
let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("records")) db.createObjectStore("records", { keyPath: "id" });
      if (!db.objectStoreNames.contains("blobs")) db.createObjectStore("blobs");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error("Browser storage is unavailable"));
    };
  });
  return dbPromise;
}

function tx<T>(store: "records" | "blobs", mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        t.oncomplete = () => resolve(req ? (req.result as T) : (undefined as T));
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error ?? new Error("Storage transaction aborted (is the disk full?)"));
      }),
  );
}

export const localdb = {
  async listRecords(): Promise<AnalysisRecord[]> {
    const rows = await tx<AnalysisRecord[]>("records", "readonly", (s) => s.getAll());
    return rows.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  },
  getRecord: (id: string) => tx<AnalysisRecord | undefined>("records", "readonly", (s) => s.get(id)),
  putRecord: (rec: AnalysisRecord) => tx("records", "readwrite", (s) => void s.put({ ...rec, job: null })),
  getResult: (id: string) => tx<AnalysisResult | undefined>("blobs", "readonly", (s) => s.get(`${id}:result`)),
  putResult: (id: string, result: AnalysisResult) => tx("blobs", "readwrite", (s) => void s.put(result, `${id}:result`)),
  getBlob: <T = Blob>(key: string) => tx<T | undefined>("blobs", "readonly", (s) => s.get(key)),
  putBlob: (key: string, value: Blob | Uint8Array) => tx("blobs", "readwrite", (s) => void s.put(value, key)),
  async remove(id: string) {
    await tx("records", "readwrite", (s) => void s.delete(id));
    await tx("blobs", "readwrite", (s) => void s.delete(IDBKeyRange.bound(`${id}:`, `${id}:￿`)));
  },
  async clear() {
    await tx("records", "readwrite", (s) => void s.clear());
    await tx("blobs", "readwrite", (s) => void s.clear());
  },
};

/** Ask the browser not to evict the library under storage pressure (best effort). */
export function requestPersistence() {
  try {
    void navigator.storage?.persist?.();
  } catch {
    /* not supported */
  }
}
