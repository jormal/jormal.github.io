const DB_NAME = 'photo-review-db';
const DB_VERSION = 1;
const ALBUMS_STORE = 'albums';
const PROVISIONAL_KEYS_STORE = 'provisionalKeys';

let dbPromise = null;

function createTxError(tx, fallbackMessage) {
  return tx.error ?? new Error(fallbackMessage);
}

function openStore() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      dbPromise = null;
      reject(new Error('IndexedDB is not available.'));
      return;
    }

    let request;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (error) {
      dbPromise = null;
      reject(error);
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(ALBUMS_STORE)) {
        db.createObjectStore(ALBUMS_STORE, { keyPath: 'albumId' });
      }
      if (!db.objectStoreNames.contains(PROVISIONAL_KEYS_STORE)) {
        db.createObjectStore(PROVISIONAL_KEYS_STORE, { keyPath: 'key' });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('Failed to open IndexedDB.'));
    };

    request.onblocked = () => {
      dbPromise = null;
      reject(new Error('IndexedDB open request was blocked by another tab.'));
    };
  });

  return dbPromise;
}

async function runTransaction(storeName, mode, executor) {
  const db = await openStore();
  const isWrite = mode === 'readwrite';
  const label = isWrite ? 'write' : 'read';

  return new Promise((resolve, reject) => {
    let settled = false;
    const finishResolve = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const finishError = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    let tx;
    try {
      tx = db.transaction(storeName, mode);
    } catch (error) {
      finishError(error);
      return;
    }

    const store = tx.objectStore(storeName);
    const request = executor(store);

    if (isWrite) {
      tx.oncomplete = () => {
        finishResolve();
      };
    } else {
      request.onsuccess = () => {
        finishResolve(request.result);
      };
    }

    request.onerror = () => {
      finishError(request.error ?? new Error(`IndexedDB ${label} failed.`));
    };
    tx.onerror = () => {
      finishError(createTxError(tx, `IndexedDB ${label} transaction failed.`));
    };
    tx.onabort = () => {
      finishError(createTxError(tx, `IndexedDB ${label} transaction aborted.`));
    };
  });
}

export async function getAlbum(albumId) {
  const result = await runTransaction(ALBUMS_STORE, 'readonly', (store) =>
    store.get(albumId),
  );
  return result ?? null;
}

export async function getAllAlbums() {
  const result = await runTransaction(ALBUMS_STORE, 'readonly', (store) =>
    store.getAll(),
  );
  return Array.isArray(result) ? result : [];
}

export async function putAlbum(albumData) {
  await runTransaction(ALBUMS_STORE, 'readwrite', (store) =>
    store.put(albumData),
  );
}

export async function getProvisionalAlbumId(provisionalKey) {
  const result = await runTransaction(
    PROVISIONAL_KEYS_STORE,
    'readonly',
    (store) => store.get(provisionalKey),
  );
  return result && typeof result.albumId === 'string' ? result.albumId : null;
}

export async function putProvisionalAlbumId(
  provisionalKey,
  albumId,
  updatedAt,
) {
  await runTransaction(PROVISIONAL_KEYS_STORE, 'readwrite', (store) =>
    store.put({
      key: provisionalKey,
      albumId,
      updatedAt,
    }),
  );
}

export async function requestStoragePersistence() {
  try {
    if (
      typeof navigator === 'undefined' ||
      !navigator.storage ||
      typeof navigator.storage.persist !== 'function'
    ) {
      return false;
    }
    return Boolean(await navigator.storage.persist());
  } catch {
    return false;
  }
}
