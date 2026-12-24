import { normalizeRelativePath } from './core/keys.js';
import { mergeRecords, reconcileRecords } from './core/merge.js';
import {
  createEmptyRecord,
  photoEntriesEqual,
  validateRecord,
} from './core/schema.js';
import {
  countStoredEntries,
  getLatestTimestamp,
  resolveAlbumIdentification,
} from './core/session.js';
import { isNotAllowedError } from './io/directory.js';
import {
  acquireSessionLock,
  backupUnreadableSidecar,
  readSidecarFromEntries,
  readSidecarFromHandle,
  withProvisionalLock,
} from './io/sidecar.js';
import {
  getAlbum,
  getAllAlbums,
  getProvisionalAlbumId,
  putProvisionalAlbumId,
} from './io/store.js';

function summarizeTwoSourceMerge(counts) {
  if (!counts || (counts.fromRemote === 0 && counts.fromLocal === 0)) {
    return null;
  }
  return {
    folderCount: counts.fromRemote,
    browserCount: counts.fromLocal,
  };
}

function collectRecordPaths(record) {
  const paths = new Set();
  if (!record || typeof record !== 'object') return paths;
  for (const map of [record.photos, record.orphans]) {
    if (!map || typeof map !== 'object') continue;
    for (const relPath of Object.keys(map)) {
      paths.add(normalizeRelativePath(relPath));
    }
  }
  return paths;
}

function buildNormalizedMap(map) {
  const result = new Map();
  if (!map || typeof map !== 'object') return result;
  for (const [rawPath, entry] of Object.entries(map)) {
    if (!entry || typeof entry !== 'object') continue;
    result.set(normalizeRelativePath(rawPath), entry);
  }
  return result;
}

export function collectChangedPaths(baseRecord, nextRecord) {
  const changed = new Set();
  for (const field of ['photos', 'orphans']) {
    const baseMap = buildNormalizedMap(baseRecord?.[field]);
    const nextMap = buildNormalizedMap(nextRecord?.[field]);
    for (const [relPath, entry] of nextMap.entries()) {
      const prev = baseMap.get(relPath);
      if (!prev || !photoEntriesEqual(prev, entry)) {
        changed.add(relPath);
      }
    }
  }
  return changed;
}

function mapReconnectedPendingPaths(pendingPaths, reconnectedList) {
  if (!reconnectedList || reconnectedList.length === 0) return pendingPaths;
  const reconnectedMap = new Map(
    reconnectedList.map((item) => [
      normalizeRelativePath(item.from),
      normalizeRelativePath(item.to),
    ]),
  );
  const mapped = new Set();
  for (const relPath of pendingPaths) {
    mapped.add(reconnectedMap.get(relPath) ?? relPath);
  }
  return mapped;
}

export async function readEffectiveSidecar(
  scanResult,
  askUnreadableSidecar,
  isStale,
) {
  const sidecarResult = await readSidecarFromEntries(scanResult.entries);
  if (isStale()) return { cancelled: true };

  if (sidecarResult.status !== 'unreadable') {
    return {
      cancelled: false,
      sidecar: sidecarResult,
      replacedUnreadable: false,
      backupEntry: null,
    };
  }

  const canWrite = Boolean(scanResult.canWriteSidecar && scanResult.rootHandle);
  const choice = await askUnreadableSidecar({
    message: sidecarResult.message,
    canWriteSidecar: canWrite,
  });
  if (isStale() || choice !== 'confirm') {
    return { cancelled: true };
  }

  if (!canWrite) {
    return {
      cancelled: false,
      sidecar: { status: 'missing' },
      replacedUnreadable: false,
      backupEntry: null,
    };
  }

  try {
    const backup = await backupUnreadableSidecar(scanResult.rootHandle);
    if (isStale()) return { cancelled: true };
    return {
      cancelled: false,
      sidecar: { status: 'missing' },
      replacedUnreadable: true,
      backupEntry: {
        relPath: backup.filename,
        name: backup.filename,
        size: backup.size,
        lastModified: backup.lastModified,
        getFile: backup.getFile,
      },
    };
  } catch (error) {
    return {
      cancelled: true,
      backupError: error instanceof Error ? error.message : '',
    };
  }
}

