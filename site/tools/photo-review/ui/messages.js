import { SIDECAR_FILENAME } from '../core/schema.js';
import {
  READ_ONLY_REASONS,
  SAVE_STATUSES,
  WRITE_ERROR_CODES,
} from '../core/status.js';
import { formatNumber, formatTimeHourMinute } from './format.js';

export const SIDECAR_CREATED_BANNER_MESSAGE = `이 폴더에 ${SIDECAR_FILENAME}을 만들었습니다. 별점과 메모가 이 파일에 저장됩니다.`;
export const STORAGE_ERROR_BANNER_MESSAGE =
  '이 브라우저에 저장하지 못했습니다. 내보내기로 파일에 남겨 주세요.';
export const UNEXPORTED_THRESHOLD_BANNER_MESSAGE =
  '내보내지 않은 변경이 100건을 넘었습니다. 내보내기로 파일에 남겨 주세요.';
export const EXPORT_DONE_BANNER_MESSAGE = `내려받은 ${SIDECAR_FILENAME}을 사진 폴더 맨 위에 넣어 주세요.`;
export const RECENT_FOLDER_READ_DENIED_MESSAGE =
  '폴더 읽기 권한이 거부되어 열 수 없습니다. 권한을 허용하거나 폴더 선택으로 다시 열어 주세요.';

const READ_ONLY_REASON_TEXT = Object.freeze({
  [READ_ONLY_REASONS.FUTURE_VERSION]:
    '상위 버전의 기록 파일이어서 읽기 전용으로 열었습니다.',
  [READ_ONLY_REASONS.OTHER_TAB]:
    '같은 앨범이 다른 탭에서 열려 있어 읽기 전용으로 열었습니다.',
});

export function getReadOnlyReasonText(reason) {
  return READ_ONLY_REASON_TEXT[reason] ?? '';
}

export function getReadOnlyBannerMessage(reason) {
  const reasonText = getReadOnlyReasonText(reason);
  if (!reasonText) {
    return '읽기 전용으로 열었습니다.';
  }
  return `${reasonText} 별점과 메모는 볼 수만 있고 수정할 수 없습니다.`;
}

export function getSaveStatusPillText(statusInfo, details = {}) {
  switch (statusInfo.status) {
    case SAVE_STATUSES.SAVED_TO_FOLDER: {
      const timeLabel = formatTimeHourMinute(details.lastFolderSavedAt);
      return timeLabel ? `▣ 폴더에 저장됨 · ${timeLabel}` : '▣ 폴더에 저장됨';
    }
    case SAVE_STATUSES.SAVING:
      return '… 저장 중';
    case SAVE_STATUSES.PERMISSION_NEEDED:
      return '⚿ 폴더 권한 필요';
    case SAVE_STATUSES.ERROR:
      return '! 저장 실패';
    case SAVE_STATUSES.READ_ONLY:
      return '⊘ 읽기 전용';
    case SAVE_STATUSES.SAVED_IN_BROWSER:
    default:
      if (statusInfo.unexportedCount > 0) {
        return `◐ 이 브라우저에만 보관 중 · 내보내지 않은 변경 ${formatNumber(statusInfo.unexportedCount)}건`;
      }
      return '◐ 이 브라우저에만 보관 중';
  }
}

export function getSaveLocationText(statusInfo, details = {}) {
  if (!details.hasDirectoryHandle) {
    return '이 브라우저(IndexedDB). 폴더에는 쓰지 않습니다';
  }

  switch (statusInfo.status) {
    case SAVE_STATUSES.PERMISSION_NEEDED:
      return `폴더의 ${SIDECAR_FILENAME} (권한 필요 · 변경은 이 브라우저에 임시 보관)`;
    case SAVE_STATUSES.ERROR:
      return `폴더의 ${SIDECAR_FILENAME} (저장 실패 · 변경은 이 브라우저에 임시 보관)`;
    default:
      return `폴더의 ${SIDECAR_FILENAME}`;
  }
}

export function getWriteErrorBannerMessage({ code, detail = '' } = {}) {
  switch (code) {
    case WRITE_ERROR_CODES.FUTURE_VERSION:
      return `폴더의 ${SIDECAR_FILENAME}이 상위 버전이어서 덮어쓰지 않았습니다. 변경은 이 브라우저에 남아 있습니다.`;
    case WRITE_ERROR_CODES.UNREADABLE:
      return `폴더의 ${SIDECAR_FILENAME}을 읽을 수 없어 덮어쓰지 않았습니다. 변경은 이 브라우저에 남아 있습니다.`;
    case WRITE_ERROR_CODES.VERIFY_FAILED:
      return `폴더의 ${SIDECAR_FILENAME} 쓰기 확인에 3회 실패했습니다. 변경은 이 브라우저에 남아 있습니다.`;
    case WRITE_ERROR_CODES.WRITE_FAILED:
    default:
      return detail
        ? `폴더에 기록 파일을 쓰지 못했습니다(${detail}). 변경은 이 브라우저에 남아 있습니다.`
        : '폴더에 기록 파일을 쓰지 못했습니다. 변경은 이 브라우저에 남아 있습니다.';
  }
}

