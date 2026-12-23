import { computeProvisionalAlbumKey } from './core/keys.js';
import {
  UNEXPORTED_WARNING_THRESHOLD,
  countChangesSince,
  mergeRecords,
  reconcileRecords,
} from './core/merge.js';
import {
  createEmptyRecord,
  isValidRating,
  validateRecord,
} from './core/schema.js';
import {
  applyPhotoUpdate,
  countRatedEntries,
  countStoredEntries,
  findFirstUnratedIndex,
  getLatestTimestamp,
  prepareExportRecord,
  resolveAlbumIdentification,
  resolveInitialPhotoIndex,
} from './core/session.js';
import { READ_ONLY_REASONS, resolveSaveStatus } from './core/status.js';
import {
  acquireSessionLock,
  exportRecordToFile,
  importRecordFromFile,
  readSidecarFromEntries,
  withProvisionalLock,
} from './io/sidecar.js';
import {
  getAlbum,
  getAllAlbums,
  getProvisionalAlbumId,
  putAlbum,
  putProvisionalAlbumId,
  requestStoragePersistence,
} from './io/store.js';

function createNowIso() {
  return new Date().toISOString();
}

function createEmptySessionState() {
  return {
    active: false,
    albumId: null,
    rootName: '',
    photoList: [],
    record: null,
    futureRawText: null,
    readOnlyReason: null,
    lastExportedAt: null,
    sidecarSavedAt: null,
    lastPath: null,
    seenSidecar: false,
    lastSavedAt: null,
    unexportedWarningShown: false,
  };
}

function toPhotoList(photos) {
  return photos.map((photo) => ({
    relPath: photo.relPath,
    size: photo.size,
  }));
}

function getSortedOrphanPaths(record) {
  if (!record || !record.orphans || typeof record.orphans !== 'object') {
    return [];
  }
  return Object.keys(record.orphans).sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
}

function computeLastSavedAt(record, storedUpdatedAt) {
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

function summarizeTwoSourceMerge(counts) {
  if (!counts || (counts.fromRemote === 0 && counts.fromLocal === 0)) {
    return null;
  }
  return {
    folderCount: counts.fromRemote,
    browserCount: counts.fromLocal,
  };
}

async function readEffectiveSidecar(entries, askUnreadableSidecar, isStale) {
  const sidecarResult = await readSidecarFromEntries(entries);
  if (isStale()) return { cancelled: true };

  if (sidecarResult.status !== 'unreadable') {
    return { cancelled: false, sidecar: sidecarResult };
  }

  const choice = await askUnreadableSidecar({
    message: sidecarResult.message,
  });
  if (isStale() || choice !== 'confirm') {
    return { cancelled: true };
  }
  return { cancelled: false, sidecar: { status: 'missing' } };
}

async function identifyAlbumCandidate({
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
      folderName: identification.album.record?.rootName || '이전 앨범',
      matchedCount: identification.match.matchedCount,
    });
    if (isStale()) return { cancelled: true };
    if (candidateChoice === 'confirm') {
      preSelectedAlbumId = identification.album.albumId;
    }
  }

  return { cancelled: false, preSelectedAlbumId, storageError };
}

async function finalizeAlbumAndAcquireLock({
  provisionalKey,
  sidecarRecord,
  preSelectedAlbumId,
  nowIso,
  storageError: initialStorageError,
}) {
  let storageError = initialStorageError;

  const { finalAlbumId, acquiredLock } = await withProvisionalLock(
    provisionalKey,
    async () => {
      let recheckedAlbumId = null;
      if (!storageError) {
        try {
          recheckedAlbumId = await getProvisionalAlbumId(provisionalKey);
        } catch {
          storageError = true;
        }
      }

      const albumId =
        sidecarRecord?.albumId ??
        recheckedAlbumId ??
        preSelectedAlbumId ??
        crypto.randomUUID();

      const sessionLock = await acquireSessionLock(albumId);

      if (
        sessionLock.acquired &&
        !storageError &&
        recheckedAlbumId !== albumId
      ) {
        try {
          await putProvisionalAlbumId(provisionalKey, albumId, nowIso);
        } catch {
          storageError = true;
        }
      }

      return { finalAlbumId: albumId, acquiredLock: sessionLock };
    },
  );

  return { albumId: finalAlbumId, sessionLock: acquiredLock, storageError };
}

