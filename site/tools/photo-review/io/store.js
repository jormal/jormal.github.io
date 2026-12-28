import { getThumbnailAlbumKeyRange } from '../core/keys.js';
import { countRatedEntries } from '../core/session.js';

const DB_NAME = 'photo-review-db';
const DB_VERSION = 4;
const ALBUMS_STORE = 'albums';
const PROVISIONAL_KEYS_STORE = 'provisionalKeys';
const THUMBS_STORE = 'thumbs';
const PREFERENCES_STORE = 'preferences';

export const MAX_RECENT_FOLDERS = 5;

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
      if (!db.objectStoreNames.contains(THUMBS_STORE)) {
        db.createObjectStore(THUMBS_STORE);
      }
      if (!db.objectStoreNames.contains(PREFERENCES_STORE)) {
        db.createObjectStore(PREFERENCES_STORE);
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

export async function getPreference(key, fallback = null) {
  if (typeof key !== 'string' || key.length === 0) return fallback;
  try {
    const value = await runTransaction(PREFERENCES_STORE, 'readonly', (store) =>
      store.get(key),
    );
    return value === undefined ? fallback : value;
  } catch {
    return fallback;
  }
}

export async function putPreference(key, value) {
  if (typeof key !== 'string' || key.length === 0) return false;
  try {
    await runTransaction(PREFERENCES_STORE, 'readwrite', (store) =>
      store.put(value, key),
    );
    return true;
  } catch {
    return false;
  }
}

// Stage 3 album rows lack folderName, photoCount, ratedCount, and lastOpenedAt, so fall back to legacy fields.
function toRecentFolderCard(album) {
  if (!album || typeof album !== 'object' || !album.albumId) return null;

  const folderName =
    typeof album.folderName === 'string' && album.folderName.length > 0
      ? album.folderName
      : typeof album.record?.rootName === 'string'
        ? album.record.rootName
        : '';
  if (!folderName) return null;

  const lastOpenedAt =
    album.lastOpenedAt ?? album.updatedAt ?? album.record?.savedAt ?? null;
  const openedMs =
    typeof lastOpenedAt === 'string' ? Date.parse(lastOpenedAt) : Number.NaN;
  if (Number.isNaN(openedMs)) return null;

  const photoCount =
    typeof album.photoCount === 'number' && Number.isFinite(album.photoCount)
      ? album.photoCount
      : Array.isArray(album.photoList)
        ? album.photoList.length
        : 0;
  const ratedCount =
    typeof album.ratedCount === 'number' && Number.isFinite(album.ratedCount)
      ? album.ratedCount
      : countRatedEntries(album.record);

  return {
    albumId: album.albumId,
    folderName,
    photoCount,
    ratedCount,
    lastOpenedAt,
    directoryHandle: album.directoryHandle ?? null,
  };
}

export async function getRecentFolders(limit = MAX_RECENT_FOLDERS) {
  const albums = await getAllAlbums();
  const cards = [];

  for (const album of albums) {
    const card = toRecentFolderCard(album);
    if (card) {
      cards.push(card);
    }
  }

  cards.sort((a, b) => Date.parse(b.lastOpenedAt) - Date.parse(a.lastOpenedAt));
  return cards.slice(0, Math.max(0, limit));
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

export async function getCachedThumbnailKeys(albumId) {
  if (typeof albumId !== 'string' || albumId.length === 0) {
    return new Set();
  }

  try {
    const { lower, upper } = getThumbnailAlbumKeyRange(albumId);
    const range = IDBKeyRange.bound(lower, upper, false, true);
    const keys = await runTransaction(THUMBS_STORE, 'readonly', (store) =>
      store.getAllKeys(range),
    );
    return new Set(Array.isArray(keys) ? keys : []);
  } catch {
    return new Set();
  }
}

export async function getThumbnailRecord(cacheKey) {
  if (typeof cacheKey !== 'string' || cacheKey.length === 0) {
    return null;
  }

  try {
    const result = await runTransaction(THUMBS_STORE, 'readonly', (store) =>
      store.get(cacheKey),
    );
    if (result instanceof Blob) {
      return { blob: result, width: null, height: null };
    }
    if (result?.blob instanceof Blob) {
      return {
        blob: result.blob,
        width: Number.isFinite(result.width) ? result.width : null,
        height: Number.isFinite(result.height) ? result.height : null,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function putThumbnailBlob(cacheKey, blob, dimensions = {}) {
  if (
    typeof cacheKey !== 'string' ||
    cacheKey.length === 0 ||
    !(blob instanceof Blob)
  ) {
    return false;
  }

  try {
    await runTransaction(THUMBS_STORE, 'readwrite', (store) =>
      store.put(
        {
          blob,
          width: Number.isFinite(dimensions.width) ? dimensions.width : null,
          height: Number.isFinite(dimensions.height) ? dimensions.height : null,
        },
        cacheKey,
      ),
    );
    return true;
  } catch {
    // R9: ignore cache write failures such as quota exhaustion and continue.
    return false;
  }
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
