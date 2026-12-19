/** Fotoalbum der fertigen Becken (IndexedDB, nur in diesem Browser) */

export interface PhotoMeta {
  id: number;
  round: number;
  time: number;
  points: number;
  date: number;
}

export interface Photo extends PhotoMeta {
  blob: Blob;
}

const DB = "zen-garden";
const STORE = "photos";
const MAX_PHOTOS = 80;

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  return openDb().then(
    (db) =>
      new Promise((resolve) => {
        if (!db) return resolve(null);
        try {
          const t = db.transaction(STORE, mode);
          const req = fn(t.objectStore(STORE));
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      }),
  );
}

/** Speicher im Arbeitsspeicher, falls IndexedDB nicht verfügbar ist */
const memory: Photo[] = [];

export async function savePhoto(photo: Photo): Promise<void> {
  const ok = await tx("readwrite", (s) => s.put(photo));
  if (ok === null) memory.push(photo);
  const all = await listPhotos();
  for (const old of all.slice(MAX_PHOTOS)) await deletePhoto(old.id);
}

export async function listPhotos(): Promise<Photo[]> {
  const res = (await tx<Photo[]>("readonly", (s) => s.getAll() as IDBRequest<Photo[]>)) ?? [];
  return [...res, ...memory].sort((a, b) => b.date - a.date);
}

export async function deletePhoto(id: number): Promise<void> {
  await tx("readwrite", (s) => s.delete(id));
  const i = memory.findIndex((p) => p.id === id);
  if (i >= 0) memory.splice(i, 1);
}

export async function clearPhotos(): Promise<void> {
  await tx("readwrite", (s) => s.clear());
  memory.length = 0;
}

type DownloadsApi = { save(r: { filename: string; data: Blob }): Promise<{ status: string }> };
let downloadsPromise: Promise<DownloadsApi | null> | null = null;

/** Download-Fähigkeit der Claude-Artifact-Umgebung (falls vorhanden), sonst null */
export function claudeDownloads(): Promise<DownloadsApi | null> {
  if (downloadsPromise) return downloadsPromise;
  const c = (window as unknown as { claude?: { use?: (n: string) => Promise<unknown> } }).claude;
  downloadsPromise = c?.use
    ? (c.use("downloads") as Promise<DownloadsApi | null>).catch(() => null)
    : Promise.resolve(null);
  return downloadsPromise;
}

export type ShareOutcome = "saved" | "shared" | "declined" | "failed";

/** Bild speichern/teilen: in Claude über die Download-Fähigkeit, sonst Teilen-Dialog oder Download */
export async function sharePhoto(p: Photo): Promise<ShareOutcome> {
  const name = `zen-garten-runde-${p.round}.jpg`;
  const inClaude = !!(window as unknown as { claude?: { use?: unknown } }).claude?.use;
  if (inClaude) {
    const dl = await claudeDownloads();
    if (!dl) return "failed";
    try {
      await dl.save({ filename: name, data: p.blob });
      return "saved";
    } catch (e) {
      return (e as { code?: string })?.code === "declined" ? "declined" : "failed";
    }
  }
  try {
    const file = new File([p.blob], name, { type: "image/jpeg" });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: `Zen‑Garten · Runde ${p.round}` });
      return "shared";
    }
  } catch (e) {
    if ((e as Error)?.name === "AbortError") return "declined";
  }
  try {
    const url = URL.createObjectURL(p.blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return "saved";
  } catch {
    return "failed";
  }
}
