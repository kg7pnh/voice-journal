// On-device storage (IndexedDB). Entries and audio live in separate stores so the
// entry list loads fast without pulling every recording into memory.
// Audio is stored as ArrayBuffer + mime type, which every browser (incl. iOS Safari) handles.

const DB_NAME = 'voice-journal';
const DB_VERSION = 1;
let dbp;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('entries')) db.createObjectStore('entries', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('audio')) db.createObjectStore('audio', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx(store, mode, fn) {
  return open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then(v => { out = v; });
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

const wrap = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

export const db = {
  allEntries: () => tx('entries', 'readonly', s => wrap(s.getAll())),
  putEntry: e => tx('entries', 'readwrite', s => { s.put(e); }),
  deleteEntry: id => tx('entries', 'readwrite', s => { s.delete(id); }),
  getAudio: id => tx('audio', 'readonly', s => wrap(s.get(id))),
  putAudio: (id, buf, mime) => tx('audio', 'readwrite', s => { s.put({ id, buf, mime }); }),
  deleteAudio: id => tx('audio', 'readwrite', s => { s.delete(id); }),
};

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
