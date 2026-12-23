import { UNEXPORTED_WARNING_THRESHOLD } from './merge.js';

export const SAVE_STATUSES = Object.freeze({
  SAVED_TO_FOLDER: 'saved-to-folder',
  SAVING: 'saving',
  SAVED_IN_BROWSER: 'saved-in-browser',
  PERMISSION_NEEDED: 'permission-needed',
  ERROR: 'error',
  READ_ONLY: 'read-only',
});

export const READ_ONLY_REASONS = Object.freeze({
  FUTURE_VERSION: 'future-version',
  OTHER_TAB: 'other-tab',
});

const VALID_READ_ONLY_REASONS = new Set(Object.values(READ_ONLY_REASONS));

function normalizeCount(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

export function resolveSaveStatus({
  readOnlyReason = null,
  unexportedCount = 0,
  warningThreshold = UNEXPORTED_WARNING_THRESHOLD,
} = {}) {
  if (readOnlyReason !== null && readOnlyReason !== undefined) {
    if (!VALID_READ_ONLY_REASONS.has(readOnlyReason)) {
      throw new TypeError(
        `Unknown read-only reason: ${String(readOnlyReason)}.`,
      );
    }
    return {
      status: SAVE_STATUSES.READ_ONLY,
      readOnlyReason,
      unexportedCount: 0,
      isWarning: false,
      needsLeaveConfirmation: false,
    };
  }

  const normalizedCount = normalizeCount(unexportedCount);
  const threshold =
    typeof warningThreshold === 'number' && Number.isFinite(warningThreshold)
      ? warningThreshold
      : UNEXPORTED_WARNING_THRESHOLD;

  return {
    status: SAVE_STATUSES.SAVED_IN_BROWSER,
    readOnlyReason: null,
    unexportedCount: normalizedCount,
    isWarning: normalizedCount > threshold,
    needsLeaveConfirmation: normalizedCount > 0,
  };
}
