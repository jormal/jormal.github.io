import { mergeRecordsForWrite } from './core/merge.js';
import { isRecordContentEqual } from './core/schema.js';
import {
  capturePendingVersions,
  computeSidecarWriteDelayMs,
  prepareExportRecord,
} from './core/session.js';
import { WRITE_ERROR_CODES } from './core/status.js';
import { isNotAllowedError } from './io/directory.js';
import { readSidecarFromHandle, writeSidecarToHandle } from './io/sidecar.js';

const MAX_VERIFY_ATTEMPTS = 3;
const MAX_ERROR_RETRIES = 3;
const BASE_RETRY_BACKOFF_MS = 500;

const WRITE_OUTCOMES = Object.freeze({
  OK: 'ok',
  ABORTED: 'aborted',
  ERROR: 'error',
  PERMISSION_NEEDED: 'permission-needed',
});

function createNowIso() {
  return new Date().toISOString();
}

async function readWritableDiskRecord(
  rootHandle,
  { allowOverwriteUnreadable },
) {
  const diskRead = await readSidecarFromHandle(rootHandle);

  if (diskRead.status === 'future-version') {
    return {
      ok: false,
      code: WRITE_ERROR_CODES.FUTURE_VERSION,
      detail: '',
    };
  }

  if (diskRead.status === 'unreadable' && !allowOverwriteUnreadable) {
    return {
      ok: false,
      code: WRITE_ERROR_CODES.UNREADABLE,
      detail: diskRead.message ?? '',
    };
  }

  return {
    ok: true,
    diskRecord: diskRead.status === 'ok' ? diskRead.record : null,
    existedOnDisk: diskRead.status !== 'missing',
  };
}

function prepareMergedWritePayload(ctx, diskRecord) {
  const capturedVersions = capturePendingVersions(ctx.record, ctx.pendingPaths);
  const merged = diskRecord
    ? mergeRecordsForWrite(ctx.record, diskRecord)
    : { record: ctx.record, counts: null, orphanCounts: null };

  const writeNowIso = createNowIso();
  const payloadRecord = prepareExportRecord(merged.record, {
    currentPath: ctx.currentPath,
    nowIso: writeNowIso,
  });

  const writtenVersions = {};
  for (const relPath of Object.keys(capturedVersions)) {
    writtenVersions[relPath] =
      payloadRecord.photos[relPath]?.updatedAt ??
      payloadRecord.orphans[relPath]?.updatedAt ??
      capturedVersions[relPath];
  }

  const hadRemoteChanges = Boolean(
    merged.counts &&
    (merged.counts.fromRemote > 0 ||
      (merged.orphanCounts?.fromRemote ?? 0) > 0),
  );

  return {
    payloadRecord,
    writtenVersions,
    writeNowIso,
    hadRemoteChanges,
  };
}

async function writeAndVerifySidecar(rootHandle, payloadRecord) {
  const writeResult = await writeSidecarToHandle(rootHandle, payloadRecord);
  const verified = isRecordContentEqual(payloadRecord, writeResult.rereadText);
  return {
    verified,
    fileInfo: {
      size: writeResult.size,
      lastModified: writeResult.lastModified,
      getFile: writeResult.getFile,
    },
  };
}

