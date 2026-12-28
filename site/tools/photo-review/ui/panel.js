import { MAX_RATING, MIN_RATING, isValidRating } from '../core/schema.js';
import {
  AUTO_ADVANCE_OFF_MESSAGE,
  AUTO_ADVANCE_ON_MESSAGE,
} from './messages.js';
import {
  formatByteSize,
  formatDateTime,
  formatFolderCounts,
  formatNumber,
} from './format.js';

const PANEL_MIN_WIDTH = 320;
const PANEL_MAX_WIDTH = 520;
const PANEL_DEFAULT_WIDTH = 360;
const KEYBOARD_STEP_PX = 16;
const KEYBOARD_LARGE_STEP_PX = 40;
const NOTE_SAVE_DEBOUNCE_MS = 400;

export function createInfoPanel({
  ratingSectionEl,
  ratingGroupEl,
  starButtons,
  ratingValueEl,
  ratingClearBtnEl,
  autoAdvanceBtnEl,
  noteSectionEl,
  noteInputEl,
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
  onRate,
  onToggleAutoAdvance,
  onNoteCommit,
}) {
  let activePhotoPath = null;
  let isEditable = false;
  let noteDirty = false;
  let noteTimerId = null;
  let ratingStartedFromNote = false;

  const cancelNoteTimer = () => {
    if (noteTimerId !== null) {
      clearTimeout(noteTimerId);
      noteTimerId = null;
    }
  };

  const flushNote = () => {
    cancelNoteTimer();
    if (!noteDirty || !activePhotoPath || !isEditable) {
      noteDirty = false;
      return;
    }
    const targetPath = activePhotoPath;
    const nextNote = noteInputEl.value;
    noteDirty = false;
    onNoteCommit?.(targetPath, nextNote);
  };

  const renderRatingControls = (rating, { disabled, showValue }) => {
    const hasRating = showValue && isValidRating(rating);
    const focusableRating = hasRating ? rating : MIN_RATING;

    ratingGroupEl.setAttribute('aria-disabled', disabled ? 'true' : 'false');

    for (const button of starButtons) {
      const starNumber = Number(button.dataset.rating);
      const isFilled = hasRating && starNumber <= rating;
      const isChecked = hasRating && starNumber === rating;
      button.textContent = isFilled ? '★' : '☆';
      button.classList.toggle('is-filled', isFilled);
      button.setAttribute('aria-checked', isChecked ? 'true' : 'false');
      button.disabled = disabled;
      button.tabIndex = !disabled && starNumber === focusableRating ? 0 : -1;
    }

    if (!showValue) {
      ratingValueEl.textContent = '—';
    } else if (hasRating) {
      ratingValueEl.textContent = `${rating} / ${MAX_RATING}`;
    } else {
      ratingValueEl.textContent = '미평가';
    }

    ratingClearBtnEl.disabled = disabled || !hasRating;
  };

  const setReviewDisabled = (disabled) => {
    ratingSectionEl.classList.toggle('is-disabled', disabled);
    noteSectionEl.classList.toggle('is-disabled', disabled);
    noteInputEl.disabled = disabled;
  };

  const clearReviewArea = () => {
    flushNote();
    activePhotoPath = null;
    isEditable = false;

    setReviewDisabled(true);
    renderRatingControls(null, { disabled: true, showValue: false });
    noteInputEl.value = '';
  };

  const fillFileDetails = (entry) => {
    detailsEl.hidden = false;
    sizeRowEl.hidden = false;
    modifiedRowEl.hidden = false;

    nameEl.textContent = entry.name;
    sizeEl.textContent = formatByteSize(entry.size);
    pathEl.textContent = entry.relPath;
    modifiedEl.textContent = formatDateTime(entry.lastModified);
  };

  for (const button of starButtons) {
    button.addEventListener('pointerdown', () => {
      ratingStartedFromNote = document.activeElement === noteInputEl;
    });
    button.addEventListener('click', () => {
      if (!isEditable || !activePhotoPath) return;
      const selected = Number(button.dataset.rating);
      onRate?.(selected, { noteFocused: ratingStartedFromNote });
      ratingStartedFromNote = false;
    });

    button.addEventListener('keydown', (event) => {
      if (!isEditable || !activePhotoPath) return;
      const currentStar = Number(button.dataset.rating);
      let targetStar = null;

      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
        targetStar = currentStar >= MAX_RATING ? MIN_RATING : currentStar + 1;
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        targetStar = currentStar <= MIN_RATING ? MAX_RATING : currentStar - 1;
      } else if (event.key === 'Home') {
        targetStar = MIN_RATING;
      } else if (event.key === 'End') {
        targetStar = MAX_RATING;
      }

      if (targetStar !== null) {
        event.preventDefault();
        event.stopPropagation();
        onRate?.(targetStar);
        const nextBtn = starButtons[targetStar - MIN_RATING];
        nextBtn?.focus({ preventScroll: true });
      }
    });
  }

  ratingClearBtnEl.addEventListener('click', () => {
    if (!isEditable || !activePhotoPath) return;
    onRate?.(null, { noteFocused: document.activeElement === noteInputEl });
  });

  autoAdvanceBtnEl.addEventListener('click', () => onToggleAutoAdvance?.());

  noteInputEl.addEventListener('input', () => {
    if (!isEditable || !activePhotoPath) return;
    noteDirty = true;
    cancelNoteTimer();
    noteTimerId = setTimeout(() => {
      noteTimerId = null;
      flushNote();
    }, NOTE_SAVE_DEBOUNCE_MS);
  });

  noteInputEl.addEventListener('blur', () => {
    flushNote();
  });

  const showPhoto = (
    entry,
    resolution = null,
    review = { rating: null, note: '' },
    { readOnly = false } = {},
  ) => {
    const isSamePhoto = activePhotoPath === entry.relPath;
    if (!isSamePhoto) {
      flushNote();
      activePhotoPath = entry.relPath;
    }

    isEditable = !readOnly;
    const rating = review?.rating ?? null;
    const note = typeof review?.note === 'string' ? review.note : '';

    setReviewDisabled(readOnly);
    renderRatingControls(rating, { disabled: readOnly, showValue: true });

    const preserveTypedNote =
      isSamePhoto && (noteDirty || document.activeElement === noteInputEl);
    if (!preserveTypedNote) {
      noteInputEl.value = note;
      noteDirty = false;
      cancelNoteTimer();
    }

    emptyEl.hidden = true;
    nonPhotoNoticeEl.hidden = true;
    folderSummaryRowEl.hidden = true;

    fillFileDetails(entry);

    if (resolution && resolution.width > 0 && resolution.height > 0) {
      resolutionEl.textContent = `${formatNumber(resolution.width)} × ${formatNumber(resolution.height)}`;
      resolutionRowEl.hidden = false;
    } else {
      resolutionEl.textContent = '';
      resolutionRowEl.hidden = true;
    }
  };

  const updatePhotoReview = (
    relPath,
    review = { rating: null, note: '' },
    { readOnly = false } = {},
  ) => {
    if (activePhotoPath !== relPath) return;
    isEditable = !readOnly;
    setReviewDisabled(readOnly);
    renderRatingControls(review?.rating ?? null, {
      disabled: readOnly,
      showValue: true,
    });
    if (!noteDirty && document.activeElement !== noteInputEl) {
      noteInputEl.value = typeof review?.note === 'string' ? review.note : '';
    }
  };

  const showNonPhoto = (entry) => {
    clearReviewArea();

    emptyEl.hidden = true;
    folderSummaryRowEl.hidden = true;
    resolutionRowEl.hidden = true;
    resolutionEl.textContent = '';

    nonPhotoNoticeEl.textContent = '사진이 아니어서 평가할 수 없습니다';
    nonPhotoNoticeEl.hidden = false;

    fillFileDetails(entry);
  };

  const showFolder = (row) => {
    clearReviewArea();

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
    clearReviewArea();

    detailsEl.hidden = true;
    nonPhotoNoticeEl.hidden = true;
    emptyEl.textContent = message;
    emptyEl.hidden = false;
  };

  const focusNote = () => {
    if (!isEditable || noteInputEl.disabled) return false;
    noteInputEl.focus({ preventScroll: true });
    const end = noteInputEl.value.length;
    noteInputEl.setSelectionRange(end, end);
    return true;
  };

  const setAutoAdvance = (enabled) => {
    autoAdvanceBtnEl.textContent = enabled
      ? AUTO_ADVANCE_ON_MESSAGE
      : AUTO_ADVANCE_OFF_MESSAGE;
    autoAdvanceBtnEl.setAttribute('aria-pressed', enabled ? 'true' : 'false');
  };

  return {
    showPhoto,
    updatePhotoReview,
    showNonPhoto,
    showFolder,
    showEmpty,
    flushNote,
    focusNote,
    setAutoAdvance,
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
