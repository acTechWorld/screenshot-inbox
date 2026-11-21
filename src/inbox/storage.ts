import { currentCloudUser, deleteInboxCloudItem, saveInboxCloudItem } from "../firebase";

export type InboxStatus = "inbox" | "action" | "later" | "kept" | "trash";
export type OcrStatus = "pending" | "complete" | "failed";
export type InboxItem = {
  id: string;
  name: string;
  type: string;
  image: Blob;
  addedAt: number;
  text: string;
  ocrStatus: OcrStatus;
  description: string;
  status: InboxStatus;
  reminderAt?: number;
  trashedAt?: number;
  updatedAt?: number;
};

const DB_NAME = "remember-screenshot-inbox";
const STORE = "screenshots";
export const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function getItems(): Promise<InboxItem[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, "readwrite");
    const store = transaction.objectStore(STORE);
    const request = store.getAll();
    let items: InboxItem[] = [];
    request.onsuccess = () => {
      const now = Date.now();
      items = (request.result as InboxItem[]).flatMap((item) => {
        const normalized: InboxItem = {
        ...item,
        description: item.description ?? "",
        ocrStatus: item.ocrStatus ?? "complete",
        };
        if (normalized.status === "trash") {
          normalized.trashedAt ??= now;
          if (now - normalized.trashedAt >= TRASH_RETENTION_MS) {
            store.delete(normalized.id);
            return [];
          }
          if (item.trashedAt !== normalized.trashedAt) store.put(normalized);
        }
        return [normalized];
      });
    };
    request.onerror = () => reject(request.error);
    transaction.oncomplete = () => resolve(items.sort((a, b) => b.addedAt - a.addedAt));
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

export async function saveItem(item: InboxItem): Promise<void> {
  item = { ...item, updatedAt: Date.now() };
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE, "readwrite").objectStore(STORE).put(item);
    request.onsuccess = () => {
      void saveInboxCloudItem(currentCloudUser(), item).catch((error) => console.warn("Screenshot cloud sync failed.", error));
      resolve();
    };
    request.onerror = () => reject(request.error);
  });
}

export async function removeItem(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE, "readwrite").objectStore(STORE).delete(id);
    request.onsuccess = () => {
      void deleteInboxCloudItem(currentCloudUser(), id).catch((error) => console.warn("Screenshot cloud sync failed.", error));
      resolve();
    };
    request.onerror = () => reject(request.error);
  });
}

export async function replaceItems(items: InboxItem[]): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    store.clear();
    for (const item of items) store.put(item);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error ?? new Error("Could not sync screenshots locally.")); };
    tx.onabort = () => { db.close(); reject(tx.error ?? new Error("Could not sync screenshots locally.")); };
  });
}