export async function identifyAlbumCandidate({
  sidecarRecord,
  provisionalKey,
  currentPhotoList,
  askAlbumCandidate,
  isStale,
}) {
  if (sidecarRecord) {
    return {
      cancelled: false,
      preSelectedAlbumId: sidecarRecord.albumId,
      storageError: false,
    };
  }

  let storageError = false;
  let mappedAlbumId = null;
  let storedAlbums = [];
  try {
    mappedAlbumId = await getProvisionalAlbumId(provisionalKey);
    if (!mappedAlbumId) {
      storedAlbums = await getAllAlbums();
    }
  } catch {
    storageError = true;
  }

  if (isStale()) return { cancelled: true };

  const identification = resolveAlbumIdentification({
    sidecarRecord: null,
    provisionalAlbumId: mappedAlbumId,
    scannedPhotos: currentPhotoList,
    storedAlbums,
  });

  if (identification.decision === 'resolved') {
    return {
      cancelled: false,
      preSelectedAlbumId: identification.albumId,
      storageError,
    };
  }

  // Ask candidate confirmation before taking the provisional lock so dialogs never block another tab.
  let preSelectedAlbumId = null;
  if (identification.decision === 'confirm-candidate' && identification.album) {
    const candidateChoice = await askAlbumCandidate({
      folderName:
        identification.album.folderName ||
        identification.album.record?.rootName ||
        '이전 앨범',
      matchedCount: identification.match.matchedCount,
    });
    if (isStale()) return { cancelled: true };
    if (candidateChoice === 'confirm') {
      preSelectedAlbumId = identification.album.albumId;
    }
  }

  return { cancelled: false, preSelectedAlbumId, storageError };
}

export async function finalizeAlbumAndAcquireLock({
  provisionalKey,
  rootHandle,
  sidecarRecord,
  replacedUnreadable,
  preSelectedAlbumId,
  nowIso,
  storageError: initialStorageError,
}) {
  let storageError = initialStorageError;

  const lockResult = await withProvisionalLock(provisionalKey, async () => {
    let effectiveSidecarRecord = sidecarRecord;
    let futureSidecar = null;
    let permissionLost = false;

    if (rootHandle) {
      try {
        const rechecked = await readSidecarFromHandle(rootHandle);
        if (rechecked.status === 'future-version') {
          futureSidecar = rechecked;
        } else if (rechecked.status === 'ok') {
          effectiveSidecarRecord = rechecked.record;
        } else if (rechecked.status === 'missing' && !replacedUnreadable) {
          effectiveSidecarRecord = null;
        }
      } catch (error) {
        if (isNotAllowedError(error)) {
          permissionLost = true;
        }
      }
    }

    if (futureSidecar) {
      return {
        futureSidecar,
        effectiveSidecarRecord: null,
        finalAlbumId: null,
        acquiredLock: null,
        permissionLost,
      };
    }

    let recheckedAlbumId = null;
    if (!storageError) {
      try {
        recheckedAlbumId = await getProvisionalAlbumId(provisionalKey);
      } catch {
        storageError = true;
      }
    }

    const albumId =
      effectiveSidecarRecord?.albumId ??
      recheckedAlbumId ??
      preSelectedAlbumId ??
      crypto.randomUUID();

    const sessionLock = await acquireSessionLock(albumId);

    if (sessionLock.acquired && !storageError && recheckedAlbumId !== albumId) {
      try {
        await putProvisionalAlbumId(provisionalKey, albumId, nowIso);
      } catch {
        storageError = true;
      }
    }

    return {
      futureSidecar: null,
      effectiveSidecarRecord,
      finalAlbumId: albumId,
      acquiredLock: sessionLock,
      permissionLost,
    };
  });

  return {
    futureSidecar: lockResult.futureSidecar,
    sidecarRecord: lockResult.effectiveSidecarRecord,
    albumId: lockResult.finalAlbumId,
    sessionLock: lockResult.acquiredLock,
    permissionLost: lockResult.permissionLost,
    storageError,
  };
}

