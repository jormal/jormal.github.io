import { SIDECAR_FILENAME, isValidRating } from '../core/schema.js';
import {
  READ_ONLY_REASONS,
  SAVE_STATUSES,
  WRITE_ERROR_CODES,
} from '../core/status.js';
import { formatNumber, formatTimeHourMinute } from './format.js';

export const GRID_EMPTY_NO_FILES_MESSAGE = '이 폴더에는 파일이 없습니다.';
export const GRID_EMPTY_NO_PHOTOS_MESSAGE =
  '이 폴더에는 지원하는 사진 파일이 없습니다.';
export const VIEWER_EMPTY_FOLDER_MESSAGE = '이 폴더에는 파일이 없습니다.';
export const CLEAR_FILTER_BUTTON_LABEL = '필터 해제';
export const OPEN_OTHER_FOLDER_BUTTON_LABEL = '다른 폴더 선택';
export const HEIC_DECODE_FAILURE_MESSAGE = '이 파일을 디코딩하지 못했습니다.';
export const HEIC_DECODER_LOAD_FAILURE_MESSAGE =
  'HEIC 디코더를 불러오지 못했습니다.';
export const HEIC_CANVAS_LIMIT_FAILURE_MESSAGE =
  '사진 크기가 캔버스 제한을 넘어 표시할 수 없습니다.';
export const DECODE_FAILURE_MESSAGE =
  '사진을 디코딩할 수 없습니다. 파일이 손상되었거나 브라우저가 지원하지 않는 형식일 수 있습니다.';
export const SIDECAR_CREATED_BANNER_MESSAGE = `이 폴더에 ${SIDECAR_FILENAME}을 만들었습니다. 별점과 메모가 이 파일에 저장됩니다.`;
const STORAGE_ERROR_BANNER_MESSAGE =
  '이 브라우저에 저장하지 못했습니다. 내보내기로 파일에 남겨 주세요.';
const UNEXPORTED_THRESHOLD_BANNER_MESSAGE =
  '내보내지 않은 변경이 100건을 넘었습니다. 내보내기로 파일에 남겨 주세요.';
export const EXPORT_DONE_BANNER_MESSAGE = `내려받은 ${SIDECAR_FILENAME}을 사진 폴더 맨 위에 넣어 주세요.`;
export const RECENT_FOLDER_READ_DENIED_MESSAGE =
  '폴더 읽기 권한이 거부되어 열 수 없습니다. 권한을 허용하거나 폴더 선택으로 다시 열어 주세요.';
export const AUTO_ADVANCE_ON_MESSAGE = '자동 다음 켬';
export const AUTO_ADVANCE_OFF_MESSAGE = '자동 다음 끔';
export const SINGLE_KEY_DISABLED_ON_MESSAGE = '단일 키 단축키를 껐습니다.';
export const SINGLE_KEY_DISABLED_OFF_MESSAGE = '단일 키 단축키를 켰습니다.';

export function formatRatingAnnouncement(name, rating) {
  return rating === null ? `${name} 별점 해제` : `${name} 별 ${rating}개`;
}

export function formatRatingConfirmation(name, rating) {
  return rating === null ? `${name} 별점 해제` : `${name} ★${rating}`;
}

export function formatHistoryAnnouncement(name, rating, isRedo) {
  const action = isRedo ? '다시 실행' : '실행 취소';
  return rating === null
    ? `${action}: ${name} 별점 해제`
    : `${action}: ${name} 별 ${rating}개`;
}

export function formatFilterAnnouncement(count) {
  return `필터 결과 ${count}장`;
}

const READ_ONLY_REASON_TEXT = Object.freeze({
  [READ_ONLY_REASONS.FUTURE_VERSION]:
    '상위 버전의 기록 파일이어서 읽기 전용으로 열었습니다.',
  [READ_ONLY_REASONS.OTHER_TAB]:
    '같은 앨범이 다른 탭에서 열려 있어 읽기 전용으로 열었습니다.',
});

export function getReadOnlyReasonText(reason) {
  return READ_ONLY_REASON_TEXT[reason] ?? '';
}

