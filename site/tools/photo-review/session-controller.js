import {
  computeProvisionalAlbumKey,
  normalizeRelativePath,
} from './core/keys.js';
import {
  countChangesSince,
  mergeRecords,
  reconcileRecords,
} from './core/merge.js';
import { isValidRating } from './core/schema.js';
import {
  applyPhotoUpdate,
  countRatedEntries,
  findFirstUnratedIndex,
  getLatestTimestamp,
  pickPendingRecord,
  prepareExportRecord,
  resolveInitialPhotoIndex,
  selectConfirmedPendingPaths,
} from './core/session.js';
import {
  READ_ONLY_REASONS,
  SAVE_STATUSES,
  resolveSaveStatus,
} from './core/status.js';
import { requestDirectoryPermission } from './io/directory.js';
import { exportRecordToFile, importRecordFromFile } from './io/sidecar.js';
import { putAlbum, requestStoragePersistence } from './io/store.js';
import {
  buildOpenedSessionFields,
  collectChangedPaths,
  computeLastSavedAt,
  finalizeAlbumAndAcquireLock,
  identifyAlbumCandidate,
  loadAndReconcileRecord,
  readEffectiveSidecar,
  resolveInitialSyncOptions,
  toPhotoList,
} from './session-open.js';
import { createSidecarWriter } from './sidecar-writer.js';

function createNowIso() {
  return new Date().toISOString();
}

function createEmptySessionState() {
  return {
    active: false,
    albumId: null,
    rootName: '',
    photoList: [],
    photoCount: 0,
    record: null,
    futureRawText: null,
    readOnlyReason: null,
    rootHandle: null,
    canWriteSidecar: false,
    pendingPaths: new Set(),
    hasWriteError: false,
    writeError: null,
    isWritingToFolder: false,
    lastFolderSavedAt: null,
    lastExportedAt: null,
    sidecarSavedAt: null,
    lastPath: null,
    viewState: null,
    lastOpenedAt: null,
    seenSidecar: false,
    lastSavedAt: null,
    unexportedWarningShown: false,
    initialSync: null,
  };
}

function getSortedOrphanPaths(record) {
  if (!record || !record.orphans || typeof record.orphans !== 'object') {
    return [];
  }
  return Object.keys(record.orphans).sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
}

