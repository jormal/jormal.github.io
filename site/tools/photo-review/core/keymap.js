export const VIEWS = Object.freeze({
  SINGLE: 'single',
  GRID: 'grid',
  FILES: 'files',
});

export const ACTIONS = Object.freeze({
  PREV_PHOTO: 'prev-photo',
  NEXT_PHOTO: 'next-photo',
  GRID_PREV_ROW: 'grid-prev-row',
  GRID_NEXT_ROW: 'grid-next-row',
  FIRST_PHOTO: 'first-photo',
  LAST_PHOTO: 'last-photo',
  PREV_FOLDER: 'prev-folder',
  NEXT_FOLDER: 'next-folder',
  NEXT_UNRATED: 'next-unrated',
  PREV_UNRATED: 'prev-unrated',
  TOGGLE_GRID_VIEW: 'toggle-grid-view',
  TOGGLE_FILES_VIEW: 'toggle-files-view',
  OPEN_SINGLE_VIEW: 'open-single-view',
  RATE_1: 'rate-1',
  RATE_2: 'rate-2',
  RATE_3: 'rate-3',
  RATE_4: 'rate-4',
  RATE_5: 'rate-5',
  RATE_CLEAR: 'rate-clear',
  TOGGLE_AUTO_ADVANCE: 'toggle-auto-advance',
  UNDO: 'undo',
  REDO: 'redo',
  FOCUS_NOTE: 'focus-note',
  EXIT_NOTE: 'exit-note',
  SAVE_NOTE_NEXT: 'save-note-next',
  TOGGLE_ZOOM: 'toggle-zoom',
  ZOOM_IN: 'zoom-in',
  ZOOM_OUT: 'zoom-out',
  PAN_LEFT: 'pan-left',
  PAN_RIGHT: 'pan-right',
  PAN_UP: 'pan-up',
  PAN_DOWN: 'pan-down',
  FILTER_RATING_1: 'filter-rating-1',
  FILTER_RATING_2: 'filter-rating-2',
  FILTER_RATING_3: 'filter-rating-3',
  FILTER_RATING_4: 'filter-rating-4',
  FILTER_RATING_5: 'filter-rating-5',
  FILTER_UNRATED: 'filter-unrated',
  TOGGLE_FILTER_MODE: 'toggle-filter-mode',
  CLEAR_FILTER: 'clear-filter',
  TOGGLE_HELP: 'toggle-help',
  CLOSE_MODAL: 'close-modal',
});

const RATE_BY_DIGIT_CODE = Object.freeze({
  Digit0: ACTIONS.RATE_CLEAR,
  Digit1: ACTIONS.RATE_1,
  Digit2: ACTIONS.RATE_2,
  Digit3: ACTIONS.RATE_3,
  Digit4: ACTIONS.RATE_4,
  Digit5: ACTIONS.RATE_5,
});

const FILTER_BY_DIGIT_CODE = Object.freeze({
  Digit0: ACTIONS.FILTER_UNRATED,
  Digit1: ACTIONS.FILTER_RATING_1,
  Digit2: ACTIONS.FILTER_RATING_2,
  Digit3: ACTIONS.FILTER_RATING_3,
  Digit4: ACTIONS.FILTER_RATING_4,
  Digit5: ACTIONS.FILTER_RATING_5,
});

const UNMODIFIED_LETTER_ACTIONS = Object.freeze({
  KeyK: ACTIONS.PREV_PHOTO,
  KeyJ: ACTIONS.NEXT_PHOTO,
  KeyU: ACTIONS.NEXT_UNRATED,
  KeyG: ACTIONS.TOGGLE_GRID_VIEW,
  KeyL: ACTIONS.TOGGLE_FILES_VIEW,
  KeyA: ACTIONS.TOGGLE_AUTO_ADVANCE,
  KeyM: ACTIONS.FOCUS_NOTE,
  KeyZ: ACTIONS.TOGGLE_ZOOM,
  KeyE: ACTIONS.TOGGLE_FILTER_MODE,
});

