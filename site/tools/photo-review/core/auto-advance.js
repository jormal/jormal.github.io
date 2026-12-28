import { VIEWS } from './keymap.js';
import { isValidRating } from './schema.js';

export const AUTO_ADVANCE_DELAY_MS = 150;

export function createAutoAdvanceState() {
  return { pending: null };
}

export function scheduleAutoAdvance(state, options = {}) {
  const canSchedule =
    options.autoAdvance === true &&
    isValidRating(options.rating) &&
    (options.view === VIEWS.SINGLE || options.view === VIEWS.GRID) &&
    options.noteFocused !== true &&
    Number.isInteger(options.currentIndex) &&
    Number.isInteger(options.photoCount) &&
    options.currentIndex >= 0 &&
    options.currentIndex < options.photoCount - 1 &&
    typeof options.relPath === 'string' &&
    options.relPath.length > 0;

  const request = canSchedule
    ? {
        relPath: options.relPath,
        nextIndex: options.currentIndex + 1,
        delayMs: AUTO_ADVANCE_DELAY_MS,
      }
    : null;
  return { state: { pending: request }, request };
}

export function cancelAutoAdvance() {
  return createAutoAdvanceState();
}

export function consumeAutoAdvance(state) {
  const request = state?.pending ?? null;
  return { state: createAutoAdvanceState(), request };
}
