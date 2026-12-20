// On-device storage in IndexedDB. Everything the app persists goes through `store`,
// so a remote sync backend can be added later behind the same interface.

const DB_NAME = 'facecards';
const DB_VERSION = 1;
const STORES = ['people', 'photos', 'attempts', 'tags', 'meta'];

let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('people', { keyPath: 'id' });
      db.createObjectStore('photos', { keyPath: 'id' }).createIndex('personId', 'personId');
      db.createObjectStore('attempts', { keyPath: 'id' }).createIndex('personId', 'personId');
      db.createObjectStore('tags', { keyPath: 'name' });
      db.createObjectStore('meta', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function promisify(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(storeNames, mode, fn) {
  const db = await open();
  const t = db.transaction(storeNames, mode);
  const done = new Promise((resolve, reject) => {
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
  const stores = Object.fromEntries([].concat(storeNames).map((n) => [n, t.objectStore(n)]));
  const result = await fn(stores);
  await done;
  return result;
}

export function uid() {
  return (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
}

export const store = {
  async get(name, key) {
    return tx(name, 'readonly', (s) => promisify(s[name].get(key)));
  },
  async list(name) {
    return tx(name, 'readonly', (s) => promisify(s[name].getAll()));
  },
  async put(name, value) {
    await tx(name, 'readwrite', (s) => promisify(s[name].put(value)));
    return value;
  },
  async delete(name, key) {
    await tx(name, 'readwrite', (s) => promisify(s[name].delete(key)));
  },

  // Deleting a person also removes their photos and attempt history.
  async deletePerson(id) {
    await tx(['people', 'photos', 'attempts'], 'readwrite', async (s) => {
      const photoKeys = await promisify(s.photos.index('personId').getAllKeys(id));
      const attemptKeys = await promisify(s.attempts.index('personId').getAllKeys(id));
      photoKeys.forEach((k) => s.photos.delete(k));
      attemptKeys.forEach((k) => s.attempts.delete(k));
      s.people.delete(id);
    });
  },

  async getMeta(key, fallback = null) {
    const row = await this.get('meta', key);
    return row ? row.value : fallback;
  },
  async setMeta(key, value) {
    return this.put('meta', { key, value });
  },

  async export() {
    const [people, photos, attempts, tags, meta] = await Promise.all(
      ['people', 'photos', 'attempts', 'tags', 'meta'].map((n) => this.list(n)),
    );
    // Face embeddings (photo.face) are left out: they're rebuilt from the photos after a restore.
    const encoded = await Promise.all(
      photos.map(async (p) => ({ id: p.id, personId: p.personId, type: p.blob.type, data: await blobToBase64(p.blob) })),
    );
    return { app: 'facecards', version: 1, exportedAt: Date.now(), people, tags, attempts, meta, photos: encoded };
  },

  // Replaces everything with the contents of a backup.
  async import(data) {
    if (!data || data.app !== 'facecards') throw new Error('Not a facecards backup file');
    const photos = data.photos.map((p) => ({ id: p.id, personId: p.personId, blob: base64ToBlob(p.data, p.type) }));
    await tx(STORES, 'readwrite', (s) => {
      STORES.forEach((n) => s[n].clear());
      (data.people || []).forEach((v) => s.people.put(v));
      (data.tags || []).forEach((v) => s.tags.put(v));
      (data.attempts || []).forEach((v) => s.attempts.put(v));
      (data.meta || []).forEach((v) => s.meta.put(v));
      photos.forEach((v) => s.photos.put(v));
    });
  },

  async reset() {
    await tx(STORES, 'readwrite', (s) => STORES.forEach((n) => s[n].clear()));
  },
};

// Ask the browser not to evict our data under storage pressure. Returns true if granted.
export async function requestPersistence() {
  if (!navigator.storage || !navigator.storage.persist) return false;
  if (await navigator.storage.persisted()) return true;
  return navigator.storage.persist();
}

export async function storageInfo() {
  const persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false;
  const est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : {};
  return { persisted, usage: est.usage || 0, quota: est.quota || 0 };
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

function base64ToBlob(b64, type) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: type || 'image/jpeg' });
}