export function getUnreadableSidecarDialogOptions({
  message,
  canWriteSidecar,
}) {
  if (canWriteSidecar) {
    return {
      title: '기록 파일을 읽을 수 없습니다',
      message: `폴더의 ${SIDECAR_FILENAME}을 읽을 수 없습니다.`,
      details: `${message} 새로 시작하면 기존 파일은 폴더 맨 위에 다른 이름으로 보존한 뒤 새 기록을 만듭니다.`,
      confirmLabel: '새로 시작(기존 파일은 다른 이름으로 보존)',
      cancelLabel: '취소',
    };
  }

  return {
    title: '기록 파일을 읽을 수 없습니다',
    message: `폴더의 ${SIDECAR_FILENAME}을 읽을 수 없습니다.`,
    details: `${message} 새로 시작해도 폴더의 원본 파일은 그대로 둡니다.`,
    confirmLabel: '새로 시작',
    cancelLabel: '취소',
  };
}

export function buildBackupFailedLandingMessage(reason) {
  return reason
    ? `기존 기록 파일을 다른 이름으로 보존하지 못해 열기를 중단했습니다: ${reason}`
    : '기존 기록 파일을 다른 이름으로 보존하지 못해 열기를 중단했습니다.';
}

export function getFolderOpenErrorMessage(
  error,
  fallback = '폴더를 읽는 중 오류가 발생했습니다.',
) {
  if (error && error.name === 'NotFoundError') {
    return '폴더를 찾을 수 없습니다. 이동되었거나 삭제되었을 수 있습니다.';
  }
  if (
    error &&
    (error.name === 'NotAllowedError' || error.name === 'SecurityError')
  ) {
    return '폴더 접근 권한이 거부되었습니다.';
  }
  return error instanceof Error && error.message ? error.message : fallback;
}

function appendReconcileMessages(parts, { reconnectedCount, orphanCount }) {
  if (reconnectedCount > 0) {
    parts.push(
      `이동한 것으로 보이는 ${formatNumber(reconnectedCount)}장을 연결했습니다.`,
    );
  }

  if (orphanCount > 0) {
    parts.push(
      `연결이 끊긴 기록 ${formatNumber(orphanCount)}건을 보존했습니다.`,
    );
  }
}

export function buildResumeBannerMessage({
  loadedRatedCount,
  resumedFromLastPath,
  mergeSummary,
  reconnectedCount,
  orphanCount,
}) {
  const parts = [];
  if (loadedRatedCount > 0) {
    if (resumedFromLastPath) {
      parts.push(
        `별점 ${formatNumber(loadedRatedCount)}건을 불러왔습니다. 마지막 위치에서 시작합니다.`,
      );
    } else {
      parts.push(`별점 ${formatNumber(loadedRatedCount)}건을 불러왔습니다.`);
    }
  }

  if (mergeSummary) {
    const mergedSources = [];
    if (mergeSummary.folderCount > 0) {
      mergedSources.push(
        `폴더 기록 ${formatNumber(mergeSummary.folderCount)}건`,
      );
    }
    if (mergeSummary.browserCount > 0) {
      mergedSources.push(
        `이 브라우저 기록 ${formatNumber(mergeSummary.browserCount)}건`,
      );
    }
    if (mergedSources.length > 0) {
      parts.push(`${mergedSources.join(', ')}을 반영했습니다.`);
    }
  }

  appendReconcileMessages(parts, { reconnectedCount, orphanCount });
  return parts.join(' ');
}

export function buildImportBannerMessage({
  counts,
  reconnectedCount,
  orphanCount,
}) {
  const parts = [];
  if (counts.fromRemote > 0) {
    parts.push(
      `가져온 파일에서 ${formatNumber(counts.fromRemote)}건을 합쳤습니다.`,
    );
  } else {
    parts.push('가져온 파일에 새로 반영할 변경이 없습니다.');
  }

  appendReconcileMessages(parts, { reconnectedCount, orphanCount });
  return parts.join(' ');
}
