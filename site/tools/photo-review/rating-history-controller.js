import {
  cancelAutoAdvance,
  consumeAutoAdvance,
  createAutoAdvanceState,
  scheduleAutoAdvance,
} from './core/auto-advance.js';
import {
  createRatingHistory,
  pushRatingChange,
  redoRatingChange,
  undoRatingChange,
} from './core/rating-history.js';
import {
  formatHistoryAnnouncement,
  formatRatingAnnouncement,
  formatRatingConfirmation,
} from './ui/messages.js';

export function createRatingHistoryController({
  session,
  getPhotoByPath,
  getActivePhoto,
  getCurrentPath,
  getView,
  getCurrentIndex,
  getPhotoCount,
  isNoteFocused,
  goToPhotoIndex,
  revealPhotoPath,
  onRatingApplied,
  applyEditStatus,
  onShowConfirmation,
  onHideConfirmation,
  onAnnounce,
  onAutoAdvanceChange,
}) {
  let history = createRatingHistory();
  let autoAdvance = true;
  let autoState = createAutoAdvanceState();
  let autoTimerId = null;
  const clearAutoAdvance = () => {
    if (autoTimerId !== null) {
      clearTimeout(autoTimerId);
      autoTimerId = null;
    }
    autoState = cancelAutoAdvance(autoState);
  };

  const applyRating = (photo, rating) => {
    const result = session.updateRating(photo, rating);
    onRatingApplied?.(photo.relPath);
    applyEditStatus(result);
    return result;
  };

  const scheduleAdvance = (photo, rating, noteFocused = false) => {
    const scheduled = scheduleAutoAdvance(autoState, {
      autoAdvance,
      rating,
      view: getView(),
      noteFocused: noteFocused || isNoteFocused(),
      currentIndex: getCurrentIndex(),
      photoCount: getPhotoCount(),
      relPath: photo.relPath,
    });
    clearAutoAdvance();
    autoState = scheduled.state;
    if (!scheduled.request) return;
    autoTimerId = setTimeout(() => {
      autoTimerId = null;
      const consumed = consumeAutoAdvance(autoState);
      autoState = consumed.state;
      if (consumed.request && getCurrentPath() === consumed.request.relPath) {
        goToPhotoIndex(consumed.request.nextIndex, { isAutoAdvance: true });
      }
    }, scheduled.request.delayMs);
  };

  const rate = (rating, { noteFocused = false } = {}) => {
    clearAutoAdvance();
    const photo = getActivePhoto();
    if (!photo || session.isReadOnly()) return false;
    const previousRating = session.getPhotoReview(photo.relPath).rating;
    if (previousRating !== rating) {
      applyRating(photo, rating);
      history = pushRatingChange(history, {
        relPath: photo.relPath,
        previousRating,
        nextRating: rating,
      });
      onShowConfirmation?.(formatRatingConfirmation(photo.name, rating));
      onAnnounce?.(formatRatingAnnouncement(photo.name, rating));
    }
    scheduleAdvance(photo, rating, noteFocused);
    return true;
  };

  const applyHistory = (isRedo) => {
    clearAutoAdvance();
    if (session.isReadOnly()) return false;
    let operation = isRedo
      ? redoRatingChange(history)
      : undoRatingChange(history);
    while (operation.change) {
      history = operation.history;
      const photo = getPhotoByPath(operation.change.relPath);
      if (photo) {
        applyRating(photo, operation.rating);
        revealPhotoPath(operation.change.relPath);
        const name = photo.name;
        const message = formatHistoryAnnouncement(
          name,
          operation.rating,
          isRedo,
        );
        onShowConfirmation?.(message);
        onAnnounce?.(message);
        return true;
      }
      operation = isRedo
        ? redoRatingChange(history)
        : undoRatingChange(history);
    }
    return false;
  };

  const setAutoAdvance = (nextValue) => {
    autoAdvance = Boolean(nextValue);
    if (!autoAdvance) clearAutoAdvance();
  };

  return {
    rate,
    undo: () => applyHistory(false),
    redo: () => applyHistory(true),
    toggleAutoAdvance: () => onAutoAdvanceChange?.(!autoAdvance),
    cancelAutoAdvance: clearAutoAdvance,
    setAutoAdvance,
    reset: () => {
      clearAutoAdvance();
      history = createRatingHistory();
      onHideConfirmation?.();
    },
  };
}