export function createSessionController({
  onStorageError,
  onStatusChange,
  onWriteError,
  onSidecarCreated,
  onSidecarFileSynced,
  onRecordUpdated,
} = {}) {
  let state = createEmptySessionState();
  let activeWriter = null;
  let releaseSessionLock = () => {};
  let persistChain = Promise.resolve();
  let closeChain = Promise.resolve();
  let sessionToken = 0;

  const canWriteFolderSession = (targetState = state, writer = activeWriter) =>
    Boolean(
      targetState.active &&
      !targetState.readOnlyReason &&
      targetState.rootHandle &&
      targetState.canWriteSidecar &&
      writer,
    );

  const getUnexportedCount = (targetState = state) => {
    if (!targetState.record || targetState.readOnlyReason) return 0;
    const baseline = getLatestTimestamp(
      targetState.lastExportedAt,
      targetState.sidecarSavedAt,
    );
    return countChangesSince(targetState.record, baseline);
  };

  const getStatusInfo = (targetState = state) =>
    resolveSaveStatus({
      readOnlyReason: targetState.readOnlyReason,
      hasDirectoryHandle: Boolean(targetState.rootHandle),
      hasWritePermission: targetState.canWriteSidecar,
      hasWriteError: targetState.hasWriteError,
      isWriting:
        targetState.isWritingToFolder || Boolean(targetState.initialSync),
      pendingCount: targetState.pendingPaths.size,
      unexportedCount: getUnexportedCount(targetState),
    });

  const getStatusDetails = (targetState = state) => ({
    hasDirectoryHandle: Boolean(targetState.rootHandle),
    lastSavedAt: targetState.lastSavedAt,
    lastFolderSavedAt: targetState.lastFolderSavedAt,
    lastExportedAt: targetState.lastExportedAt,
    orphanPaths: getSortedOrphanPaths(targetState.record),
    writeError: targetState.writeError,
  });

  const getStatusSnapshot = (targetState = state) => ({
    statusInfo: getStatusInfo(targetState),
    details: getStatusDetails(targetState),
  });

  const emitStatusIfCurrent = (targetState) => {
    if (targetState === state && state.active) {
      onStatusChange?.(getStatusSnapshot(targetState));
    }
  };

  const checkCrossedWarningThreshold = (statusSnapshot) => {
    if (
      state.readOnlyReason ||
      state.unexportedWarningShown ||
      statusSnapshot.statusInfo.status !== SAVE_STATUSES.SAVED_IN_BROWSER ||
      !statusSnapshot.statusInfo.isWarning
    ) {
      return false;
    }
    state.unexportedWarningShown = true;
    return true;
  };

  const buildAlbumSnapshot = (targetState) => {
    const hasHandle = Boolean(targetState.rootHandle);
    // D12: handle sessions keep only unwritten changes in IndexedDB; browser-only sessions keep full records.
    const recordToStore = hasHandle
      ? pickPendingRecord(targetState.record, targetState.pendingPaths)
      : targetState.record;

    return {
      albumId: targetState.albumId,
      storageMode: hasHandle ? 'pending' : 'full',
      record: recordToStore,
      photoList: targetState.photoList,
      folderName: targetState.rootName,
      photoCount: targetState.photoCount,
      ratedCount: countRatedEntries(targetState.record),
      lastOpenedAt: targetState.lastOpenedAt,
      directoryHandle: targetState.rootHandle,
      lastExportedAt: targetState.lastExportedAt,
      lastPath: targetState.lastPath,
      viewState: targetState.viewState,
      seenSidecar: targetState.seenSidecar,
      updatedAt: createNowIso(),
    };
  };

  const enqueuePersistFor = (targetState) => {
    if (
      !targetState.active ||
      targetState.readOnlyReason ||
      !targetState.albumId ||
      !targetState.record
    ) {
      return Promise.resolve(true);
    }

    const snapshot = buildAlbumSnapshot(targetState);

    // Always finish writing the captured snapshot even if the session closes before this turn runs.
    const nextPersist = persistChain
      .catch(() => {})
      .then(async () => {
        await putAlbum(snapshot);
        return true;
      })
      .catch((error) => {
        if (targetState === state && state.active) {
          onStorageError?.(error);
        }
        return false;
      });

    persistChain = nextPersist;
    return nextPersist;
  };

  const createWriterForSession = (sessionState) => {
    if (!sessionState.rootHandle || sessionState.readOnlyReason) {
      return null;
    }

    const writer = createSidecarWriter({
      getWriteContext: () => ({
        canWrite: canWriteFolderSession(sessionState, writer),
        rootHandle: sessionState.rootHandle,
        record: sessionState.record,
        pendingPaths: sessionState.pendingPaths,
        currentPath: sessionState.lastPath,
      }),
      onWritingStateChange: (isWriting) => {
        sessionState.isWritingToFolder = isWriting;
        emitStatusIfCurrent(sessionState);
      },
      onWriteCommitted: async ({
        payloadRecord,
        writtenVersions,
        writeNowIso,
        createdNewFile,
        hadRemoteChanges,
        fileInfo,
      }) => {
        const merged = mergeRecords(sessionState.record, payloadRecord);
        sessionState.record = merged.record;

        const confirmedPaths = selectConfirmedPendingPaths(
          writtenVersions,
          sessionState.record,
        );
        for (const relPath of confirmedPaths) {
          sessionState.pendingPaths.delete(relPath);
        }

        const wasUnseenSidecar = !sessionState.seenSidecar;
        sessionState.seenSidecar = true;
        sessionState.lastFolderSavedAt = writeNowIso;
        sessionState.sidecarSavedAt = writeNowIso;
        sessionState.hasWriteError = false;
        sessionState.writeError = null;

        await enqueuePersistFor(sessionState);

        if (sessionState !== state || !state.active) {
          return;
        }

        if (fileInfo) {
          onSidecarFileSynced?.(fileInfo);
        }

        if (
          hadRemoteChanges ||
          merged.counts.fromRemote > 0 ||
          merged.orphanCounts.fromRemote > 0
        ) {
          onRecordUpdated?.();
        }

        if (createdNewFile && wasUnseenSidecar) {
          onSidecarCreated?.({
            statusSnapshot: getStatusSnapshot(sessionState),
          });
        }
      },
      onPermissionDenied: () => {
        sessionState.canWriteSidecar = false;
        sessionState.hasWriteError = false;
        sessionState.writeError = null;
        emitStatusIfCurrent(sessionState);
      },
      onWriteError: ({ code, detail }) => {
        sessionState.hasWriteError = true;
        sessionState.writeError = { code, detail };
        if (sessionState === state && state.active) {
          const statusSnapshot = getStatusSnapshot(sessionState);
          onStatusChange?.(statusSnapshot);
          onWriteError?.({ code, detail, statusSnapshot });
        }
      },
    });

    return writer;
  };

  const activateSession = (nextFields) => {
    const nextState = {
      ...createEmptySessionState(),
      ...nextFields,
      active: true,
    };
    state = nextState;
    activeWriter = createWriterForSession(nextState);
  };

  const buildOpenResult = ({
    photos,
    record,
    initialPos,
    mergeSummary = null,
    reconnectedCount = 0,
    storageError = false,
    backupEntry = null,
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
      backupEntry,
      statusSnapshot,
    };
  };

  const closeSession = () => {
    sessionToken += 1;
    const closingState = state;
    const writer = activeWriter;
    const release = releaseSessionLock;

    activeWriter = null;
    releaseSessionLock = () => {};
    state = createEmptySessionState();

    const shouldFlush =
      canWriteFolderSession(closingState, writer) &&
      !closingState.hasWriteError &&
      (closingState.pendingPaths.size > 0 || writer.isWriting());

    // Flush unwritten folder changes and pending IndexedDB writes before releasing the lock.
    const closeWork = (async () => {
      if (shouldFlush) {
        try {
          await writer.flushNow({ fastClose: true });
        } catch {
          // Unwritten changes stay in IndexedDB for the next open.
        }
      }
      writer?.dispose();
      await persistChain.catch(() => {});
      release();
    })();

    closeChain = closeChain.catch(() => {}).then(() => closeWork);
    return closeChain;
  };

  const activateFutureVersionSession = ({
    futureSidecar,
    scanResult,
    photos,
    currentPhotoList,
    nowIso,
  }) => {
    const futureRecord = futureSidecar.record;
    const initialPos = resolveInitialPhotoIndex(photos, {
      browserLastPath: null,
      recordLastPath: futureRecord?.session?.lastPath ?? null,
    });

    activateSession({
      albumId: futureRecord.albumId ?? null,
      rootName: scanResult.rootName,
      photoList: currentPhotoList,
      photoCount: photos.length,
      record: futureRecord,
      futureRawText: futureSidecar.rawText ?? null,
      readOnlyReason: READ_ONLY_REASONS.FUTURE_VERSION,
      rootHandle: scanResult.rootHandle ?? null,
      canWriteSidecar: false,
      lastFolderSavedAt: futureRecord.savedAt ?? null,
      sidecarSavedAt: futureRecord.savedAt ?? null,
      lastPath: initialPos.matchedPath,
      lastOpenedAt: nowIso,
      seenSidecar: true,
      lastSavedAt: computeLastSavedAt(futureRecord, futureRecord.savedAt),
    });

    void requestStoragePersistence();
    return buildOpenResult({ photos, record: futureRecord, initialPos });
  };

  const openFolder = async (
    scanResult,
    photos,
    { askUnreadableSidecar, askAlbumCandidate, askRestoreBrowser },
  ) => {
    const closePromise = closeSession();
    const myToken = sessionToken;
    const isStale = () => myToken !== sessionToken;
    await closePromise;
    if (isStale()) return { cancelled: true };

    const currentPhotoList = toPhotoList(photos);
    const nowIso = createNowIso();
    const rootHandle = scanResult.rootHandle ?? null;
    let canWriteSidecar = Boolean(rootHandle && scanResult.canWriteSidecar);

    const sidecarStep = await readEffectiveSidecar(
      scanResult,
      askUnreadableSidecar,
      isStale,
    );
    if (sidecarStep.cancelled) {
      return {
        cancelled: true,
        backupError: sidecarStep.backupError ?? null,
      };
    }

    // Future schema versions open immediately as read-only without touching IndexedDB.
    if (sidecarStep.sidecar.status === 'future-version') {
      return activateFutureVersionSession({
        futureSidecar: sidecarStep.sidecar,
        scanResult,
        photos,
        currentPhotoList,
        nowIso,
      });
    }

    const provisionalKey = await computeProvisionalAlbumKey(
      scanResult.rootName,
      currentPhotoList,
    );
    if (isStale()) return { cancelled: true };

    const initialSidecarRecord =
      sidecarStep.sidecar.status === 'ok' ? sidecarStep.sidecar.record : null;

    const identificationStep = await identifyAlbumCandidate({
      sidecarRecord: initialSidecarRecord,
      provisionalKey,
      currentPhotoList,
      askAlbumCandidate,
      isStale,
    });
    if (identificationStep.cancelled) return { cancelled: true };

    const lockStep = await finalizeAlbumAndAcquireLock({
      provisionalKey,
      rootHandle,
      sidecarRecord: initialSidecarRecord,
      replacedUnreadable: sidecarStep.replacedUnreadable,
      preSelectedAlbumId: identificationStep.preSelectedAlbumId,
      nowIso,
      storageError: identificationStep.storageError,
    });
    if (isStale()) {
      lockStep.sessionLock?.release();
      return { cancelled: true };
    }

    if (lockStep.futureSidecar) {
      return activateFutureVersionSession({
        futureSidecar: lockStep.futureSidecar,
        scanResult,
        photos,
        currentPhotoList,
        nowIso,
      });
    }

    if (lockStep.permissionLost) {
      canWriteSidecar = false;
    }

    releaseSessionLock = lockStep.sessionLock.release;
    const nextReadOnlyReason = lockStep.sessionLock.acquired
      ? null
      : READ_ONLY_REASONS.OTHER_TAB;

    const recordStep = await loadAndReconcileRecord({
      albumId: lockStep.albumId,
      rootName: scanResult.rootName,
      photos,
      sidecarRecord: lockStep.sidecarRecord,
      readOnlyReason: nextReadOnlyReason,
      hasDirectoryHandle: Boolean(rootHandle),
      nowIso,
      storageError: lockStep.storageError,
      askRestoreBrowser,
      isStale,
    });
    if (recordStep.cancelled) {
      if (!isStale()) {
        await closeSession();
      }
      return { cancelled: true };
    }

    const initialPos = resolveInitialPhotoIndex(photos, {
      browserLastPath: recordStep.browserLastPath,
      recordLastPath: recordStep.record.session?.lastPath ?? null,
    });
    const initialSync = resolveInitialSyncOptions({
      rootHandle,
      canWriteSidecar,
      readOnlyReason: nextReadOnlyReason,
      sidecarRecord: lockStep.sidecarRecord,
      pendingPaths: recordStep.pendingPaths,
      replacedUnreadable: sidecarStep.replacedUnreadable,
    });
    const nextSessionFields = buildOpenedSessionFields({
      albumId: lockStep.albumId,
      rootName: scanResult.rootName,
      photoList: currentPhotoList,
      photoCount: photos.length,
      rootHandle,
      canWriteSidecar,
      readOnlyReason: nextReadOnlyReason,
      sidecarRecord: lockStep.sidecarRecord,
      recordStep,
      initialPos,
      nowIso,
      initialSync,
    });

    let storageError = recordStep.storageError;
    if (!nextReadOnlyReason && !storageError) {
      try {
        await putAlbum(
          buildAlbumSnapshot({
            ...createEmptySessionState(),
            ...nextSessionFields,
          }),
        );
      } catch {
        storageError = true;
      }
      if (isStale()) return { cancelled: true };
    }

    activateSession(nextSessionFields);

    void requestStoragePersistence();
    return buildOpenResult({
      photos,
      record: recordStep.record,
      initialPos,
      mergeSummary: recordStep.mergeSummary,
      reconnectedCount: recordStep.reconnectedCount,
      storageError,
      backupEntry: sidecarStep.backupEntry,
    });
  };

  const startInitialSync = () => {
    if (!state.active || !state.initialSync || !activeWriter) return;
    const syncOptions = state.initialSync;
    state.initialSync = null;
    void activeWriter.flushNow(syncOptions);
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

    if (state.rootHandle) {
      state.pendingPaths.add(normalizeRelativePath(photo.relPath));
    }

    void enqueuePersistFor(state);

    if (canWriteFolderSession() && !state.hasWriteError) {
      activeWriter.scheduleWrite();
    }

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
    // D25: navigation updates only browser state and never triggers a folder write.
    state.lastPath = relPath;
    void enqueuePersistFor(state);
  };

  const getViewState = () => state.viewState;

  const updateViewState = (viewState) => {
    if (!state.active) return;
    state.viewState = viewState;
    void enqueuePersistFor(state);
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
      void enqueuePersistFor(state);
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

    const targetState = state;
    const myToken = sessionToken;
    const isStale = () =>
      myToken !== sessionToken || targetState !== state || !targetState.active;
    const parsed = await importRecordFromFile(file);
    if (isStale()) return { cancelled: true };
    if (parsed.status === 'unreadable') {
      return { ok: false, message: parsed.message };
    }
    if (parsed.status === 'future-version') {
      return {
        ok: false,
        message: '상위 버전의 기록 파일은 가져올 수 없습니다.',
      };
    }

    const previousRecord = targetState.record;
    const merged = mergeRecords(targetState.record, parsed.record);
    const reconciled = reconcileRecords(merged.record, photos);
    targetState.record = reconciled.record;
    targetState.lastSavedAt = computeLastSavedAt(
      targetState.record,
      createNowIso(),
    );

    if (targetState.rootHandle) {
      for (const relPath of collectChangedPaths(
        previousRecord,
        targetState.record,
      )) {
        targetState.pendingPaths.add(relPath);
      }
    }

    const persisted = await enqueuePersistFor(targetState);
    if (isStale()) return { cancelled: true };

    if (
      canWriteFolderSession(targetState, activeWriter) &&
      !targetState.hasWriteError &&
      targetState.pendingPaths.size > 0
    ) {
      void activeWriter.flushNow();
    }

    const statusSnapshot = getStatusSnapshot(targetState);
    const crossedWarningThreshold =
      checkCrossedWarningThreshold(statusSnapshot);

    return {
      ok: true,
      counts: merged.counts,
      reconnectedCount: reconciled.reconnected.length,
      orphanCount: getSortedOrphanPaths(targetState.record).length,
      persisted,
      crossedWarningThreshold,
      statusSnapshot,
    };
  };

  // Must be called directly inside a user click gesture so requestPermission succeeds.
  const requestWritePermission = async () => {
    if (!state.active || state.readOnlyReason || !state.rootHandle) {
      return { granted: false, statusSnapshot: getStatusSnapshot() };
    }

    const targetState = state;
    let permission = 'denied';
    try {
      permission = await requestDirectoryPermission(
        targetState.rootHandle,
        'readwrite',
      );
    } catch {
      permission = 'denied';
    }

    if (targetState !== state || !state.active) {
      return { granted: false, statusSnapshot: getStatusSnapshot() };
    }

    if (permission !== 'granted') {
      const statusSnapshot = getStatusSnapshot();
      onStatusChange?.(statusSnapshot);
      return { granted: false, statusSnapshot };
    }

    state.canWriteSidecar = true;
    state.hasWriteError = false;
    state.writeError = null;

    if (activeWriter && (state.pendingPaths.size > 0 || !state.seenSidecar)) {
      void activeWriter.flushNow({ forceWrite: !state.seenSidecar });
    }

    const statusSnapshot = getStatusSnapshot();
    onStatusChange?.(statusSnapshot);
    return { granted: true, statusSnapshot };
  };

  const retryFolderWrite = () => {
    if (!canWriteFolderSession()) {
      return;
    }

    state.hasWriteError = false;
    state.writeError = null;
    onStatusChange?.(getStatusSnapshot());
    void activeWriter.flushNow({ forceWrite: !state.seenSidecar });
  };

  const flushOnHidden = () => {
    if (!canWriteFolderSession() || state.pendingPaths.size === 0) {
      return;
    }
    void activeWriter.flushNow();
  };

  return {
    openFolder,
    startInitialSync,
    closeSession,
    getPhotoReview,
    getPhotoReviews: () => state.record?.photos ?? {},
    updateRating,
    updateNote,
    updateLastPath,
    getViewState,
    updateViewState,
    exportCurrentRecord,
    importRecordFile,
    requestWritePermission,
    retryFolderWrite,
    flushOnHidden,
    getStatusSnapshot,
    getAlbumId: () =>
      typeof state.albumId === 'string' && state.albumId.length > 0
        ? state.albumId
        : null,
    hasActiveSession: () => state.active,
    isReadOnly: () => Boolean(state.readOnlyReason),
    needsLeaveConfirmation: () =>
      state.active && getStatusInfo().needsLeaveConfirmation,
    getFirstUnratedIndex: (photos) =>
      findFirstUnratedIndex(photos, state.record),
  };
}