export function resolveKeyAction(event, context = {}) {
  if (!event || typeof event !== 'object') return null;

  const code = typeof event.code === 'string' ? event.code : '';
  const key = typeof event.key === 'string' ? event.key : '';
  const shiftKey = Boolean(event.shiftKey);
  const ctrlKey = Boolean(event.ctrlKey);
  const metaKey = Boolean(event.metaKey);
  const altKey = Boolean(event.altKey);
  const isComposing = Boolean(event.isComposing);
  const primaryMod = ctrlKey || metaKey;

  const isTextInput = Boolean(context.isTextInput);
  const isModalOpen = Boolean(context.isModalOpen);
  const singleKeyDisabled = Boolean(context.singleKeyDisabled);
  const view = context.view ?? VIEWS.SINGLE;

  const isEscape = code === 'Escape' || key === 'Escape';
  const isEnter = code === 'Enter' || key === 'Enter';

  if (isModalOpen) {
    if (isEscape && !primaryMod && !altKey && !shiftKey) {
      return ACTIONS.CLOSE_MODAL;
    }
    return null;
  }

  if (isTextInput) {
    if (isComposing) return null;
    if (isEscape && !primaryMod && !altKey && !shiftKey) {
      return ACTIONS.EXIT_NOTE;
    }
    if (isEnter && primaryMod && !altKey && !shiftKey) {
      return ACTIONS.SAVE_NOTE_NEXT;
    }
    return null;
  }

  if (altKey) return null;

  if (primaryMod) {
    // Only Cmd/Ctrl+Z and Shift+Cmd/Ctrl+Z are bound outside text inputs.
    if (code === 'KeyZ') {
      return shiftKey ? ACTIONS.REDO : ACTIONS.UNDO;
    }
    return null;
  }

  // Non-character navigation keys stay active even when single-key shortcuts are disabled.
  if (code === 'ArrowLeft' || key === 'ArrowLeft') {
    return shiftKey ? ACTIONS.PAN_LEFT : ACTIONS.PREV_PHOTO;
  }
  if (code === 'ArrowRight' || key === 'ArrowRight') {
    return shiftKey ? ACTIONS.PAN_RIGHT : ACTIONS.NEXT_PHOTO;
  }
  if (code === 'ArrowUp' || key === 'ArrowUp') {
    if (shiftKey) return ACTIONS.PAN_UP;
    return view === VIEWS.GRID ? ACTIONS.GRID_PREV_ROW : null;
  }
  if (code === 'ArrowDown' || key === 'ArrowDown') {
    if (shiftKey) return ACTIONS.PAN_DOWN;
    return view === VIEWS.GRID ? ACTIONS.GRID_NEXT_ROW : null;
  }
  if ((code === 'Home' || key === 'Home') && !shiftKey) {
    return ACTIONS.FIRST_PHOTO;
  }
  if ((code === 'End' || key === 'End') && !shiftKey) {
    return ACTIONS.LAST_PHOTO;
  }
  if (isEnter && !shiftKey) {
    return view === VIEWS.GRID || view === VIEWS.FILES
      ? ACTIONS.OPEN_SINGLE_VIEW
      : null;
  }
  if (isEscape) {
    return null;
  }

  if (singleKeyDisabled) {
    return null;
  }

  if (code === 'Space') {
    return shiftKey ? ACTIONS.PREV_PHOTO : ACTIONS.NEXT_PHOTO;
  }

  // Digits and letters are matched by physical key code so Korean IME stays usable (D47).
  if (Object.prototype.hasOwnProperty.call(RATE_BY_DIGIT_CODE, code)) {
    return shiftKey ? FILTER_BY_DIGIT_CODE[code] : RATE_BY_DIGIT_CODE[code];
  }

  if (code === 'KeyU' && shiftKey) {
    return ACTIONS.PREV_UNRATED;
  }

  if (
    !shiftKey &&
    Object.prototype.hasOwnProperty.call(UNMODIFIED_LETTER_ACTIONS, code)
  ) {
    return UNMODIFIED_LETTER_ACTIONS[code];
  }

  if (!shiftKey && (key === '[' || code === 'BracketLeft')) {
    return ACTIONS.PREV_FOLDER;
  }
  if (!shiftKey && (key === ']' || code === 'BracketRight')) {
    return ACTIONS.NEXT_FOLDER;
  }

  // Punctuation shortcuts (?, \, +, -) are matched by character value (D47).
  if (key === '?') {
    return ACTIONS.TOGGLE_HELP;
  }
  // Korean IME (especially macOS 2-set) emits '₩' for the backslash key; accept both by character value.
  if ((key === '\\' || key === '₩') && !shiftKey) {
    return ACTIONS.CLEAR_FILTER;
  }
  if (key === '+') {
    return ACTIONS.ZOOM_IN;
  }
  if (key === '-' && !shiftKey) {
    return ACTIONS.ZOOM_OUT;
  }

  return null;
}
