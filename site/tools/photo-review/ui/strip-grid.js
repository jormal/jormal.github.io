import { VIEWS } from '../core/keymap.js';
import { isHeicPath } from '../core/keys.js';
import { isValidRating } from '../core/schema.js';
import {
  FILMSTRIP_TILE_SIZE,
  GRID_TILE_SIZE_MEDIUM,
  GRID_TILE_SIZE_SMALL,
  getGridFirstVisibleFolder,
  getGridVisibleRange,
  getHorizontalVisibleRange,
  hasFolderBoundaryBefore,
} from '../core/viewport.js';
import {
  GRID_EMPTY_NO_FILES_MESSAGE,
  formatFolderHeaderLabel,
  formatTileAriaLabel,
} from './messages.js';

const TILE_GAP_PX = 8;
const FILMSTRIP_PADDING_X_PX = 8;
const GRID_PADDING_PX = 12;
const FALLBACK_VIEWPORT_WIDTH_PX = 640;
const FALLBACK_VIEWPORT_HEIGHT_PX = 540;

const GRID_SIZES = Object.freeze({
  SMALL: 's',
  MEDIUM: 'm',
});

const tileRefsMap = new WeakMap();

function createHiddenSpan(className, text = '') {
  const el = document.createElement('span');
  el.className = className;
  if (text) el.textContent = text;
  el.setAttribute('aria-hidden', 'true');
  el.hidden = true;
  return el;
}

function setTileRect(tileEl, sizePx, transform) {
  tileEl.style.width = `${sizePx}px`;
  tileEl.style.height = `${sizePx}px`;
  tileEl.style.transform = transform;
}

function syncTileElement(
  tileEl,
  { photo, isCurrent, review, thumbState, markThumbnailUsed },
) {
  const refs = tileRefsMap.get(tileEl);
  if (!refs) return;

  const rating = isValidRating(review?.rating) ? review.rating : null;
  const hasNote = typeof review?.note === 'string' && review.note.length > 0;
  const isReady = thumbState?.status === 'ready' && Boolean(thumbState.url);

  tileEl.classList.toggle('is-current', isCurrent);
  tileEl.classList.toggle('is-ready', isReady);
  tileEl.classList.toggle('is-failed', thumbState?.status === 'failed');
  tileEl.setAttribute('aria-selected', isCurrent ? 'true' : 'false');
  tileEl.setAttribute(
    'aria-label',
    formatTileAriaLabel({ name: photo.name, rating, hasNote }),
  );
  tileEl.title = photo.name;

  if (isReady) {
    if (refs.imgEl.getAttribute('src') !== thumbState.url) {
      refs.imgEl.src = thumbState.url;
    }
    refs.imgEl.hidden = false;
    markThumbnailUsed?.(photo.relPath);
  } else {
    if (refs.imgEl.hasAttribute('src')) refs.imgEl.removeAttribute('src');
    refs.imgEl.hidden = true;
  }

  refs.heicLabelEl.hidden = isReady || !isHeicPath(photo.relPath);
  refs.ratingEl.textContent = rating !== null ? `★${rating}` : '';
  refs.ratingEl.hidden = rating === null;
  refs.noteEl.hidden = !hasNote;
  refs.outsideEl.hidden = !photo.outOfFilter;
}

function createTileElement(photo, index, idPrefix, className, hasBoundary) {
  const tileEl = document.createElement('div');
  tileEl.id = `${idPrefix}${index}`;
  tileEl.className = className;
  if (hasBoundary) tileEl.classList.add('has-folder-boundary');
  tileEl.setAttribute('role', 'option');
  tileEl.dataset.index = String(index);
  tileEl.dataset.path = photo.relPath;

  const surfaceEl = document.createElement('div');
  surfaceEl.className = 'pr-tile-surface';

  const imgEl = document.createElement('img');
  imgEl.className = 'pr-tile-img';
  imgEl.alt = '';
  imgEl.decoding = 'async';
  imgEl.draggable = false;
  imgEl.hidden = true;

  const heicLabelEl = createHiddenSpan('pr-tile-placeholder', 'HEIC');
  const ratingEl = createHiddenSpan('pr-tile-rating');
  const noteEl = createHiddenSpan('pr-tile-note', '✎');
  const outsideEl = createHiddenSpan('pr-tile-outside', '필터 밖');
  noteEl.title = '메모 있음';

  surfaceEl.append(imgEl, heicLabelEl, ratingEl, noteEl, outsideEl);
  tileEl.append(surfaceEl);
  tileRefsMap.set(tileEl, { imgEl, heicLabelEl, ratingEl, noteEl, outsideEl });
  return tileEl;
}

