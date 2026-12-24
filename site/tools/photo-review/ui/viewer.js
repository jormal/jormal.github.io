import { getFileExtension } from '../core/keys.js';
import { formatNumber, getPhotoKindLabel } from './format.js';
import {
  CLEAR_FILTER_BUTTON_LABEL,
  getPhotoDecodeFailureMessage,
  OPEN_OTHER_FOLDER_BUTTON_LABEL,
  VIEWER_EMPTY_FOLDER_MESSAGE,
} from './messages.js';
import { createZoom } from './zoom.js';

function hasDimensions(source) {
  return Boolean(source?.width > 0 && source?.height > 0);
}

export function createViewer({
  stageEl,
  mediaViewportEl,
  imgEl,
  errorCardEl,
  errorKindEl,
  errorNameEl,
  errorReasonEl,
  emptyCardEl,
  emptyMessageEl,
  emptyOpenBtn,
  captionEl,
  captionNameEl,
  captionCounterEl,
  captionOutsideEl,
  originalLoadingEl,
  zoomControlsEl,
  zoomOutBtnEl,
  zoomLabelEl,
  zoomInBtnEl,
  zoomFitBtnEl,
  zoomOneToOneBtnEl,
  prevBtnEl,
  nextBtnEl,
  onPrev,
  onNext,
  onOpenOtherFolder,
  onClearFilter,
  onRequestOriginal,
  onPhotoLoaded,
}) {
  let activePath = null;
  let activeEntry = null;
  let originalReady = false;
  const zoom = createZoom({
    stageEl,
    mediaViewportEl,
    imgEl,
    controlsEl: zoomControlsEl,
    originalLoadingEl,
    zoomOutBtnEl,
    zoomLabelEl,
    zoomInBtnEl,
    zoomFitBtnEl,
    zoomOneToOneBtnEl,
  });

  const focusStage = () => stageEl.focus({ preventScroll: true });
  const setDisplayedSource = (source) => {
    if (!source?.url || !hasDimensions(source)) return false;
    imgEl.src = source.url;
    imgEl.style.width = `${source.width}px`;
    imgEl.style.height = `${source.height}px`;
    imgEl.alt = activeEntry?.name ?? '';
    imgEl.hidden = false;
    errorCardEl.hidden = true;
    return zoom.show({ dimensions: source, isOriginal: originalReady });
  };
  const updateNavButtons = (index, total) => {
    const hasPhotos = total > 0;
    prevBtnEl.disabled = !hasPhotos || index <= 0;
    nextBtnEl.disabled = !hasPhotos || index >= total - 1;
  };
  const showErrorCard = (entry, reason) => {
    activePath = entry?.relPath ?? null;
    activeEntry = entry;
    zoom.clear({ remember: true });
    originalReady = false;
    imgEl.hidden = true;
    imgEl.removeAttribute('src');
    imgEl.alt = '';
    errorKindEl.textContent = getPhotoKindLabel(entry.relPath || entry.name);
    errorNameEl.textContent = entry.name;
    errorReasonEl.textContent = reason;
    errorCardEl.hidden = false;
  };
  const showPhoto = (entry, index, total, { thumbnail, original } = {}) => {
    activePath = entry.relPath;
    activeEntry = entry;
    originalReady = Boolean(original?.url);
    emptyCardEl.hidden = true;
    updateNavButtons(index, total);
    captionNameEl.textContent = entry.name;
    captionCounterEl.textContent = `${formatNumber(index + 1)} / ${formatNumber(total)}`;
    captionOutsideEl.hidden = !entry.outOfFilter;
    captionEl.hidden = false;
    const source = originalReady ? original : thumbnail;
    if (hasDimensions(source)) setDisplayedSource(source);
    onRequestOriginal?.(entry);
  };
  const showOriginal = (relPath, source) => {
    if (!hasDimensions(source)) return;
    if (relPath !== activePath) {
      onPhotoLoaded?.({
        relPath,
        ok: true,
        width: source.width,
        height: source.height,
      });
      return;
    }
    originalReady = true;
    setDisplayedSource(source);
    onPhotoLoaded?.({
      relPath,
      ok: true,
      width: source.width,
      height: source.height,
    });
  };
  const showOriginalFailure = (relPath) => {
    if (relPath !== activePath || !activeEntry) return;
    showErrorCard(
      activeEntry,
      getPhotoDecodeFailureMessage(
        getFileExtension(activeEntry.relPath || activeEntry.name),
      ),
    );
    onPhotoLoaded?.({ relPath, ok: false, width: null, height: null });
  };
  const updateThumbnail = (relPath, source) => {
    if (relPath !== activePath || originalReady || !hasDimensions(source)) {
      return;
    }
    setDisplayedSource(source);
  };

  prevBtnEl.addEventListener('click', (event) => {
    onPrev?.();
    if (event.detail > 0) focusStage();
  });
  nextBtnEl.addEventListener('click', (event) => {
    onNext?.();
    if (event.detail > 0) focusStage();
  });
  emptyOpenBtn.addEventListener('click', () => {
    if (emptyOpenBtn.dataset.action === 'clear-filter') onClearFilter?.();
    else onOpenOtherFolder?.();
  });

  const showEmpty = (
    message = VIEWER_EMPTY_FOLDER_MESSAGE,
    { clearFilter = false } = {},
  ) => {
    activePath = null;
    activeEntry = null;
    zoom.clear({ remember: true });
    originalReady = false;
    imgEl.hidden = true;
    imgEl.removeAttribute('src');
    imgEl.alt = '';
    errorCardEl.hidden = true;
    captionEl.hidden = true;
    captionOutsideEl.hidden = true;
    emptyMessageEl.textContent = message;
    emptyOpenBtn.textContent = clearFilter
      ? CLEAR_FILTER_BUTTON_LABEL
      : OPEN_OTHER_FOLDER_BUTTON_LABEL;
    emptyOpenBtn.dataset.action = clearFilter ? 'clear-filter' : 'open-folder';
    emptyCardEl.hidden = false;
    updateNavButtons(0, 0);
  };

  return {
    showPhoto,
    showOriginal,
    showOriginalFailure,
    updateThumbnail,
    showEmpty,
    reset: () => {
      showEmpty('', {});
      zoom.reset();
    },
    updateCaptionOutside: (isOutside) => {
      captionOutsideEl.hidden = !isOutside;
    },
    focusStage,
    toggleZoom: zoom.toggleZoom,
    zoomIn: zoom.zoomIn,
    zoomOut: zoom.zoomOut,
    panLeft: zoom.panLeft,
    panRight: zoom.panRight,
    panUp: zoom.panUp,
    panDown: zoom.panDown,
  };
}
