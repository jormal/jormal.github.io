import { formatByteSize, formatFolderCounts, formatNumber } from './format.js';

const PANEL_MIN_WIDTH = 320;
const PANEL_MAX_WIDTH = 520;
const PANEL_DEFAULT_WIDTH = 360;
const KEYBOARD_STEP_PX = 16;
const KEYBOARD_LARGE_STEP_PX = 40;

const dateTimeFormatter = new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function formatModifiedTime(timestamp) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '—';
  return dateTimeFormatter.format(new Date(timestamp));
}

export function createInfoPanel({
  emptyEl,
  detailsEl,
  nonPhotoNoticeEl,
  nameEl,
  sizeRowEl,
  sizeEl,
  pathEl,
  resolutionRowEl,
  resolutionEl,
  modifiedRowEl,
  modifiedEl,
  folderSummaryRowEl,
  folderSummaryEl,
}) {
  const showPhoto = (entry, resolution = null) => {
    emptyEl.hidden = true;
    nonPhotoNoticeEl.hidden = true;
    folderSummaryRowEl.hidden = true;

    detailsEl.hidden = false;
    sizeRowEl.hidden = false;
    modifiedRowEl.hidden = false;

    nameEl.textContent = entry.name;
    sizeEl.textContent = formatByteSize(entry.size);
    pathEl.textContent = entry.relPath;
    modifiedEl.textContent = formatModifiedTime(entry.lastModified);

    if (resolution && resolution.width > 0 && resolution.height > 0) {
      resolutionEl.textContent = `${formatNumber(resolution.width)} × ${formatNumber(resolution.height)}`;
      resolutionRowEl.hidden = false;
    } else {
      resolutionEl.textContent = '';
      resolutionRowEl.hidden = true;
    }
  };

  const showNonPhoto = (entry) => {
    emptyEl.hidden = true;
    folderSummaryRowEl.hidden = true;
    resolutionRowEl.hidden = true;
    resolutionEl.textContent = '';

    nonPhotoNoticeEl.textContent = '사진이 아니어서 볼 수 없습니다';
    nonPhotoNoticeEl.hidden = false;

    detailsEl.hidden = false;
    sizeRowEl.hidden = false;
    modifiedRowEl.hidden = false;

    nameEl.textContent = entry.name;
    sizeEl.textContent = formatByteSize(entry.size);
    pathEl.textContent = entry.relPath;
    modifiedEl.textContent = formatModifiedTime(entry.lastModified);
  };

  const showFolder = (row) => {
    emptyEl.hidden = true;
    nonPhotoNoticeEl.hidden = true;
    sizeRowEl.hidden = true;
    resolutionRowEl.hidden = true;
    modifiedRowEl.hidden = true;

    detailsEl.hidden = false;
    folderSummaryRowEl.hidden = false;

    nameEl.textContent = row.name;
    pathEl.textContent = row.path;
    folderSummaryEl.textContent = formatFolderCounts(
      row.photoCount,
      row.otherCount,
    );
  };

  const showEmpty = (message = '표시할 파일이 없습니다.') => {
    detailsEl.hidden = true;
    nonPhotoNoticeEl.hidden = true;
    emptyEl.textContent = message;
    emptyEl.hidden = false;
  };

  return {
    showPhoto,
    showNonPhoto,
    showFolder,
    showEmpty,
  };
}

export function bindPanelResizer({
  separatorEl,
  containerEl,
  minWidth = PANEL_MIN_WIDTH,
  maxWidth = PANEL_MAX_WIDTH,
  defaultWidth = PANEL_DEFAULT_WIDTH,
}) {
  let width = defaultWidth;
  let dragging = false;
  let startX = 0;
  let startWidth = defaultWidth;

  const applyWidth = (nextWidth) => {
    width = Math.round(Math.min(maxWidth, Math.max(minWidth, nextWidth)));
    containerEl.style.setProperty('--pr-panel-width', `${width}px`);
    separatorEl.setAttribute('aria-valuenow', String(width));
  };

  applyWidth(defaultWidth);

  separatorEl.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    dragging = true;
    startX = event.clientX;
    startWidth = width;
    separatorEl.setPointerCapture(event.pointerId);
    separatorEl.classList.add('is-dragging');
    event.preventDefault();
  });

  separatorEl.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    const delta = startX - event.clientX;
    applyWidth(startWidth + delta);
  });

  const endDrag = (event) => {
    if (!dragging) return;
    dragging = false;
    separatorEl.classList.remove('is-dragging');
    if (
      event.pointerId !== undefined &&
      separatorEl.hasPointerCapture(event.pointerId)
    ) {
      separatorEl.releasePointerCapture(event.pointerId);
    }
  };

  separatorEl.addEventListener('pointerup', endDrag);
  separatorEl.addEventListener('pointercancel', endDrag);

  separatorEl.addEventListener('keydown', (event) => {
    const step = event.shiftKey ? KEYBOARD_LARGE_STEP_PX : KEYBOARD_STEP_PX;

    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      event.stopPropagation();
      applyWidth(width + step);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      event.stopPropagation();
      applyWidth(width - step);
    } else if (event.key === 'Home') {
      event.preventDefault();
      event.stopPropagation();
      applyWidth(minWidth);
    } else if (event.key === 'End') {
      event.preventDefault();
      event.stopPropagation();
      applyWidth(maxWidth);
    }
  });
}