export async function loadAndReconcileRecord({
  albumId,
  rootName,
  photos,
  sidecarRecord,
  readOnlyReason,
  hasDirectoryHandle,
  nowIso,
  storageError: initialStorageError,
  askRestoreBrowser,
  isStale,
}) {
  let storageError = initialStorageError;
  let storedAlbum = null;

  if (!storageError) {
    try {
      storedAlbum = await getAlbum(albumId);
    } catch {
      storageError = true;
    }
  }
  if (isStale()) return { cancelled: true };

  const storedRecordValid =
    storedAlbum?.record && validateRecord(storedAlbum.record).valid
      ? storedAlbum.record
      : null;

  let workingRecord = null;
  let mergeSummary = null;
  let seenSidecar = Boolean(storedAlbum?.seenSidecar);
  let lastExportedAt = storedAlbum?.lastExportedAt ?? null;
  let browserLastPath = storedAlbum?.lastPath ?? null;
  const viewState = storedAlbum?.viewState ?? null;
  let pendingPaths = new Set();

  if (sidecarRecord && storedRecordValid) {
    const localPrepared = {
      ...storedRecordValid,
      albumId,
      rootName,
    };
    const merged = mergeRecords(localPrepared, sidecarRecord);
    workingRecord = merged.record;
    mergeSummary = summarizeTwoSourceMerge(merged.counts);
    seenSidecar = true;

    if (hasDirectoryHandle) {
      pendingPaths = collectChangedPaths(sidecarRecord, merged.record);
    }
  } else if (sidecarRecord) {
    workingRecord = {
      ...sidecarRecord,
      rootName,
    };
    seenSidecar = true;
  } else if (storedRecordValid) {
    const storedEntryCount = countStoredEntries(storedRecordValid);
    if (storedAlbum.seenSidecar && storedEntryCount > 0 && !readOnlyReason) {
      const restoreChoice = await askRestoreBrowser({
        count: storedEntryCount,
      });
      if (isStale() || restoreChoice === 'dismiss') {
        return { cancelled: true };
      }
      if (restoreChoice === 'confirm') {
        workingRecord = {
          ...storedRecordValid,
          rootName,
        };
        seenSidecar = true;
        if (hasDirectoryHandle) {
          pendingPaths = collectRecordPaths(workingRecord);
        }
      } else {
        workingRecord = createEmptyRecord({
          albumId,
          rootName,
          savedAt: nowIso,
        });
        seenSidecar = false;
        lastExportedAt = null;
        browserLastPath = null;
      }
    } else {
      workingRecord = {
        ...storedRecordValid,
        rootName,
      };
      if (hasDirectoryHandle) {
        pendingPaths = collectRecordPaths(workingRecord);
      }
    }
  } else {
    workingRecord = createEmptyRecord({
      albumId,
      rootName,
      savedAt: nowIso,
    });
    seenSidecar = false;
  }

  const reconciled = reconcileRecords(workingRecord, photos);
  if (hasDirectoryHandle && pendingPaths.size > 0) {
    pendingPaths = mapReconnectedPendingPaths(
      pendingPaths,
      reconciled.reconnected,
    );
  }

  return {
    cancelled: false,
    record: reconciled.record,
    pendingPaths,
    mergeSummary,
    reconnectedCount: reconciled.reconnected.length,
    seenSidecar,
    lastExportedAt,
    browserLastPath,
    viewState,
    storedUpdatedAt: storedAlbum?.updatedAt,
    storageError,
  };
}

export function toPhotoList(photos) {
  return photos.map((photo) => ({
    relPath: photo.relPath,
    size: photo.size,
  }));
}

export function computeLastSavedAt(record, storedUpdatedAt) {
  const entryTimes = [];
  if (record?.photos && typeof record.photos === 'object') {
    for (const entry of Object.values(record.photos)) {
      if (entry && typeof entry.updatedAt === 'string') {
        entryTimes.push(entry.updatedAt);
      }
    }
  }
  if (record?.orphans && typeof record.orphans === 'object') {
    for (const entry of Object.values(record.orphans)) {
      if (entry && typeof entry.updatedAt === 'string') {
        entryTimes.push(entry.updatedAt);
      }
    }
  }
  if (entryTimes.length === 0) return null;
  return getLatestTimestamp(...entryTimes, storedUpdatedAt);
}

export function resolveInitialSyncOptions({
  rootHandle,
  canWriteSidecar,
  readOnlyReason,
  sidecarRecord,
  pendingPaths,
  replacedUnreadable,
}) {
  if (!rootHandle || !canWriteSidecar || readOnlyReason) {
    return null;
  }

  const needsCreateSidecar = !sidecarRecord;
  const needsPendingFlush = pendingPaths.size > 0;
  if (!needsCreateSidecar && !needsPendingFlush) {
    return null;
  }

  return {
    forceWrite: needsCreateSidecar,
    allowOverwriteUnreadable: replacedUnreadable,
  };
}

export function buildOpenedSessionFields({
  albumId,
  rootName,
  photoList,
  photoCount,
  rootHandle,
  canWriteSidecar,
  readOnlyReason,
  sidecarRecord,
  recordStep,
  initialPos,
  nowIso,
  initialSync,
}) {
  return {
    albumId,
    rootName,
    photoList,
    photoCount,
    record: recordStep.record,
    readOnlyReason,
    rootHandle,
    canWriteSidecar,
    pendingPaths: recordStep.pendingPaths,
    lastFolderSavedAt: sidecarRecord?.savedAt ?? null,
    lastExportedAt: recordStep.lastExportedAt,
    sidecarSavedAt: sidecarRecord?.savedAt ?? null,
    lastPath: initialPos.matchedPath,
    viewState: recordStep.viewState,
    lastOpenedAt: nowIso,
    seenSidecar: recordStep.seenSidecar,
    lastSavedAt: computeLastSavedAt(
      recordStep.record,
      recordStep.storedUpdatedAt,
    ),
    initialSync,
  };
}
