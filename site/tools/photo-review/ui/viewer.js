import { getFileExtension } from '../core/keys.js';
import { formatNumber, getPhotoKindLabel } from './format.js';

function getDecodeFailureReason(pathOrName) {
  const ext = getFileExtension(pathOrName);
  if (ext === 'heic' || ext === 'heif') {
    return '이 브라우저는 HEIC 형식을 직접 표시할 수 없습니다. 현재는 Safari 17 이상에서만 볼 수 있습니다.';
  }
  return '사진을 디코딩할 수 없습니다. 파일이 손상되었거나 브라우저가 지원하지 않는 형식일 수 있습니다.';
}

export function createViewer({
  stageEl,
  imgEl,
  errorCardEl,
  errorKindEl,
  errorNameEl,
  errorReasonEl,
  emptyCardEl,
  emptyMessageEl,
  emptyOpenBtnEl,
  captionEl,
  captionNameEl,
  captionCounterEl,
  captionOutsideEl,
  prevBtnEl,
  nextBtnEl,
  onPrev,
  onNext,
  onOpenOtherFolder,
  onClearFilter,
  onPhotoLoaded,
}) {
  let loadToken = 0;
  let activeObjectUrl = null;

  const revokeActiveUrl = () => {
    if (activeObjectUrl) {
      URL.revokeObjectURL(activeObjectUrl);
      activeObjectUrl = null;
    }
  };

  const focusStage = () => {
    stageEl.focus({ preventScroll: true });
  };

  prevBtnEl.addEventListener('click', (event) => {
    onPrev?.();
    if (event.detail > 0) {
      focusStage();
    }
  });

  nextBtnEl.addEventListener('click', (event) => {
    onNext?.();
    if (event.detail > 0) {
      focusStage();
    }
  });

  emptyOpenBtnEl.addEventListener('click', () => {
    if (emptyOpenBtnEl.dataset.action === 'clear-filter') {
      onClearFilter?.();
    } else {
      onOpenOtherFolder?.();
    }
  });

  const updateNavButtons = (index, total) => {
    const hasPhotos = total > 0;
    prevBtnEl.disabled = !hasPhotos || index <= 0;
    nextBtnEl.disabled = !hasPhotos || index >= total - 1;
  };

  const showErrorCard = (entry, reason) => {
    imgEl.hidden = true;
    imgEl.removeAttribute('src');
    imgEl.alt = '';
    revokeActiveUrl();

    errorKindEl.textContent = getPhotoKindLabel(entry.relPath || entry.name);
    errorNameEl.textContent = entry.name;
    errorReasonEl.textContent = reason;
    errorCardEl.hidden = false;
  };

  const showPhoto = async (entry, index, total) => {
    const token = ++loadToken;

    emptyCardEl.hidden = true;
    updateNavButtons(index, total);

    captionNameEl.textContent = entry.name;
    captionCounterEl.textContent = `${formatNumber(index + 1)} / ${formatNumber(total)}`;
    captionOutsideEl.hidden = !entry.outOfFilter;
    captionEl.hidden = false;

    let objectUrl = null;
    try {
      const file = await entry.getFile();
      if (token !== loadToken) return;

      objectUrl = URL.createObjectURL(file);
      const preloader = new Image();
      preloader.src = objectUrl;
      await preloader.decode();

      if (token !== loadToken) {
        URL.revokeObjectURL(objectUrl);
        return;
      }

      const previousUrl = activeObjectUrl;
      activeObjectUrl = objectUrl;

      errorCardEl.hidden = true;
      imgEl.src = objectUrl;
      imgEl.alt = entry.name;
      imgEl.hidden = false;

      if (previousUrl && previousUrl !== objectUrl) {
        URL.revokeObjectURL(previousUrl);
      }

      onPhotoLoaded?.({
        relPath: entry.relPath,
        ok: true,
        width: preloader.naturalWidth,
        height: preloader.naturalHeight,
      });
    } catch {
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
      if (token !== loadToken) return;

      showErrorCard(entry, getDecodeFailureReason(entry.relPath || entry.name));
      onPhotoLoaded?.({
        relPath: entry.relPath,
        ok: false,
        width: null,
        height: null,
      });
    }
  };

  const showEmpty = (
    message = '이 폴더에는 파일이 없습니다.',
    { clearFilter = false } = {},
  ) => {
    loadToken += 1;
    revokeActiveUrl();

    imgEl.hidden = true;
    imgEl.removeAttribute('src');
    imgEl.alt = '';
    errorCardEl.hidden = true;
    captionEl.hidden = true;
    captionOutsideEl.hidden = true;

    emptyMessageEl.textContent = message;
    emptyOpenBtnEl.textContent = clearFilter ? '필터 해제' : '다른 폴더 선택';
    emptyOpenBtnEl.dataset.action = clearFilter
      ? 'clear-filter'
      : 'open-folder';
    emptyCardEl.hidden = false;
    updateNavButtons(0, 0);
  };

  const reset = () => {
    loadToken += 1;
    revokeActiveUrl();

    imgEl.hidden = true;
    imgEl.removeAttribute('src');
    imgEl.alt = '';
    errorCardEl.hidden = true;
    emptyCardEl.hidden = true;
    captionEl.hidden = true;
    captionOutsideEl.hidden = true;
    updateNavButtons(0, 0);
  };

  const updateCaptionOutside = (isOutside) => {
    captionOutsideEl.hidden = !isOutside;
  };

  return {
    showPhoto,
    showEmpty,
    reset,
    updateCaptionOutside,
    focusStage,
  };
}