function getReadOnlyBannerMessage(reason) {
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

function getWriteErrorBannerMessage({ code, detail = '' } = {}) {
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

export function getAlbumCandidateDialogOptions({ folderName, matchedCount }) {
  return {
    title: '이전 앨범 기록과 일치하는 사진이 있습니다',
    message: `'${folderName}' 기록과 사진 ${formatNumber(matchedCount)}장이 일치합니다.`,
    details: '이전 기록으로 이어서 작업하거나 새 앨범으로 시작할 수 있습니다.',
    confirmLabel: '이 기록으로 잇기',
    cancelLabel: '새 앨범으로 시작',
  };
}

export function getRestoreBrowserDialogOptions({ count }) {
  return {
    title: '기록 파일이 없습니다',
    message: `기록 파일이 없습니다. 이 브라우저에 보관된 ${formatNumber(count)}건을 복원할까요?`,
    details:
      '새로 시작하면 이 브라우저에 보관된 이 앨범의 기록을 비우고 시작합니다.',
    confirmLabel: '복원',
    cancelLabel: '새로 시작',
  };
}

export function buildBackupFailedLandingMessage(reason) {
  return reason
    ? `기존 기록 파일을 다른 이름으로 보존하지 못해 열기를 중단했습니다: ${reason}`
    : '기존 기록 파일을 다른 이름으로 보존하지 못해 열기를 중단했습니다.';
}

function getFolderOpenErrorMessage(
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

export function buildFolderOpenFailedMessage(error, fallback) {
  return `폴더를 열지 못했습니다: ${getFolderOpenErrorMessage(error, fallback)}`;
}

export function buildImportErrorBannerMessage(message) {
  return `가져온 파일을 읽을 수 없습니다: ${message}`;
}

export function formatLoadingCounts({ totalFiles, photoCount }) {
  return `파일 ${formatNumber(totalFiles)}개 · 사진 ${formatNumber(photoCount)}장`;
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

function buildResumeBannerMessage({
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

const RESUME_BANNER_DURATION_MS = 8000;

export function getStorageErrorBannerOptions() {
  return {
    message: STORAGE_ERROR_BANNER_MESSAGE,
    tone: 'warning',
  };
}

export function getUnexportedThresholdBannerOptions({ onExport } = {}) {
  return {
    message: UNEXPORTED_THRESHOLD_BANNER_MESSAGE,
    tone: 'warning',
    actions: [{ label: '내보내기', onClick: onExport }],
  };
}

export function getWriteErrorBannerOptions({
  writeError,
  onRetry,
  onExport,
} = {}) {
  return {
    message: getWriteErrorBannerMessage(writeError),
    tone: 'error',
    actions: [
      { label: '다시 시도', onClick: onRetry },
      { label: '내보내기', onClick: onExport },
    ],
  };
}

export function getOpenResultBannerOptions(
  openResult,
  { hasPhotos = false, onExport, onJumpToFirstUnrated, onJumpToFirst } = {},
) {
  if (openResult.readOnlyReason) {
    return { message: getReadOnlyBannerMessage(openResult.readOnlyReason) };
  }

  if (openResult.storageError) {
    return getStorageErrorBannerOptions();
  }

  if (openResult.loadedRatedCount > 0) {
    return {
      message: buildResumeBannerMessage({
        loadedRatedCount: openResult.loadedRatedCount,
        resumedFromLastPath: openResult.resumedFromLastPath,
        mergeSummary: openResult.mergeSummary,
        reconnectedCount: openResult.reconnectedCount,
        orphanCount: openResult.orphanCount,
      }),
      autoDismissMs: RESUME_BANNER_DURATION_MS,
      actions: [
        {
          label: '미평가 첫 사진',
          disabled: openResult.firstUnratedIndex < 0,
          onClick: onJumpToFirstUnrated,
        },
        {
          label: '처음부터',
          disabled: !hasPhotos,
          onClick: onJumpToFirst,
        },
      ],
    };
  }

  if (openResult.reconnectedCount > 0 || openResult.orphanCount > 0) {
    return {
      message: buildResumeBannerMessage({
        loadedRatedCount: 0,
        resumedFromLastPath: false,
        mergeSummary: openResult.mergeSummary,
        reconnectedCount: openResult.reconnectedCount,
        orphanCount: openResult.orphanCount,
      }),
      autoDismissMs: RESUME_BANNER_DURATION_MS,
    };
  }

  if (openResult.crossedWarningOnOpen) {
    return getUnexportedThresholdBannerOptions({ onExport });
  }

  return null;
}

export function formatFolderHeaderLabel(folderPath, rootName) {
  return folderPath ? folderPath : `${rootName} (최상위)`;
}

export function formatThumbnailProgress(progress) {
  const label = `썸네일 ${formatNumber(progress.completed)} / ${formatNumber(progress.total)}`;
  if (!Number.isFinite(progress.wasmEstimateSeconds)) return label;
  return `${label} · ${formatWasmRemainingTime(progress.wasmEstimateSeconds)}`;
}

export function formatWasmRemainingTime(seconds) {
  if (seconds < 60) return '1분 미만 남음';
  return `약 ${Math.max(1, Math.round(seconds / 60))}분 남음`;
}

export function formatFilterChipLabel(filter, count) {
  if (!filter) return '';
  const label = filter.rating === 0 ? '미평가' : `★${filter.rating}`;
  const mode = filter.rating !== 0 && filter.mode === 'at-least' ? ' 이상' : '';
  return `${label}${mode} ${formatNumber(count)}장`;
}

export function formatFilterChipAriaLabel(label) {
  return `${label}, 필터 해제`;
}

export const FILTER_EMPTY_MESSAGE = '조건에 맞는 사진이 없습니다';
export const ORIGINAL_LOADING_MESSAGE = '원본 불러오는 중…';

export function getPhotoDecodeFailureMessage(extension, code = '') {
  if (code === 'decoder-load') return HEIC_DECODER_LOAD_FAILURE_MESSAGE;
  if (code === 'canvas-limit') return HEIC_CANVAS_LIMIT_FAILURE_MESSAGE;
  return extension === 'heic' || extension === 'heif'
    ? HEIC_DECODE_FAILURE_MESSAGE
    : DECODE_FAILURE_MESSAGE;
}

export function formatZoomLabel(scale, isFit) {
  const percentage = `${Math.round(scale * 100)}%`;
  return isFit ? `맞춤 ${percentage}` : percentage;
}

export function formatTileAriaLabel({ name, rating, hasNote = false }) {
  const parts = [name];
  if (isValidRating(rating)) {
    parts.push(`별점 ${rating}점`);
  } else {
    parts.push('미평가');
  }
  if (hasNote) {
    parts.push('메모 있음');
  }
  return parts.join(', ');
}
