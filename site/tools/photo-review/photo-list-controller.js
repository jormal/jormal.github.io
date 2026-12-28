import {
  FILTER_MODES,
  SORT_FIELDS,
  SORT_ORDERS,
  createOutOfFilterState,
  filterAndSortPhotos,
  matchesRatingFilter,
  normalizePhotoViewState,
  normalizeRating,
  rebuildRatingState,
  sortPhotos,
  updateOutOfFilterOnNavigate,
  updateOutOfFilterOnRating,
} from './core/filter.js';
import { normalizeRelativePath } from './core/keys.js';

function ratingFor(getReview, path) {
  return getReview?.(path)?.rating ?? null;
}

function createRatingFilter(viewState) {
  return viewState.filter
    ? { ...viewState.filter, mode: viewState.mode }
    : null;
}

function updateCountsForRating(counts, previousRating, nextRating) {
  if (!counts || previousRating === nextRating) return counts;

  const previousKey = previousRating ?? 0;
  const nextKey = nextRating ?? 0;
  const byRating = { ...counts.byRating };
  byRating[previousKey] -= 1;
  byRating[nextKey] += 1;

  return {
    ...counts,
    unrated: byRating[0],
    rated: counts.total - byRating[0],
    byRating,
  };
}

function hasRetainedOutOfFilterPhoto(state) {
  return Boolean(state?.currentPath || state?.previousAutoAdvancePath);
}

