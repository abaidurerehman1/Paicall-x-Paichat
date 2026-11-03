/**
 * OPS-05: the staff app's outbox. Everything a staff member does (status, checklist, clock in /
 * out, notes, photos) is stored here first (IndexedDB, survives closing the app) and sent in order
 * when there is a connection. Each item has a client id the server applies once, so retrying
 * after a dropped connection is safe. Server refusals (4xx) are not retried.
 */

export type OutboxItem = {
  id: string;           // client id, also sent to the server
  url: string;
  kind: "json" | "photo";
  body?: Record<string, unknown>;
  file?: Blob;
  fileName?: string;
  label: string;        // shown while waiting ("Checklist: Kitchen")
  createdAt: number;
};

const DB = "staff-app";
const STORE = "outbox";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const newClientId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

export const enqueue = (item: OutboxItem) => tx("readwrite", (s) => s.put(item));
export const pending = async () => ((await tx("readonly", (s) => s.getAll())) as OutboxItem[]).sort((a, b) => a.createdAt - b.createdAt);
const remove = (id: string) => tx("readwrite", (s) => s.delete(id));

export type FlushResult = { sent: number; failed: Array<{ label: string; error: string }>; offline: boolean; last: any };

/** Sends what is waiting, oldest first; stops at the first network failure (keeps order). */
export async function flush(): Promise<FlushResult> {
  const result: FlushResult = { sent: 0, failed: [], offline: false, last: null };
  for (const item of await pending()) {
    let res: Response;
    try {
      if (item.kind === "photo" && item.file) {
        const form = new FormData();
        form.append("clientId", item.id);
        form.append("file", item.file, item.fileName ?? "photo.jpg");
        res = await fetch(item.url, { method: "POST", body: form });
      } else {
        res = await fetch(item.url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...item.body, clientId: item.id }) });
      }
    } catch {
      result.offline = true;
      return result; // no signal: try again later, in the same order
    }
    if (res.status >= 500 || res.status === 408 || res.status === 429) {
      result.offline = true;
      return result;
    }
    const body = await res.json().catch(() => ({}));
    if (res.ok) {
      result.sent++;
      result.last = body.data;
    } else {
      result.failed.push({ label: item.label, error: body.error ?? `Not accepted (${res.status})` });
    }
    await remove(item.id);
  }
  return result;
}