function setActiveDescendant(scrollEl, activeId) {
  if (activeId) {
    scrollEl.setAttribute('aria-activedescendant', activeId);
  } else {
    scrollEl.removeAttribute('aria-activedescendant');
  }
}

function slicePaths(photos, start, end) {
  return photos
    .slice(Math.max(0, start), Math.min(photos.length, end))
    .map((photo) => photo.relPath);
}

export function createStripGrid({
  filmstripEl,
  filmstripScrollEl,
  filmstripSpacerEl,
  filmstripTilesEl,
  gridViewEl,
  gridFolderHeaderEl,
  gridScrollEl,
  gridSpacerEl,
  gridTilesEl,
  gridEmptyEl,
  gridEmptyMessageEl,
  gridSizeSwitchEl,
  gridSizeSBtnEl,
  gridSizeMBtnEl,
  getReview,
  getThumbnailState,
  markThumbnailUsed,
  onSelectPhoto,
  onOpenPhoto,
  onViewportChange,
  onReturnFocusToStage,
}) {
  let photos = [];
  let rootName = '';
  let emptyMessage = GRID_EMPTY_NO_FILES_MESSAGE;
  let activeView = VIEWS.SINGLE;
  let currentIndex = -1;
  let gridSize = GRID_SIZES.MEDIUM;
  let gridColumns = 1;

  const focusGrid = () => gridScrollEl.focus({ preventScroll: true });

  const getGridTileSize = () =>
    gridSize === GRID_SIZES.SMALL
      ? GRID_TILE_SIZE_SMALL
      : GRID_TILE_SIZE_MEDIUM;

  const updateGridSizeButtons = () => {
    const isSmall = gridSize === GRID_SIZES.SMALL;
    gridSizeSwitchEl.hidden = activeView !== VIEWS.GRID;
    gridSizeSBtnEl.classList.toggle('is-active', isSmall);
    gridSizeSBtnEl.setAttribute('aria-pressed', isSmall ? 'true' : 'false');
    gridSizeMBtnEl.classList.toggle('is-active', !isSmall);
    gridSizeMBtnEl.setAttribute('aria-pressed', isSmall ? 'false' : 'true');
  };

  const createVirtualTileList = (cfg) => {
    const { view, scrollEl, spacerEl, tilesEl, padding } = cfg;
    const isHorizontal = cfg.axis === 'x';
    const scrollProp = isHorizontal ? 'scrollLeft' : 'scrollTop';
    const spacerProp = isHorizontal ? 'width' : 'height';
    const viewportSizeProp = isHorizontal ? 'clientWidth' : 'clientHeight';

    let rafId = null;
    let renderStart = -1;
    let renderEnd = -1;
    let visibleStart = -1;
    let visibleEnd = -1;
    let renderedLayoutKey = '';
    const tilesByPath = new Map();

    const cancelRaf = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const syncTile = (tileEl, photo, index) => {
      syncTileElement(tileEl, {
        photo,
        isCurrent: index === currentIndex,
        review: getReview?.(photo.relPath),
        thumbState: getThumbnailState?.(photo.relPath),
        markThumbnailUsed,
      });
    };

    const emitViewport = (range = null, renderedPaths = []) => {
      onViewportChange?.({
        view,
        visibleStart: range?.visibleStart ?? 0,
        visibleEnd: range?.visibleEnd ?? 0,
        renderedPaths: range
          ? (renderedPaths ??
            slicePaths(photos, range.renderStart, range.renderEnd))
          : [],
        visiblePaths: range
          ? slicePaths(photos, range.visibleStart, range.visibleEnd)
          : [],
        itemsPerScreen: range?.itemsPerScreen ?? 0,
      });
    };

    const clear = ({ resetScroll = false, force = false } = {}) => {
      cancelRaf();
      spacerEl.style[spacerProp] = '0px';
      if (force || renderStart !== -1 || tilesByPath.size > 0) {
        tilesEl.replaceChildren();
        tilesByPath.clear();
        renderStart = renderEnd = visibleStart = visibleEnd = -1;
        renderedLayoutKey = '';
      }
      if (resetScroll) scrollEl[scrollProp] = 0;
      setActiveDescendant(scrollEl, null);
    };

    const updateSelection = () => {
      let activeId = null;
      const targetPath = photos[currentIndex]?.relPath ?? null;
      for (const tileEl of tilesEl.children) {
        const isCurrent =
          targetPath !== null && tileEl.dataset.path === targetPath;
        tileEl.classList.toggle('is-current', isCurrent);
        tileEl.setAttribute('aria-selected', isCurrent ? 'true' : 'false');
        if (isCurrent) activeId = tileEl.id;
      }
      setActiveDescendant(scrollEl, activeId);
    };

    const scrollToIndex = (index) => {
      if (index < 0 || index >= photos.length) return;
      const viewSize = scrollEl[viewportSizeProp];
      if (viewSize <= 0) return;

      const tileSize = cfg.getTileSize();
      const stride = tileSize + TILE_GAP_PX;
      const availWidth = Math.max(0, scrollEl.clientWidth - padding * 2);
      const cols = isHorizontal
        ? 1
        : Math.max(1, Math.floor((availWidth + TILE_GAP_PX) / stride));
      const itemStart =
        padding + (isHorizontal ? index : Math.floor(index / cols)) * stride;
      const itemEnd = itemStart + tileSize;
      const viewStart = scrollEl[scrollProp];

      if (itemStart < viewStart + padding) {
        scrollEl[scrollProp] = Math.max(0, itemStart - padding);
      } else if (itemEnd > viewStart + viewSize - padding) {
        scrollEl[scrollProp] = Math.max(0, itemEnd - viewSize + padding);
      }
    };

    const render = ({ force = false } = {}) => {
      cancelRaf();
      const isActive = activeView === view;
      if (!isActive && !cfg.updateEmptyWhenInactive) return;

      if (photos.length === 0) {
        clear({ force });
        cfg.onEmptyChange?.(true);
        if (cfg.emitEmptyViewport) emitViewport();
        return;
      }

      cfg.onEmptyChange?.(false);
      if (!isActive) return;

      const tileSize = cfg.getTileSize();
      const scrollOffset = Math.max(0, scrollEl[scrollProp] - padding);
      const range = cfg.getRange({
        totalCount: photos.length,
        scrollLeft: scrollOffset,
        scrollTop: scrollOffset,
        viewportWidth: Math.max(
          1,
          (scrollEl.clientWidth || FALLBACK_VIEWPORT_WIDTH_PX) - padding * 2,
        ),
        viewportHeight: Math.max(
          1,
          (scrollEl.clientHeight || FALLBACK_VIEWPORT_HEIGHT_PX) - padding * 2,
        ),
        itemSize: tileSize,
        gap: TILE_GAP_PX,
      });

      const columns = isHorizontal ? 1 : Math.max(1, range.columns);
      const totalExtent = isHorizontal ? range.totalSize : range.totalHeight;
      spacerEl.style[spacerProp] = `${totalExtent + padding * 2}px`;
      cfg.onRangeComputed?.(range, columns);

      const layoutKey = `${columns}:${tileSize}`;
      const layoutChanged = layoutKey !== renderedLayoutKey;
      const domChanged =
        force ||
        range.renderStart !== renderStart ||
        range.renderEnd !== renderEnd ||
        layoutChanged;
      const visibleChanged =
        force ||
        range.visibleStart !== visibleStart ||
        range.visibleEnd !== visibleEnd;

      let renderedPaths = null;
      if (domChanged) {
        renderedPaths = slicePaths(photos, range.renderStart, range.renderEnd);
        const nextPaths = new Set(renderedPaths);
        for (const [relPath, tileEl] of tilesByPath) {
          if (!nextPaths.has(relPath)) {
            tileEl.remove();
            tilesByPath.delete(relPath);
          }
        }

        // Kept tiles stay mounted in order; only insert entering tiles to avoid <img> flicker.
        const stride = tileSize + TILE_GAP_PX;
        const prefix = document.createDocumentFragment();
        const suffix = document.createDocumentFragment();
        let seenKept = false;
        let activeId = null;

        for (let i = range.renderStart; i < range.renderEnd; i += 1) {
          const photo = photos[i];
          const transform = isHorizontal
            ? `translate(${padding + i * stride}px, -50%)`
            : `translate(${(i % columns) * stride}px, ${Math.floor(i / columns) * stride}px)`;
          let tileEl = tilesByPath.get(photo.relPath);

          if (tileEl) {
            seenKept = true;
            if (layoutChanged || force) {
              setTileRect(tileEl, tileSize, transform);
            }
            if (force) {
              syncTile(tileEl, photo, i);
            } else if (tileEl.classList.contains('is-ready')) {
              markThumbnailUsed?.(photo.relPath);
            }
          } else {
            tileEl = createTileElement(
              photo,
              i,
              cfg.tileIdPrefix,
              cfg.tileClassName,
              hasFolderBoundaryBefore(photos, i),
            );
            setTileRect(tileEl, tileSize, transform);
            syncTile(tileEl, photo, i);
            tilesByPath.set(photo.relPath, tileEl);
            (seenKept ? suffix : prefix).append(tileEl);
          }

          if (i === currentIndex) activeId = tileEl.id;
        }

        if (prefix.childNodes.length > 0) tilesEl.prepend(prefix);
        if (suffix.childNodes.length > 0) tilesEl.append(suffix);

        renderStart = range.renderStart;
        renderEnd = range.renderEnd;
        renderedLayoutKey = layoutKey;
        setActiveDescendant(scrollEl, activeId);
      }

      if (domChanged || visibleChanged) {
        visibleStart = range.visibleStart;
        visibleEnd = range.visibleEnd;
        emitViewport(range, renderedPaths);
      }
    };

    const scheduleRender = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        render();
      });
    };

    const updateTile = (relPath) => {
      const tileEl = tilesByPath.get(relPath);
      if (!tileEl) return;
      const index = Number(tileEl.dataset.index);
      if (photos[index]) syncTile(tileEl, photos[index], index);
    };

    const bindTileEvent = (type, handler) => {
      if (!handler) return;
      tilesEl.addEventListener(type, (event) => {
        const tileEl = event.target.closest('[data-index]');
        if (!tileEl) return;
        const index = Number(tileEl.dataset.index);
        if (Number.isInteger(index) && index >= 0 && index < photos.length) {
          handler(index, event);
        }
      });
    };

    scrollEl.addEventListener('scroll', scheduleRender, { passive: true });
    if (typeof ResizeObserver === 'function') {
      new ResizeObserver(() => {
        if (activeView === view && (photos.length > 0 || !isHorizontal)) {
          scheduleRender();
        }
      }).observe(scrollEl);
    }
    bindTileEvent('click', cfg.onTileClick);
    bindTileEvent('dblclick', cfg.onTileDblClick);

    return {
      render,
      scrollToIndex,
      updateSelection,
      updateTile,
      refreshTiles: () => {
        for (const relPath of tilesByPath.keys()) updateTile(relPath);
      },
      clear,
    };
  };

  const stripList = createVirtualTileList({
    view: VIEWS.SINGLE,
    axis: 'x',
    scrollEl: filmstripScrollEl,
    spacerEl: filmstripSpacerEl,
    tilesEl: filmstripTilesEl,
    tileIdPrefix: 'pr-strip-tile-',
    tileClassName: 'pr-tile is-filmstrip',
    padding: FILMSTRIP_PADDING_X_PX,
    getTileSize: () => FILMSTRIP_TILE_SIZE,
    getRange: getHorizontalVisibleRange,
    updateEmptyWhenInactive: true,
    onEmptyChange: (isEmpty) => {
      filmstripEl.hidden = isEmpty;
    },
    onTileClick: (index, event) => {
      onSelectPhoto?.(index);
      if (event.detail > 0) onReturnFocusToStage?.();
    },
  });

  const gridList = createVirtualTileList({
    view: VIEWS.GRID,
    axis: 'y',
    scrollEl: gridScrollEl,
    spacerEl: gridSpacerEl,
    tilesEl: gridTilesEl,
    tileIdPrefix: 'pr-grid-tile-',
    tileClassName: 'pr-tile is-grid',
    padding: GRID_PADDING_PX,
    getTileSize: getGridTileSize,
    getRange: getGridVisibleRange,
    emitEmptyViewport: true,
    onEmptyChange: (isEmpty) => {
      gridFolderHeaderEl.hidden = isEmpty;
      gridEmptyEl.hidden = !isEmpty;
      if (isEmpty) {
        gridFolderHeaderEl.textContent = '';
        gridEmptyMessageEl.textContent = emptyMessage;
      }
    },
    onRangeComputed: (range, columns) => {
      gridColumns = columns;
      const firstFolder = getGridFirstVisibleFolder({
        photos,
        visibleStartRow: range.visibleStartRow,
        columns,
      });
      const label =
        firstFolder !== null
          ? formatFolderHeaderLabel(firstFolder, rootName)
          : '';
      if (gridFolderHeaderEl.textContent !== label) {
        gridFolderHeaderEl.textContent = label;
        gridFolderHeaderEl.title = firstFolder || rootName;
      }
    },
    onTileClick: (index) => {
      onSelectPhoto?.(index);
      focusGrid();
    },
    onTileDblClick: (index) => onOpenPhoto?.(index),
  });

  const listByView = { [VIEWS.SINGLE]: stripList, [VIEWS.GRID]: gridList };
  const lists = [stripList, gridList];

  const setGridSize = (nextSize, { focusGrid: shouldFocus = false } = {}) => {
    if (nextSize !== GRID_SIZES.SMALL && nextSize !== GRID_SIZES.MEDIUM) return;
    if (gridSize !== nextSize) {
      gridSize = nextSize;
      updateGridSizeButtons();
      if (activeView === VIEWS.GRID) {
        gridList.scrollToIndex(currentIndex);
        gridList.render({ force: true });
      }
    }
    if (shouldFocus) focusGrid();
  };

  gridSizeSBtnEl.addEventListener('click', (event) => {
    setGridSize(GRID_SIZES.SMALL, { focusGrid: event.detail > 0 });
  });
  gridSizeMBtnEl.addEventListener('click', (event) => {
    setGridSize(GRID_SIZES.MEDIUM, { focusGrid: event.detail > 0 });
  });

  const setPhotos = ({
    photos: nextPhotos = [],
    rootName: nextRootName = '',
    currentIndex: nextIndex = -1,
    emptyMessage: nextEmptyMessage = GRID_EMPTY_NO_FILES_MESSAGE,
  }) => {
    photos = Array.isArray(nextPhotos) ? nextPhotos : [];
    rootName = nextRootName;
    currentIndex = nextIndex;
    emptyMessage = nextEmptyMessage;

    for (const list of lists) list.clear({ resetScroll: true });
    updateGridSizeButtons();

    const activeList = listByView[activeView];
    if (activeList) {
      activeList.scrollToIndex(currentIndex);
      activeList.render({ force: true });
    } else {
      filmstripEl.hidden = photos.length === 0;
    }
  };

  const setView = (nextView) => {
    activeView = nextView;
    gridViewEl.hidden = nextView !== VIEWS.GRID;
    if (nextView === VIEWS.SINGLE) filmstripEl.hidden = photos.length === 0;
    updateGridSizeButtons();

    const activeList = listByView[activeView];
    if (!activeList || (nextView === VIEWS.SINGLE && photos.length === 0)) {
      return;
    }
    activeList.scrollToIndex(currentIndex);
    activeList.render({ force: true });
  };

  const setCurrentIndex = (nextIndex, { scrollIntoView = true } = {}) => {
    currentIndex = nextIndex;
    const activeList = photos.length > 0 ? listByView[activeView] : null;
    if (!activeList) return;
    if (scrollIntoView) activeList.scrollToIndex(currentIndex);
    activeList.render();
    activeList.updateSelection();
  };

  const updatePhoto = (photo) => {
    const index = photos.findIndex((item) => item.relPath === photo.relPath);
    if (index < 0) return;
    photos[index] = photo;
    lists.forEach((list) => list.updateTile(photo.relPath));
  };

  const reset = () => {
    photos = [];
    rootName = '';
    currentIndex = -1;
    gridSize = GRID_SIZES.MEDIUM;
    gridColumns = 1;

    for (const list of lists) list.clear({ resetScroll: true, force: true });

    filmstripEl.hidden = true;
    gridFolderHeaderEl.textContent = '';
    gridFolderHeaderEl.hidden = true;
    gridEmptyEl.hidden = true;
    gridViewEl.hidden = true;
    updateGridSizeButtons();
  };

  return {
    setPhotos,
    setView,
    setCurrentIndex,
    updatePhoto,
    updateTile: (relPath) => lists.forEach((list) => list.updateTile(relPath)),
    refreshVisibleTiles: () => lists.forEach((list) => list.refreshTiles()),
    focusGrid,
    getGridColumns: () => gridColumns,
    reset,
  };
}