export function createSidecarWriter({
  getWriteContext,
  onWritingStateChange,
  onWriteCommitted,
  onPermissionDenied,
  onWriteError,
}) {
  let debounceTimerId = null;
  let retryTimerId = null;
  let retrySleepResolve = null;
  let firstPendingAtMs = null;
  let writing = false;
  let disposed = false;
  let activeCyclePromise = null;
  let immediateFollowUp = false;
  let pendingForceWrite = false;
  let pendingAllowOverwriteUnreadable = false;
  let skipBackoff = false;

  const clearDebounceTimer = () => {
    if (debounceTimerId !== null) {
      clearTimeout(debounceTimerId);
      debounceTimerId = null;
    }
  };

  const cancelRetrySleep = () => {
    if (retryTimerId !== null) {
      clearTimeout(retryTimerId);
      retryTimerId = null;
    }
    if (retrySleepResolve) {
      const resolve = retrySleepResolve;
      retrySleepResolve = null;
      resolve(false);
    }
  };

  const sleepForRetry = (delayMs) =>
    new Promise((resolve) => {
      if (disposed || skipBackoff) {
        resolve(false);
        return;
      }
      retrySleepResolve = resolve;
      retryTimerId = setTimeout(() => {
        retryTimerId = null;
        retrySleepResolve = null;
        resolve(!disposed);
      }, delayMs);
    });

  const executeSingleWrite = async ({ allowOverwriteUnreadable }) => {
    let verifyAttempts = 0;
    let errorRetries = 0;

    while (!disposed) {
      const ctxBeforeRead = getWriteContext();
      if (!ctxBeforeRead.canWrite || !ctxBeforeRead.rootHandle) {
        return { outcome: WRITE_OUTCOMES.ABORTED };
      }

      try {
        const diskCheck = await readWritableDiskRecord(
          ctxBeforeRead.rootHandle,
          { allowOverwriteUnreadable },
        );
        if (disposed) return { outcome: WRITE_OUTCOMES.ABORTED };
        if (!diskCheck.ok) {
          return {
            outcome: WRITE_OUTCOMES.ERROR,
            code: diskCheck.code,
            detail: diskCheck.detail,
          };
        }

        const ctx = getWriteContext();
        if (!ctx.canWrite || !ctx.rootHandle) {
          return { outcome: WRITE_OUTCOMES.ABORTED };
        }

        const prepared = prepareMergedWritePayload(ctx, diskCheck.diskRecord);
        const { verified, fileInfo } = await writeAndVerifySidecar(
          ctx.rootHandle,
          prepared.payloadRecord,
        );
        if (disposed) return { outcome: WRITE_OUTCOMES.ABORTED };

        if (!verified) {
          verifyAttempts += 1;
          if (verifyAttempts < MAX_VERIFY_ATTEMPTS) {
            continue;
          }
          return {
            outcome: WRITE_OUTCOMES.ERROR,
            code: WRITE_ERROR_CODES.VERIFY_FAILED,
            detail: '',
          };
        }

        return {
          outcome: WRITE_OUTCOMES.OK,
          payloadRecord: prepared.payloadRecord,
          writtenVersions: prepared.writtenVersions,
          writeNowIso: prepared.writeNowIso,
          createdNewFile: !diskCheck.existedOnDisk,
          hadRemoteChanges: prepared.hadRemoteChanges,
          fileInfo,
        };
      } catch (error) {
        if (isNotAllowedError(error)) {
          return { outcome: WRITE_OUTCOMES.PERMISSION_NEEDED };
        }
        if (disposed) {
          return { outcome: WRITE_OUTCOMES.ABORTED };
        }

        if (!skipBackoff && errorRetries < MAX_ERROR_RETRIES) {
          const delayMs = BASE_RETRY_BACKOFF_MS * 2 ** errorRetries;
          errorRetries += 1;
          const slept = await sleepForRetry(delayMs);
          if (!slept) {
            return { outcome: WRITE_OUTCOMES.ABORTED };
          }
          continue;
        }

        return {
          outcome: WRITE_OUTCOMES.ERROR,
          code: WRITE_ERROR_CODES.WRITE_FAILED,
          detail: error instanceof Error ? error.message : '',
        };
      }
    }

    return { outcome: WRITE_OUTCOMES.ABORTED };
  };

  const runWriteCycle = async () => {
    const initialCtx = getWriteContext();
    if (
      !initialCtx.canWrite ||
      !initialCtx.rootHandle ||
      (initialCtx.pendingPaths.size === 0 && !pendingForceWrite)
    ) {
      pendingForceWrite = false;
      pendingAllowOverwriteUnreadable = false;
      firstPendingAtMs = null;
      activeCyclePromise = null;
      return;
    }

    writing = true;
    onWritingStateChange?.(true);

    let shouldScheduleAfter = false;

    try {
      while (!disposed) {
        const ctx = getWriteContext();
        const forceWrite = pendingForceWrite;
        const allowOverwriteUnreadable = pendingAllowOverwriteUnreadable;
        pendingForceWrite = false;
        pendingAllowOverwriteUnreadable = false;

        if (!ctx.canWrite || !ctx.rootHandle) {
          break;
        }
        if (ctx.pendingPaths.size === 0 && !forceWrite) {
          firstPendingAtMs = null;
          break;
        }

        firstPendingAtMs = null;
        const result = await executeSingleWrite({ allowOverwriteUnreadable });

        if (result.outcome !== WRITE_OUTCOMES.OK) {
          if (result.outcome === WRITE_OUTCOMES.PERMISSION_NEEDED) {
            onPermissionDenied?.();
          } else if (result.outcome === WRITE_OUTCOMES.ERROR) {
            onWriteError?.({ code: result.code, detail: result.detail });
          }
          break;
        }

        await onWriteCommitted?.(result);
        if (disposed) break;

        const nextCtx = getWriteContext();
        const moreWork =
          nextCtx.canWrite &&
          (nextCtx.pendingPaths.size > 0 || pendingForceWrite);

        if (moreWork && (immediateFollowUp || pendingForceWrite)) {
          immediateFollowUp = false;
          continue;
        }

        if (moreWork) {
          shouldScheduleAfter = true;
        }
        break;
      }
    } finally {
      writing = false;
      immediateFollowUp = false;
      activeCyclePromise = null;
      onWritingStateChange?.(false);

      if (shouldScheduleAfter && !disposed) {
        scheduleWrite();
      }
    }
  };

  const startCycle = () => {
    if (disposed) return Promise.resolve();
    if (activeCyclePromise) {
      return activeCyclePromise;
    }
    activeCyclePromise = runWriteCycle();
    return activeCyclePromise;
  };

  const scheduleWrite = () => {
    if (disposed) return;
    const ctx = getWriteContext();
    if (!ctx.canWrite || !ctx.rootHandle || ctx.pendingPaths.size === 0) {
      return;
    }

    const nowMs = Date.now();
    if (firstPendingAtMs === null) {
      firstPendingAtMs = nowMs;
    }

    if (writing) {
      return;
    }

    const delayMs = computeSidecarWriteDelayMs(nowMs - firstPendingAtMs);
    clearDebounceTimer();
    debounceTimerId = setTimeout(() => {
      debounceTimerId = null;
      void startCycle();
    }, delayMs);
  };

  const flushNow = ({
    forceWrite = false,
    allowOverwriteUnreadable = false,
    fastClose = false,
  } = {}) => {
    if (disposed) return Promise.resolve();
    clearDebounceTimer();
    if (forceWrite) {
      pendingForceWrite = true;
    }
    if (allowOverwriteUnreadable) {
      pendingAllowOverwriteUnreadable = true;
    }
    if (fastClose) {
      skipBackoff = true;
      cancelRetrySleep();
    }

    if (writing) {
      immediateFollowUp = true;
      return activeCyclePromise ?? Promise.resolve();
    }

    return startCycle();
  };

  const dispose = () => {
    disposed = true;
    clearDebounceTimer();
    cancelRetrySleep();
    firstPendingAtMs = null;
    pendingForceWrite = false;
    pendingAllowOverwriteUnreadable = false;
    immediateFollowUp = false;
  };

  return {
    scheduleWrite,
    flushNow,
    dispose,
    isWriting: () => writing,
  };
}
