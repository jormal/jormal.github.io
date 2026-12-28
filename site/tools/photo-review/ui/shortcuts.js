import { ACTIONS, VIEWS, resolveKeyAction } from '../core/keymap.js';

function isTextInputElement(target) {
  if (!(target instanceof Element)) return false;
  const tagName = target.tagName;
  return (
    tagName === 'INPUT' ||
    tagName === 'TEXTAREA' ||
    target.isContentEditable === true
  );
}

function isSelectControl(target) {
  return target instanceof Element && target.tagName === 'SELECT';
}

function isInteractiveControl(target) {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest('button, a, [role="separator"], [role="radio"]'),
  );
}

const RATING_BY_ACTION = Object.freeze({
  [ACTIONS.RATE_1]: 1,
  [ACTIONS.RATE_2]: 2,
  [ACTIONS.RATE_3]: 3,
  [ACTIONS.RATE_4]: 4,
  [ACTIONS.RATE_5]: 5,
  [ACTIONS.RATE_CLEAR]: null,
});

export function bindShortcuts({
  isWorkspaceActive,
  getView,
  isModalOpen,
  isSingleKeyDisabled,
  isPopoverOpen,
  onClosePopover,
  hasPhotos,
  canEditActivePhoto,
  canOpenSelectedPhoto,
  onPrevPhoto,
  onNextPhoto,
  onNextUnrated,
  onPrevUnrated,
  onGridPrevRow,
  onGridNextRow,
  onFirstPhoto,
  onLastPhoto,
  onPrevFolder,
  onNextFolder,
  onToggleGridView,
  onToggleFilesView,
  onOpenSingleView,
  onRate,
  onToggleAutoAdvance,
  onUndo,
  onRedo,
  onToggleHelp,
  onCloseModal,
  onFocusNote,
  onExitNote,
  onSaveNoteAndNext,
  onFilterRating,
  onToggleFilterMode,
  onClearFilter,
  onToggleZoom,
  onZoomIn,
  onZoomOut,
  onPanLeft,
  onPanRight,
  onPanUp,
  onPanDown,
}) {
  const handleKeydown = (event) => {
    if (!isWorkspaceActive()) return;
    if (event.isComposing) return;

    const modalOpen = Boolean(isModalOpen?.());
    const target = event.target;
    const isTextInput = isTextInputElement(target);
    const isSelect = isSelectControl(target);
    const isEscape = event.code === 'Escape' || event.key === 'Escape';

    // Select controls retain their native key handling; Esc still exits the note view.
    if (isSelect && !isEscape) return;

    if (
      !modalOpen &&
      !isTextInput &&
      isPopoverOpen?.() &&
      (event.code === 'Escape' || event.key === 'Escape')
    ) {
      event.preventDefault();
      onClosePopover?.();
      return;
    }

    // Keep native Space/Enter activation on focused buttons, links, radios, and separators (D46).
    if (
      !modalOpen &&
      !isTextInput &&
      isInteractiveControl(target) &&
      (event.code === 'Space' ||
        event.code === 'Enter' ||
        event.key === 'Enter')
    ) {
      return;
    }

    const view = getView();
    const action = resolveKeyAction(event, {
      view,
      isTextInput: isTextInput || isSelect,
      isModalOpen: modalOpen,
      singleKeyDisabled: Boolean(isSingleKeyDisabled?.()),
    });

    if (!action) return;

    if (Object.prototype.hasOwnProperty.call(RATING_BY_ACTION, action)) {
      if (!canEditActivePhoto()) return;
      event.preventDefault();
      onRate?.(RATING_BY_ACTION[action]);
      return;
    }

    switch (action) {
      case ACTIONS.PREV_PHOTO:
        if (!hasPhotos()) return;
        event.preventDefault();
        onPrevPhoto?.();
        break;
      case ACTIONS.NEXT_PHOTO:
        if (!hasPhotos()) return;
        event.preventDefault();
        onNextPhoto?.();
        break;
      case ACTIONS.NEXT_UNRATED:
        if (!hasPhotos()) return;
        event.preventDefault();
        onNextUnrated?.();
        break;
      case ACTIONS.PREV_UNRATED:
        if (!hasPhotos()) return;
        event.preventDefault();
        onPrevUnrated?.();
        break;
      case ACTIONS.GRID_PREV_ROW:
        if (!hasPhotos()) return;
        event.preventDefault();
        onGridPrevRow?.();
        break;
      case ACTIONS.GRID_NEXT_ROW:
        if (!hasPhotos()) return;
        event.preventDefault();
        onGridNextRow?.();
        break;
      case ACTIONS.FIRST_PHOTO:
        if (!hasPhotos()) return;
        event.preventDefault();
        onFirstPhoto?.();
        break;
      case ACTIONS.LAST_PHOTO:
        if (!hasPhotos()) return;
        event.preventDefault();
        onLastPhoto?.();
        break;
      case ACTIONS.PREV_FOLDER:
        if (!hasPhotos()) return;
        event.preventDefault();
        onPrevFolder?.();
        break;
      case ACTIONS.NEXT_FOLDER:
        if (!hasPhotos()) return;
        event.preventDefault();
        onNextFolder?.();
        break;
      case ACTIONS.TOGGLE_GRID_VIEW:
        event.preventDefault();
        onToggleGridView?.();
        break;
      case ACTIONS.TOGGLE_FILES_VIEW:
        event.preventDefault();
        onToggleFilesView?.();
        break;
      case ACTIONS.OPEN_SINGLE_VIEW:
        if (
          (view === VIEWS.FILES || view === VIEWS.GRID) &&
          canOpenSelectedPhoto()
        ) {
          event.preventDefault();
          onOpenSingleView?.();
        }
        break;
      case ACTIONS.TOGGLE_AUTO_ADVANCE:
        event.preventDefault();
        onToggleAutoAdvance?.();
        break;
      case ACTIONS.UNDO:
        if (!canEditActivePhoto()) return;
        event.preventDefault();
        onUndo?.();
        break;
      case ACTIONS.REDO:
        if (!canEditActivePhoto()) return;
        event.preventDefault();
        onRedo?.();
        break;
      case ACTIONS.TOGGLE_HELP:
        event.preventDefault();
        onToggleHelp?.();
        break;
      case ACTIONS.FOCUS_NOTE:
        if (!canEditActivePhoto()) return;
        event.preventDefault();
        onFocusNote?.();
        break;
      case ACTIONS.EXIT_NOTE:
        event.preventDefault();
        onExitNote?.();
        break;
      case ACTIONS.SAVE_NOTE_NEXT:
        event.preventDefault();
        onSaveNoteAndNext?.();
        break;
      case ACTIONS.FILTER_RATING_1:
      case ACTIONS.FILTER_RATING_2:
      case ACTIONS.FILTER_RATING_3:
      case ACTIONS.FILTER_RATING_4:
      case ACTIONS.FILTER_RATING_5:
        event.preventDefault();
        onFilterRating?.(Number(action.slice(-1)));
        break;
      case ACTIONS.FILTER_UNRATED:
        event.preventDefault();
        onFilterRating?.(0);
        break;
      case ACTIONS.TOGGLE_FILTER_MODE:
        event.preventDefault();
        onToggleFilterMode?.();
        break;
      case ACTIONS.CLEAR_FILTER:
        event.preventDefault();
        onClearFilter?.();
        break;
      case ACTIONS.TOGGLE_ZOOM:
        if (view === VIEWS.SINGLE && onToggleZoom?.()) event.preventDefault();
        break;
      case ACTIONS.ZOOM_IN:
        if (view === VIEWS.SINGLE && onZoomIn?.()) event.preventDefault();
        break;
      case ACTIONS.ZOOM_OUT:
        if (view === VIEWS.SINGLE && onZoomOut?.()) event.preventDefault();
        break;
      case ACTIONS.PAN_LEFT:
        if (view === VIEWS.SINGLE && onPanLeft?.()) event.preventDefault();
        break;
      case ACTIONS.PAN_RIGHT:
        if (view === VIEWS.SINGLE && onPanRight?.()) event.preventDefault();
        break;
      case ACTIONS.PAN_UP:
        if (view === VIEWS.SINGLE && onPanUp?.()) event.preventDefault();
        break;
      case ACTIONS.PAN_DOWN:
        if (view === VIEWS.SINGLE && onPanDown?.()) event.preventDefault();
        break;
      case ACTIONS.CLOSE_MODAL:
        onCloseModal?.();
        break;
      default:
        // Actions belonging to later stages are ignored without preventing defaults.
        break;
    }
  };

  document.addEventListener('keydown', handleKeydown);
  return () => {
    document.removeEventListener('keydown', handleKeydown);
  };
}
