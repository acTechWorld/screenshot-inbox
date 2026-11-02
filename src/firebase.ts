import { getApp, getApps, initializeApp } from "firebase/app";
import {
  GoogleAuthProvider, getAuth, onAuthStateChanged, signInWithPopup, signOut,
  type User,
} from "firebase/auth";
import {
  collection, doc, getDocs, getFirestore, setDoc,
  type DocumentData,
} from "firebase/firestore";
import { deleteObject, getBlob, getStorage, ref, uploadBytes } from "firebase/storage";
import { getDoc } from "firebase/firestore";
import type { InboxItem } from "./inbox/storage";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};
export const firebaseConfigured = Object.values(firebaseConfig).every(Boolean);
const app = firebaseConfigured ? (getApps().length ? getApp() : initializeApp(firebaseConfig)) : null;
export const auth = app ? getAuth(app) : null;
export const db = app ? getFirestore(app) : null;
export const storage = app ? getStorage(app) : null;
export type CloudUser = User;
export const currentCloudUser = () => auth?.currentUser ?? null;
export const watchCloudUser = (callback: (user: User | null) => void) =>
  auth ? onAuthStateChanged(auth, callback) : () => {};
export async function signInWithGoogle() {
  if (!auth) throw new Error("Cloud sign-in is not configured yet.");
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  return (await signInWithPopup(auth, provider)).user;
}
export async function signOutGoogle() { if (auth) await signOut(auth); }
function recordsCollection(user: User, appId: string) {
  if (!db) throw new Error("Firebase is not configured.");
  return collection(db, "users", user.uid, "apps", appId, "records");
}
function imagePath(user: User, id: string) { return `users/${user.uid}/apps/screenshot-inbox/records/${id}/image`; }
export async function saveInboxCloudItem(user: User | null, item: InboxItem) {
  if (!user || !db || !storage) return;
  const path = imagePath(user, item.id);
  const record = doc(db, "users", user.uid, "apps", "screenshot-inbox", "records", item.id);
  const existing = await getDoc(record);
  if (existing.data()?.imagePath !== path || existing.data()?.addedAt !== item.addedAt) {
    await uploadBytes(ref(storage, path), item.image, { contentType: item.type });
  }
  const { image: _image, ...metadata } = item;
  await setDoc(record, firestoreData({ ...metadata, id: item.id, imagePath: path, deleted: false }));
}
export async function deleteInboxCloudItem(user: User | null, id: string) {
  if (!user || !db || !storage) return;
  const path = imagePath(user, id);
  await setDoc(doc(db, "users", user.uid, "apps", "screenshot-inbox", "records", id), {
    id, deleted: true, updatedAt: Date.now(), imagePath: path,
  });
  await deleteObject(ref(storage, path)).catch(() => {});
}
function revision(record: DocumentData) {
  const value = record.updatedAt ?? record.addedAt ?? record.createdAt ?? 0;
  return typeof value === "string" ? Date.parse(value) || 0 : Number(value);
}
function firestoreData(record: object) {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined));
}
export async function syncRecords<T extends { id: string }>(
  user: User, appId: string, localRecords: T[], applyLocal: (records: T[]) => Promise<void>,
): Promise<T[]> {
  const records = recordsCollection(user, appId);
  const remote = await getDocs(records);
  const remoteById = new Map(remote.docs.map((snapshot) => [snapshot.id, snapshot.data()]));
  const merged = new Map<string, T>();
  for (const snapshot of remote.docs) if (snapshot.data().deleted !== true) {
    merged.set(snapshot.id, { ...snapshot.data(), id: snapshot.id } as T);
  }
  for (const local of localRecords) {
    const cloudRecord = remoteById.get(local.id);
    if (cloudRecord?.deleted === true && revision(cloudRecord) >= revision(local as DocumentData)) continue;
    if (!cloudRecord || revision(local as DocumentData) >= revision(cloudRecord)) merged.set(local.id, local);
  }
  const result = [...merged.values()];
  await Promise.all(result.map((record) => setDoc(doc(records, record.id), firestoreData({ ...record, deleted: false }))));
  await applyLocal(result);
  return result;
}
export async function syncInboxItems(
  user: User, localItems: InboxItem[], applyLocal: (records: InboxItem[]) => Promise<void>,
) {
  if (!db || !storage) throw new Error("Firebase is not configured.");
  const records = recordsCollection(user, "screenshot-inbox");
  const remote = await getDocs(records);
  const remoteById = new Map(remote.docs.map((snapshot) => [snapshot.id, snapshot.data()]));
  const merged = new Map<string, InboxItem>();
  for (const snapshot of remote.docs) {
    const data = snapshot.data();
    if (data.deleted === true) continue;
    const image = await getBlob(ref(storage, String(data.imagePath)));
    const { imagePath: _path, deleted: _deleted, ...metadata } = data;
    merged.set(snapshot.id, { ...metadata, id: snapshot.id, image } as InboxItem);
  }
  for (const local of localItems) {
    const remoteData = remoteById.get(local.id);
    if (remoteData?.deleted === true && revision(remoteData) >= revision(local as DocumentData)) continue;
    if (!remoteData || revision(local as DocumentData) >= revision(remoteData)) {
      merged.set(local.id, local);
      const path = imagePath(user, local.id);
      await uploadBytes(ref(storage, path), local.image, { contentType: local.type });
      const { image: _image, ...metadata } = local;
      await setDoc(doc(records, local.id), firestoreData({ ...metadata, imagePath: path, deleted: false }));
    }
  }
  const result = [...merged.values()];
  await applyLocal(result);
  return result;
}
export async function saveCloudRecord(user: User | null, appId: string, id: string, data: object) {
  if (!user || !db) return;
  await setDoc(doc(db, "users", user.uid, "apps", appId, "records", id), firestoreData({ ...data, id, deleted: false }));
}
export async function deleteCloudRecord(user: User | null, appId: string, id: string) {
  if (!user || !db) return;
  await setDoc(doc(db, "users", user.uid, "apps", appId, "records", id), { id, deleted: true, updatedAt: Date.now() });
}