export function createPhotoListController({
  getReview,
  getReviewsByPath,
} = {}) {
  let allPhotos = [];
  let photosByPath = new Map();
  let pathOrderedPhotos = [];
  let ratingsByPath = new Map();
  let viewState = normalizePhotoViewState();
  let outOfFilterState = createOutOfFilterState();
  let items = [];
  let counts = null;
  let matchedCount = 0;
  let ratingSortNeedsRebuild = false;

  const result = (overrides = {}) => ({
    items,
    counts,
    matchedCount,
    itemsChanged: false,
    summaryChanged: false,
    viewStateChanged: false,
    ...overrides,
  });

  const rebuild = () => {
    const next = filterAndSortPhotos(allPhotos, ratingsByPath, {
      filter: createRatingFilter(viewState),
      sort: viewState.sort,
      outOfFilterState,
    });
    items = next.items;
    counts = next.counts;
    matchedCount = next.matchedCount;
    ratingSortNeedsRebuild = false;
    return result({ itemsChanged: true, summaryChanged: true });
  };

  const rebuildRatings = () => {
    ratingsByPath = rebuildRatingState(
      allPhotos,
      getReviewsByPath?.(),
    ).ratingsByPath;
  };

  const findClosestMatchingPath = (currentPath) => {
    if (!currentPath) return items[0]?.relPath ?? null;
    if (items.some((item) => item.relPath === currentPath)) return currentPath;
    if (!viewState.filter) return items[0]?.relPath ?? null;

    const ratingFilter = createRatingFilter(viewState);
    const currentIndex = pathOrderedPhotos.findIndex(
      (photo) => photo.relPath === currentPath,
    );
    const matches = (photo) =>
      matchesRatingFilter(ratingFor(getReview, photo.relPath), ratingFilter);
    for (
      let index = currentIndex + 1;
      index < pathOrderedPhotos.length;
      index += 1
    ) {
      if (matches(pathOrderedPhotos[index])) {
        return pathOrderedPhotos[index].relPath;
      }
    }
    for (
      let index = Math.min(currentIndex - 1, pathOrderedPhotos.length - 1);
      index >= 0;
      index -= 1
    ) {
      if (matches(pathOrderedPhotos[index])) {
        return pathOrderedPhotos[index].relPath;
      }
    }
    return null;
  };

  const open = (photos, savedViewState, currentPath = null) => {
    allPhotos = Array.isArray(photos) ? photos : [];
    photosByPath = new Map(
      allPhotos.map((photo) => [normalizeRelativePath(photo.relPath), photo]),
    );
    pathOrderedPhotos = sortPhotos(allPhotos, null, {
      field: SORT_FIELDS.PATH,
      order: SORT_ORDERS.ASC,
    });
    rebuildRatings();
    viewState = normalizePhotoViewState(savedViewState);
    outOfFilterState = createOutOfFilterState();
    return { ...rebuild(), activePath: findClosestMatchingPath(currentPath) };
  };

  const setFilter = (filter, currentPath) => {
    const nextViewState = normalizePhotoViewState({ ...viewState, filter });
    const changed = nextViewState.filter?.rating !== viewState.filter?.rating;
    if (!changed) {
      return result({ activePath: findClosestMatchingPath(currentPath) });
    }

    viewState = nextViewState;
    outOfFilterState = createOutOfFilterState();
    return {
      ...rebuild(),
      activePath: findClosestMatchingPath(currentPath),
      viewStateChanged: true,
    };
  };

  const toggleFilter = (rating, currentPath) => {
    const active = viewState.filter;
    return setFilter(
      active?.rating === rating ? null : { rating },
      currentPath,
    );
  };

  const setFilterMode = (mode, currentPath) => {
    const nextMode =
      mode === FILTER_MODES.AT_LEAST
        ? FILTER_MODES.AT_LEAST
        : FILTER_MODES.EXACT;
    if (nextMode === viewState.mode) return result({ activePath: currentPath });

    viewState = normalizePhotoViewState({ ...viewState, mode: nextMode });
    if (!viewState.filter || viewState.filter.rating === 0) {
      return result({
        activePath: currentPath,
        summaryChanged: true,
        viewStateChanged: true,
      });
    }
    return {
      ...rebuild(),
      activePath: findClosestMatchingPath(currentPath),
      viewStateChanged: true,
    };
  };

  const toggleFilterMode = (currentPath) =>
    setFilterMode(
      viewState.mode === FILTER_MODES.AT_LEAST
        ? FILTER_MODES.EXACT
        : FILTER_MODES.AT_LEAST,
      currentPath,
    );

  const setSort = (field) => {
    const nextViewState = normalizePhotoViewState({
      ...viewState,
      sort: { field },
    });
    if (nextViewState.sort.field === viewState.sort.field) return result();

    viewState = nextViewState;
    return { ...rebuild(), viewStateChanged: true };
  };

  const onRatingChanged = (path) => {
    const normalizedPath = normalizeRelativePath(path);
    const previousRating = normalizeRating(ratingsByPath.get(normalizedPath));
    const nextRating = normalizeRating(ratingFor(getReview, path));
    ratingsByPath.set(normalizedPath, nextRating);

    const ratingFilter = createRatingFilter(viewState);
    const previouslyMatched = matchesRatingFilter(previousRating, ratingFilter);
    const matchesFilter = matchesRatingFilter(nextRating, ratingFilter);
    outOfFilterState = updateOutOfFilterOnRating(outOfFilterState, {
      path,
      matchesFilter,
    });
    counts = updateCountsForRating(counts, previousRating, nextRating);
    if (previouslyMatched !== matchesFilter) {
      matchedCount += matchesFilter ? 1 : -1;
    }
    if (
      viewState.sort.field === SORT_FIELDS.RATING &&
      previousRating !== nextRating
    ) {
      ratingSortNeedsRebuild = true;
    }

    const itemIndex = items.findIndex(
      (item) => item.relPath === normalizedPath,
    );
    if (matchesFilter && itemIndex < 0) return rebuild();
    let updatedItem = null;
    if (itemIndex >= 0) {
      updatedItem = {
        ...items[itemIndex],
        rating: nextRating,
        outOfFilter:
          !matchesFilter &&
          (outOfFilterState.currentPath === normalizedPath ||
            outOfFilterState.previousAutoAdvancePath === normalizedPath),
      };
      items = items.slice();
      items[itemIndex] = updatedItem;
    }

    return result({ summaryChanged: true, updatedItem });
  };

  const refreshRatings = (currentPath) => {
    rebuildRatings();
    if (currentPath) {
      const matchesFilter = matchesRatingFilter(
        ratingsByPath.get(normalizeRelativePath(currentPath)),
        createRatingFilter(viewState),
      );
      outOfFilterState = updateOutOfFilterOnRating(outOfFilterState, {
        path: currentPath,
        matchesFilter,
      });
    }
    return { ...rebuild(), activePath: findClosestMatchingPath(currentPath) };
  };

  const onNavigate = (fromPath, toPath, { isAutoAdvance = false } = {}) => {
    const previousOutOfFilterState = outOfFilterState;
    outOfFilterState = updateOutOfFilterOnNavigate(outOfFilterState, {
      fromPath,
      toPath,
      isAutoAdvance,
      fromMatchesFilter: matchesRatingFilter(
        ratingFor(getReview, fromPath),
        createRatingFilter(viewState),
      ),
    });
    if (
      ratingSortNeedsRebuild ||
      hasRetainedOutOfFilterPhoto(previousOutOfFilterState) ||
      hasRetainedOutOfFilterPhoto(outOfFilterState)
    ) {
      return rebuild();
    }
    return result();
  };

  const retainPath = (path) => {
    if (!path || items.some((item) => item.relPath === path)) return result();
    outOfFilterState = updateOutOfFilterOnRating(outOfFilterState, {
      path,
      matchesFilter: false,
    });
    return rebuild();
  };

  const clear = (currentPath) => setFilter(null, currentPath);

  return {
    open,
    getAllPhotos: () => allPhotos,
    getPhotoByPath: (path) =>
      typeof path === 'string'
        ? (photosByPath.get(normalizeRelativePath(path)) ?? null)
        : null,
    getRatingsByPath: () => ratingsByPath,
    getViewState: () => viewState,
    setFilter,
    toggleFilter,
    setFilterMode,
    toggleFilterMode,
    setSort,
    onRatingChanged,
    refreshRatings,
    onNavigate,
    retainPath,
    clear,
  };
}