async function loadAndReconcileRecord({
  albumId,
  rootName,
  photos,
  sidecarRecord,
  readOnlyReason,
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

  return {
    cancelled: false,
    record: reconciled.record,
    mergeSummary,
    reconnectedCount: reconciled.reconnected.length,
    seenSidecar,
    lastExportedAt,
    browserLastPath,
    storedUpdatedAt: storedAlbum?.updatedAt,
    storageError,
  };
}

export function createSessionController({ onStorageError } = {}) {
  let state = createEmptySessionState();
  let releaseSessionLock = () => {};
  let persistChain = Promise.resolve();
  let sessionToken = 0;

  const activateSession = (nextFields) => {
    state = {
      ...createEmptySessionState(),
      ...nextFields,
      active: true,
    };
  };

  const getUnexportedCount = () => {
    if (!state.record || state.readOnlyReason) return 0;
    const baseline = getLatestTimestamp(
      state.lastExportedAt,
      state.sidecarSavedAt,
    );
    return countChangesSince(state.record, baseline);
  };

  const getStatusInfo = () =>
    resolveSaveStatus({
      readOnlyReason: state.readOnlyReason,
      unexportedCount: getUnexportedCount(),
    });

  const getStatusDetails = () => ({
    lastSavedAt: state.lastSavedAt,
    lastExportedAt: state.lastExportedAt,
    orphanPaths: getSortedOrphanPaths(state.record),
  });

  const getStatusSnapshot = () => ({
    statusInfo: getStatusInfo(),
    details: getStatusDetails(),
  });

  const checkCrossedWarningThreshold = (statusSnapshot) => {
    if (
      state.readOnlyReason ||
      state.unexportedWarningShown ||
      statusSnapshot.statusInfo.unexportedCount <= UNEXPORTED_WARNING_THRESHOLD
    ) {
      return false;
    }
    state.unexportedWarningShown = true;
    return true;
  };

  const buildOpenResult = ({
    photos,
    record,
    initialPos,
    mergeSummary = null,
    reconnectedCount = 0,
    storageError = false,
  }) => {
    const statusSnapshot = getStatusSnapshot();
    const crossedWarningOnOpen = checkCrossedWarningThreshold(statusSnapshot);

    return {
      cancelled: false,
      initialIndex: initialPos.index,
      resumedFromLastPath: initialPos.resumedFromLastPath,
      loadedRatedCount: countRatedEntries(record),
      firstUnratedIndex: findFirstUnratedIndex(photos, record),
      mergeSummary,
      reconnectedCount,
      orphanCount: getSortedOrphanPaths(record).length,
      readOnlyReason: state.readOnlyReason,
      storageError,
      crossedWarningOnOpen,
      statusSnapshot,
    };
  };

  const closeSession = () => {
    sessionToken += 1;
    const release = releaseSessionLock;
    releaseSessionLock = () => {};
    state = createEmptySessionState();

    // Release the lock only after queued writes finish so a newly opened tab cannot read stale data.
    persistChain = persistChain
      .catch(() => {})
      .then(() => {
        release();
      });
  };

  const enqueuePersist = () => {
    if (
      !state.active ||
      state.readOnlyReason ||
      !state.albumId ||
      !state.record
    ) {
      return Promise.resolve(true);
    }

    const token = sessionToken;
    const snapshot = {
      albumId: state.albumId,
      record: state.record,
      photoList: state.photoList,
      lastExportedAt: state.lastExportedAt,
      lastPath: state.lastPath,
      seenSidecar: state.seenSidecar,
      updatedAt: createNowIso(),
    };

    // Always finish writing the captured snapshot even if the session closes before this turn runs.
    const nextPersist = persistChain
      .catch(() => {})
      .then(async () => {
        await putAlbum(snapshot);
        return true;
      })
      .catch((error) => {
        if (token === sessionToken) {
          onStorageError?.(error);
        }
        return false;
      });

    persistChain = nextPersist;
    return nextPersist;
  };

  const openFolder = async (
    scanResult,
    photos,
    { askUnreadableSidecar, askAlbumCandidate, askRestoreBrowser },
  ) => {
    closeSession();
    const myToken = sessionToken;
    const isStale = () => myToken !== sessionToken;

    await persistChain;
    if (isStale()) return { cancelled: true };

    const currentPhotoList = toPhotoList(photos);
    const nowIso = createNowIso();

    const sidecarStep = await readEffectiveSidecar(
      scanResult.entries,
      askUnreadableSidecar,
      isStale,
    );
    if (sidecarStep.cancelled) return { cancelled: true };

    // Future schema versions open immediately as read-only without touching IndexedDB.
    if (sidecarStep.sidecar.status === 'future-version') {
      const futureRecord = sidecarStep.sidecar.record;
      const initialPos = resolveInitialPhotoIndex(photos, {
        browserLastPath: null,
        recordLastPath: futureRecord?.session?.lastPath ?? null,
      });

      activateSession({
        albumId: futureRecord.albumId ?? null,
        rootName: scanResult.rootName,
        photoList: currentPhotoList,
        record: futureRecord,
        futureRawText: sidecarStep.sidecar.rawText ?? null,
        readOnlyReason: READ_ONLY_REASONS.FUTURE_VERSION,
        sidecarSavedAt: futureRecord.savedAt ?? null,
        lastPath: initialPos.matchedPath,
        seenSidecar: true,
        lastSavedAt: computeLastSavedAt(futureRecord, futureRecord.savedAt),
      });

      void requestStoragePersistence();
      return buildOpenResult({ photos, record: futureRecord, initialPos });
    }

    const provisionalKey = await computeProvisionalAlbumKey(
      scanResult.rootName,
      currentPhotoList,
    );
    if (isStale()) return { cancelled: true };

    const sidecarRecord =
      sidecarStep.sidecar.status === 'ok' ? sidecarStep.sidecar.record : null;

    const identificationStep = await identifyAlbumCandidate({
      sidecarRecord,
      provisionalKey,
      currentPhotoList,
      askAlbumCandidate,
      isStale,
    });
    if (identificationStep.cancelled) return { cancelled: true };

    const lockStep = await finalizeAlbumAndAcquireLock({
      provisionalKey,
      sidecarRecord,
      preSelectedAlbumId: identificationStep.preSelectedAlbumId,
      nowIso,
      storageError: identificationStep.storageError,
    });
    if (isStale()) {
      lockStep.sessionLock.release();
      return { cancelled: true };
    }

    releaseSessionLock = lockStep.sessionLock.release;
    const nextReadOnlyReason = lockStep.sessionLock.acquired
      ? null
      : READ_ONLY_REASONS.OTHER_TAB;

    const recordStep = await loadAndReconcileRecord({
      albumId: lockStep.albumId,
      rootName: scanResult.rootName,
      photos,
      sidecarRecord,
      readOnlyReason: nextReadOnlyReason,
      nowIso,
      storageError: lockStep.storageError,
      askRestoreBrowser,
      isStale,
    });
    if (recordStep.cancelled) {
      if (!isStale()) {
        closeSession();
      }
      return { cancelled: true };
    }

    const initialPos = resolveInitialPhotoIndex(photos, {
      browserLastPath: recordStep.browserLastPath,
      recordLastPath: recordStep.record.session?.lastPath ?? null,
    });

    let storageError = recordStep.storageError;
    if (!nextReadOnlyReason && !storageError) {
      try {
        await putAlbum({
          albumId: lockStep.albumId,
          record: recordStep.record,
          photoList: currentPhotoList,
          lastExportedAt: recordStep.lastExportedAt,
          lastPath: initialPos.matchedPath,
          seenSidecar: recordStep.seenSidecar,
          updatedAt: nowIso,
        });
      } catch {
        storageError = true;
      }
      if (isStale()) return { cancelled: true };
    }

    activateSession({
      albumId: lockStep.albumId,
      rootName: scanResult.rootName,
      photoList: currentPhotoList,
      record: recordStep.record,
      readOnlyReason: nextReadOnlyReason,
      lastExportedAt: recordStep.lastExportedAt,
      sidecarSavedAt: sidecarRecord?.savedAt ?? null,
      lastPath: initialPos.matchedPath,
      seenSidecar: recordStep.seenSidecar,
      lastSavedAt: computeLastSavedAt(
        recordStep.record,
        recordStep.storedUpdatedAt,
      ),
    });

    void requestStoragePersistence();
    return buildOpenResult({
      photos,
      record: recordStep.record,
      initialPos,
      mergeSummary: recordStep.mergeSummary,
      reconnectedCount: recordStep.reconnectedCount,
      storageError,
    });
  };

  const getPhotoReview = (relPath) => {
    if (
      !state.record ||
      !state.record.photos ||
      typeof state.record.photos !== 'object'
    ) {
      return { rating: null, note: '' };
    }
    const entry = Object.prototype.hasOwnProperty.call(
      state.record.photos,
      relPath,
    )
      ? state.record.photos[relPath]
      : null;
    if (!entry || typeof entry !== 'object') {
      return { rating: null, note: '' };
    }
    const rating = isValidRating(entry.rating) ? entry.rating : null;
    const note = typeof entry.note === 'string' ? entry.note : '';
    return { rating, note };
  };

  const applyEdit = (photo, patch) => {
    if (!state.active || state.readOnlyReason || !state.record || !photo) {
      return {
        changed: false,
        crossedWarningThreshold: false,
        statusSnapshot: getStatusSnapshot(),
      };
    }

    const nowIso = createNowIso();
    const result = applyPhotoUpdate(state.record, photo, patch, nowIso);
    if (!result.changed) {
      return {
        changed: false,
        crossedWarningThreshold: false,
        statusSnapshot: getStatusSnapshot(),
      };
    }

    state.record = result.record;
    state.lastSavedAt = nowIso;

    void enqueuePersist();

    const statusSnapshot = getStatusSnapshot();
    const crossedWarningThreshold =
      checkCrossedWarningThreshold(statusSnapshot);

    return {
      changed: true,
      crossedWarningThreshold,
      statusSnapshot,
    };
  };

  const updateRating = (photo, rating) => applyEdit(photo, { rating });

  const updateNote = (photo, note) => applyEdit(photo, { note });

  const updateLastPath = (relPath) => {
    if (
      !state.active ||
      state.readOnlyReason ||
      !relPath ||
      relPath === state.lastPath
    ) {
      return;
    }
    state.lastPath = relPath;
    void enqueuePersist();
  };

  const exportCurrentRecord = (currentPath) => {
    if (!state.active || !state.record) return null;

    const nowIso = createNowIso();
    const exportRecord = prepareExportRecord(state.record, {
      currentPath: currentPath ?? state.lastPath,
      nowIso,
    });

    exportRecordToFile(exportRecord, { rawText: state.futureRawText });

    if (!state.readOnlyReason) {
      state.lastExportedAt = nowIso;
      void enqueuePersist();
    }

    return {
      statusSnapshot: getStatusSnapshot(),
    };
  };

  const importRecordFile = async (file, photos) => {
    if (!state.active || !state.record) {
      return { ok: false, message: '열려 있는 폴더가 없습니다.' };
    }
    if (state.readOnlyReason) {
      return { ok: false, message: '읽기 전용 상태에서는 가져올 수 없습니다.' };
    }

    const parsed = await importRecordFromFile(file);
    if (parsed.status === 'unreadable') {
      return { ok: false, message: parsed.message };
    }
    if (parsed.status === 'future-version') {
      return {
        ok: false,
        message: '상위 버전의 기록 파일은 가져올 수 없습니다.',
      };
    }

    const merged = mergeRecords(state.record, parsed.record);
    const reconciled = reconcileRecords(merged.record, photos);
    state.record = reconciled.record;
    state.lastSavedAt = computeLastSavedAt(state.record, createNowIso());

    const persisted = await enqueuePersist();
    const statusSnapshot = getStatusSnapshot();
    const crossedWarningThreshold =
      checkCrossedWarningThreshold(statusSnapshot);

    return {
      ok: true,
      counts: merged.counts,
      reconnectedCount: reconciled.reconnected.length,
      orphanCount: getSortedOrphanPaths(state.record).length,
      persisted,
      crossedWarningThreshold,
      statusSnapshot,
    };
  };

  return {
    openFolder,
    closeSession,
    getPhotoReview,
    updateRating,
    updateNote,
    updateLastPath,
    exportCurrentRecord,
    importRecordFile,
    getStatusSnapshot,
    hasActiveSession: () => state.active,
    isReadOnly: () => Boolean(state.readOnlyReason),
    needsLeaveConfirmation: () =>
      state.active && getStatusInfo().needsLeaveConfirmation,
    getFirstUnratedIndex: (photos) =>
      findFirstUnratedIndex(photos, state.record),
  };
}
