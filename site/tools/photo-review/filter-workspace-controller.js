import { FILTER_EMPTY_MESSAGE } from './ui/messages.js';
import { renderFilterStatus } from './ui/filter-status.js';

export function createFilterWorkspaceController({
  photoList,
  getCurrentPath,
  setVisiblePhotos,
  setCurrentPath,
  updateVisiblePhoto,
  getRootName,
  getEmptyMessage,
  isWorkspaceActive,
  stripGrid,
  thumbnails,
  filterChipEl,
  gridEmptyClearBtnEl,
  ratingSummary,
  session,
  onShowCurrent,
  onFilterChanged,
  onBeforeChange,
}) {
  const sync = (result, activePath = getCurrentPath()) => {
    const viewState = photoList.getViewState();
    const hasFilter = Boolean(viewState.filter);

    if (result.itemsChanged) {
      setVisiblePhotos(result.items, activePath);
    } else {
      setCurrentPath(activePath);
    }
    if (result.updatedItem) {
      updateVisiblePhoto(result.updatedItem);
      if (isWorkspaceActive()) stripGrid.updatePhoto(result.updatedItem);
    }

    if (result.summaryChanged) {
      renderFilterStatus({
        filterChipEl,
        gridEmptyClearBtnEl,
        filter: viewState.filter,
        mode: viewState.mode,
        matchedCount: result.matchedCount,
      });
      ratingSummary.render({
        counts: result.counts,
        filter: viewState.filter,
        mode: viewState.mode,
        sort: viewState.sort,
        disabled: false,
      });
    }
    if (result.itemsChanged && isWorkspaceActive()) {
      const items = result.items;
      stripGrid.setPhotos({
        photos: items,
        rootName: getRootName(),
        currentIndex: activePath
          ? items.findIndex((item) => item.relPath === activePath)
          : items.length > 0
            ? 0
            : -1,
        emptyMessage: hasFilter ? FILTER_EMPTY_MESSAGE : getEmptyMessage(),
      });
      thumbnails.setPriorityOrder(items);
    }
    if (result.viewStateChanged) session.updateViewState(viewState);
    if (result.viewStateChanged) onFilterChanged?.(result.matchedCount ?? 0);
  };

  const apply = (result, activePath) => {
    sync(result, activePath);
    onShowCurrent();
  };

  const toggle = (rating) => {
    onBeforeChange?.();
    const result = photoList.toggleFilter(rating, getCurrentPath());
    apply(result, result.activePath);
  };

  const setMode = (mode) => {
    onBeforeChange?.();
    const result = photoList.setFilterMode(mode, getCurrentPath());
    apply(result, result.activePath ?? getCurrentPath());
  };

  const toggleMode = () => {
    onBeforeChange?.();
    const result = photoList.toggleFilterMode(getCurrentPath());
    apply(result, result.activePath ?? getCurrentPath());
  };

  const clear = () => {
    onBeforeChange?.();
    const result = photoList.clear(getCurrentPath());
    apply(result, result.activePath ?? getCurrentPath());
  };

  const sort = (field) => {
    onBeforeChange?.();
    const currentPath = getCurrentPath();
    apply(photoList.setSort(field), currentPath);
  };

  return { sync, toggle, setMode, toggleMode, clear, sort };
}
