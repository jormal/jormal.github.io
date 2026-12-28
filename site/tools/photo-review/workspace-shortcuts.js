import { FILE_TREE_ROW_KINDS, findUnratedPhotoIndex } from './core/filter.js';
import { VIEWS } from './core/keymap.js';
import { getGridVerticalTargetIndex } from './core/viewport.js';
import { bindShortcuts } from './ui/shortcuts.js';

export function bindWorkspaceShortcuts({
  isWorkspaceActive,
  getView,
  isModalOpen,
  isSingleKeyDisabled,
  isPopoverOpen,
  onClosePopover,
  getPhotos,
  getCurrentIndex,
  getRatingsByPath,
  getGridColumns,
  getSelectedTreeRow,
  canEditActivePhoto,
  goToPhotoIndex,
  goToAdjacentFolder,
  setView,
  openPhotoInSingleView,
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
  onRate,
  onToggleAutoAdvance,
  onUndo,
  onRedo,
  onToggleHelp,
  onCloseModal,
  onFocusNote,
  flushNote,
  focusActiveView,
}) {
  const moveGridRow = (deltaRows) => {
    const target = getGridVerticalTargetIndex({
      currentIndex: getCurrentIndex(),
      columns: getGridColumns(),
      totalCount: getPhotos().length,
      deltaRows,
    });
    if (target >= 0) goToPhotoIndex(target);
  };

  const moveUnrated = (direction) => {
    const target = findUnratedPhotoIndex(
      getPhotos(),
      getRatingsByPath(),
      getCurrentIndex(),
      direction,
    );
    if (target >= 0) goToPhotoIndex(target);
  };

  return bindShortcuts({
    isWorkspaceActive,
    getView,
    isModalOpen,
    isSingleKeyDisabled,
    isPopoverOpen,
    onClosePopover,
    hasPhotos: () => getPhotos().length > 0,
    canEditActivePhoto,
    canOpenSelectedPhoto: () => {
      if (getView() === VIEWS.GRID) {
        const photos = getPhotos();
        const index = getCurrentIndex();
        return photos.length > 0 && index >= 0 && index < photos.length;
      }
      const selected = getSelectedTreeRow();
      return Boolean(selected && selected.kind === FILE_TREE_ROW_KINDS.PHOTO);
    },
    onPrevPhoto: () => goToPhotoIndex(getCurrentIndex() - 1),
    onNextPhoto: () => goToPhotoIndex(getCurrentIndex() + 1),
    onGridPrevRow: () => moveGridRow(-1),
    onGridNextRow: () => moveGridRow(1),
    onFirstPhoto: () => goToPhotoIndex(0),
    onLastPhoto: () => goToPhotoIndex(getPhotos().length - 1),
    onPrevFolder: () => goToAdjacentFolder(-1),
    onNextFolder: () => goToAdjacentFolder(1),
    onNextUnrated: () => moveUnrated(1),
    onPrevUnrated: () => moveUnrated(-1),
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
    onToggleGridView: () =>
      setView(getView() === VIEWS.GRID ? VIEWS.SINGLE : VIEWS.GRID, {
        focusContent: true,
      }),
    onToggleFilesView: () =>
      setView(getView() === VIEWS.FILES ? VIEWS.SINGLE : VIEWS.FILES, {
        focusContent: true,
      }),
    onOpenSingleView: () => {
      if (getView() === VIEWS.GRID) {
        const current = getPhotos()[getCurrentIndex()];
        if (current) openPhotoInSingleView(current.relPath);
        return;
      }
      const selected = getSelectedTreeRow();
      if (selected && selected.kind === FILE_TREE_ROW_KINDS.PHOTO) {
        openPhotoInSingleView(selected.relPath);
      }
    },
    onRate,
    onToggleAutoAdvance,
    onUndo,
    onRedo,
    onToggleHelp,
    onCloseModal,
    onFocusNote,
    onExitNote: () => {
      flushNote();
      focusActiveView();
    },
    onSaveNoteAndNext: () => {
      flushNote();
      const index = getCurrentIndex();
      if (index >= 0 && index < getPhotos().length - 1) {
        goToPhotoIndex(index + 1);
      }
      focusActiveView();
    },
  });
}
