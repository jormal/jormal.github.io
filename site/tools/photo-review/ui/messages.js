import { READ_ONLY_REASONS } from '../core/status.js';
import { formatNumber } from './format.js';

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
