import { getFolderPath } from './keys.js';

export const FILMSTRIP_TILE_SIZE = 72;
export const FILE_TREE_ROW_HEIGHT = 32;
export const GRID_TILE_SIZE_SMALL = 112;
export const GRID_TILE_SIZE_MEDIUM = 160;
export const VIRTUAL_OVERSCAN_SCREENS = 1;
export const MIN_OBJECT_URL_LIMIT = 600;
export const OBJECT_URL_SCREEN_MULTIPLIER = 5;
export const MAX_ZOOM_SCALE = 4;
const ZOOM_STEPS = Object.freeze([0.5, 2 / 3, 1, 1.5, 2, 3, 4]);
const SCALE_COMPARISON_EPSILON = 0.0001;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function normalizeZero(value) {
  return value === 0 ? 0 : value;
}

function getLinearVisibleRange({
  totalCount,
  scrollOffset,
  viewportSize,
  itemSize,
  gap = 0,
  overscanScreens = VIRTUAL_OVERSCAN_SCREENS,
}) {
  if (totalCount <= 0 || viewportSize <= 0 || itemSize <= 0) {
    return {
      visibleStart: 0,
      visibleEnd: 0,
      renderStart: 0,
      renderEnd: 0,
      visibleCount: 0,
      itemsPerScreen: 0,
      totalExtent: 0,
    };
  }

  const stride = itemSize + gap;
  const totalExtent = totalCount * itemSize + Math.max(0, totalCount - 1) * gap;
  const scroll = Math.max(0, scrollOffset);

  const visibleStart = clamp(
    Math.floor((scroll - itemSize) / stride) + 1,
    0,
    totalCount,
  );
  const visibleEnd = clamp(
    Math.ceil((scroll + viewportSize) / stride),
    visibleStart,
    totalCount,
  );

  const itemsPerScreen = Math.max(1, Math.ceil(viewportSize / stride));
  const overscanCount = itemsPerScreen * overscanScreens;
  const renderStart = Math.max(0, visibleStart - overscanCount);
  const renderEnd = Math.min(totalCount, visibleEnd + overscanCount);

  return {
    visibleStart,
    visibleEnd,
    renderStart,
    renderEnd,
    visibleCount: visibleEnd - visibleStart,
    itemsPerScreen,
    totalExtent,
  };
}

export function getHorizontalVisibleRange({
  totalCount,
  scrollLeft,
  viewportWidth,
  itemSize = FILMSTRIP_TILE_SIZE,
  gap = 0,
  overscanScreens = VIRTUAL_OVERSCAN_SCREENS,
}) {
  const { totalExtent, ...range } = getLinearVisibleRange({
    totalCount,
    scrollOffset: scrollLeft,
    viewportSize: viewportWidth,
    itemSize,
    gap,
    overscanScreens,
  });

  return {
    ...range,
    totalSize: totalExtent,
  };
}

export function getVerticalVisibleRange({
  totalCount,
  scrollTop,
  viewportHeight,
  itemSize = FILE_TREE_ROW_HEIGHT,
  gap = 0,
  overscanScreens = VIRTUAL_OVERSCAN_SCREENS,
}) {
  const { totalExtent, ...range } = getLinearVisibleRange({
    totalCount,
    scrollOffset: scrollTop,
    viewportSize: viewportHeight,
    itemSize,
    gap,
    overscanScreens,
  });

  return {
    ...range,
    totalHeight: totalExtent,
  };
}

export function getGridVisibleRange({
  totalCount,
  scrollTop,
  viewportWidth,
  viewportHeight,
  itemSize = GRID_TILE_SIZE_MEDIUM,
  gap = 0,
  overscanScreens = VIRTUAL_OVERSCAN_SCREENS,
}) {
  if (
    totalCount <= 0 ||
    viewportWidth <= 0 ||
    viewportHeight <= 0 ||
    itemSize <= 0
  ) {
    return {
      columns: 0,
      totalRows: 0,
      visibleStartRow: 0,
      visibleEndRow: 0,
      renderStartRow: 0,
      renderEndRow: 0,
      visibleStart: 0,
      visibleEnd: 0,
      renderStart: 0,
      renderEnd: 0,
      visibleCount: 0,
      itemsPerScreen: 0,
      totalHeight: 0,
    };
  }

  const stride = itemSize + gap;
  const columns = Math.max(1, Math.floor((viewportWidth + gap) / stride));
  const totalRows = Math.ceil(totalCount / columns);
  const totalHeight = totalRows * itemSize + Math.max(0, totalRows - 1) * gap;
  const scroll = Math.max(0, scrollTop);

  const visibleStartRow = clamp(
    Math.floor((scroll - itemSize) / stride) + 1,
    0,
    totalRows,
  );
  const visibleEndRow = clamp(
    Math.ceil((scroll + viewportHeight) / stride),
    visibleStartRow,
    totalRows,
  );

  const rowsPerScreen = Math.max(1, Math.ceil(viewportHeight / stride));
  const overscanRows = rowsPerScreen * overscanScreens;
  const renderStartRow = Math.max(0, visibleStartRow - overscanRows);
  const renderEndRow = Math.min(totalRows, visibleEndRow + overscanRows);

  const visibleStart = Math.min(totalCount, visibleStartRow * columns);
  const visibleEnd = Math.min(totalCount, visibleEndRow * columns);
  const renderStart = Math.min(totalCount, renderStartRow * columns);
  const renderEnd = Math.min(totalCount, renderEndRow * columns);

  return {
    columns,
    totalRows,
    visibleStartRow,
    visibleEndRow,
    renderStartRow,
    renderEndRow,
    visibleStart,
    visibleEnd,
    renderStart,
    renderEnd,
    visibleCount: visibleEnd - visibleStart,
    itemsPerScreen: rowsPerScreen * columns,
    totalHeight,
  };
}

export function calculateObjectUrlLimit(itemsPerScreen) {
  const safeCount = Number.isFinite(itemsPerScreen)
    ? Math.max(0, Math.ceil(itemsPerScreen))
    : 0;
  return Math.max(
    MIN_OBJECT_URL_LIMIT,
    safeCount * OBJECT_URL_SCREEN_MULTIPLIER,
  );
}

export function getGridVerticalTargetIndex({
  currentIndex,
  columns,
  totalCount,
  deltaRows,
}) {
  if (!Number.isInteger(totalCount) || totalCount <= 0) return -1;
  if (
    !Number.isInteger(currentIndex) ||
    currentIndex < 0 ||
    currentIndex >= totalCount
  ) {
    return -1;
  }
  if (!Number.isInteger(columns) || columns <= 0) return currentIndex;
  if (!Number.isInteger(deltaRows) || deltaRows === 0) return currentIndex;

  const nextIndex = currentIndex + deltaRows * columns;
  if (nextIndex < 0 || nextIndex >= totalCount) {
    return currentIndex;
  }
  return nextIndex;
}

export function getGridFirstVisibleFolder({
  photos,
  visibleStartRow = 0,
  columns = 1,
} = {}) {
  if (!Array.isArray(photos) || photos.length === 0) return null;
  const safeColumns = Number.isInteger(columns) && columns > 0 ? columns : 1;
  const safeRow =
    Number.isInteger(visibleStartRow) && visibleStartRow > 0
      ? visibleStartRow
      : 0;
  const firstIndex = safeRow * safeColumns;
  if (firstIndex >= photos.length) return null;

  const photo = photos[firstIndex];
  const relPath = typeof photo === 'string' ? photo : (photo?.relPath ?? '');
  return getFolderPath(relPath);
}

export function hasFolderBoundaryBefore(photos, index) {
  if (
    !Array.isArray(photos) ||
    !Number.isInteger(index) ||
    index <= 0 ||
    index >= photos.length
  ) {
    return false;
  }
  const current = photos[index];
  const previous = photos[index - 1];
  const currentPath =
    typeof current === 'string' ? current : (current?.relPath ?? '');
  const previousPath =
    typeof previous === 'string' ? previous : (previous?.relPath ?? '');
  return getFolderPath(currentPath) !== getFolderPath(previousPath);
}

export function getFitScale(
  imageWidth,
  imageHeight,
  viewportWidth,
  viewportHeight,
) {
  if (
    imageWidth <= 0 ||
    imageHeight <= 0 ||
    viewportWidth <= 0 ||
    viewportHeight <= 0
  ) {
    throw new RangeError(
      'Image and viewport dimensions must be positive numbers.',
    );
  }
  return Math.min(1, viewportWidth / imageWidth, viewportHeight / imageHeight);
}

export function getZoomBounds({
  imageWidth,
  imageHeight,
  viewportWidth,
  viewportHeight,
  maxScale = MAX_ZOOM_SCALE,
}) {
  const fitScale = getFitScale(
    imageWidth,
    imageHeight,
    viewportWidth,
    viewportHeight,
  );
  const minScale = Math.min(fitScale, maxScale);
  return { fitScale, minScale, maxScale };
}

export function isAtScale(scale, targetScale) {
  return (
    Number.isFinite(scale) &&
    Number.isFinite(targetScale) &&
    Math.abs(scale - targetScale) < SCALE_COMPARISON_EPSILON
  );
}

export function isAtFitScale(scale, fitScale) {
  return isAtScale(scale, fitScale);
}

export function getZoomStep({ scale, fitScale, direction }) {
  if (!Number.isFinite(scale) || !Number.isFinite(fitScale)) return fitScale;
  if (direction !== 1 && direction !== -1) return scale;

  const steps = [...new Set([fitScale, ...ZOOM_STEPS])]
    .filter((step) => step >= fitScale && step <= MAX_ZOOM_SCALE)
    .sort((left, right) => left - right);

  if (direction > 0) {
    return (
      steps.find((step) => step > scale + Number.EPSILON) ?? MAX_ZOOM_SCALE
    );
  }
  return (
    [...steps].reverse().find((step) => step < scale - Number.EPSILON) ??
    fitScale
  );
}

export function shouldSetFitIntentOnZoomStep({
  nextScale,
  fitScale,
  direction,
}) {
  return direction === -1 && isAtFitScale(nextScale, fitScale);
}

export function zoomViewportAtPoint({
  scale,
  panX = 0,
  panY = 0,
  nextScale,
  pointX,
  pointY,
  imageWidth,
  imageHeight,
  viewportWidth,
  viewportHeight,
  maxScale = MAX_ZOOM_SCALE,
}) {
  const clampedNext = clampViewportTransform({
    scale: nextScale,
    panX: 0,
    panY: 0,
    imageWidth,
    imageHeight,
    viewportWidth,
    viewportHeight,
    maxScale,
  }).scale;
  const centerX = viewportWidth / 2;
  const centerY = viewportHeight / 2;
  const ratio = clampedNext / scale;

  return clampViewportTransform({
    scale: clampedNext,
    panX: panX * ratio + (pointX - centerX) * (1 - ratio),
    panY: panY * ratio + (pointY - centerY) * (1 - ratio),
    imageWidth,
    imageHeight,
    viewportWidth,
    viewportHeight,
    maxScale,
  });
}

export function clampViewportTransform({
  scale,
  panX = 0,
  panY = 0,
  imageWidth,
  imageHeight,
  viewportWidth,
  viewportHeight,
  maxScale = MAX_ZOOM_SCALE,
}) {
  const { fitScale, minScale } = getZoomBounds({
    imageWidth,
    imageHeight,
    viewportWidth,
    viewportHeight,
    maxScale,
  });

  const clampedScale = clamp(scale, minScale, maxScale);
  const maxPanX = Math.max(0, (imageWidth * clampedScale - viewportWidth) / 2);
  const maxPanY = Math.max(
    0,
    (imageHeight * clampedScale - viewportHeight) / 2,
  );

  return {
    scale: clampedScale,
    panX: normalizeZero(clamp(panX, -maxPanX, maxPanX)),
    panY: normalizeZero(clamp(panY, -maxPanY, maxPanY)),
    fitScale,
    minScale,
    maxScale,
    maxPanX,
    maxPanY,
  };
}

export function getNormalizedCenter({
  scale,
  panX,
  panY,
  imageWidth,
  imageHeight,
}) {
  const renderedWidth = imageWidth * scale;
  const renderedHeight = imageHeight * scale;
  const x = renderedWidth > 0 ? clamp(0.5 - panX / renderedWidth, 0, 1) : 0.5;
  const y = renderedHeight > 0 ? clamp(0.5 - panY / renderedHeight, 0, 1) : 0.5;
  return { x, y };
}

function panFromNormalizedCenter({
  normalizedCenter,
  scale,
  imageWidth,
  imageHeight,
}) {
  return {
    panX: normalizeZero((0.5 - normalizedCenter.x) * imageWidth * scale),
    panY: normalizeZero((0.5 - normalizedCenter.y) * imageHeight * scale),
  };
}

export function restoreViewportFromNormalizedCenter({
  scale,
  isFit = false,
  normalizedCenter = { x: 0.5, y: 0.5 },
  nextImageWidth,
  nextImageHeight,
  viewportWidth,
  viewportHeight,
  maxScale = MAX_ZOOM_SCALE,
}) {
  const { fitScale: nextFitScale, minScale: nextMinScale } = getZoomBounds({
    imageWidth: nextImageWidth,
    imageHeight: nextImageHeight,
    viewportWidth,
    viewportHeight,
    maxScale,
  });

  const targetScale = isFit
    ? nextFitScale
    : clamp(scale, nextMinScale, maxScale);
  const rawPan = panFromNormalizedCenter({
    normalizedCenter,
    scale: targetScale,
    imageWidth: nextImageWidth,
    imageHeight: nextImageHeight,
  });
  const clamped = clampViewportTransform({
    scale: targetScale,
    panX: rawPan.panX,
    panY: rawPan.panY,
    imageWidth: nextImageWidth,
    imageHeight: nextImageHeight,
    viewportWidth,
    viewportHeight,
    maxScale,
  });

  return {
    ...clamped,
    isFit,
    normalizedCenter: getNormalizedCenter({
      scale: clamped.scale,
      panX: clamped.panX,
      panY: clamped.panY,
      imageWidth: nextImageWidth,
      imageHeight: nextImageHeight,
    }),
  };
}

export function preserveViewportOnPhotoChange({
  scale,
  panX = 0,
  panY = 0,
  isFit = false,
  prevImageWidth,
  prevImageHeight,
  nextImageWidth,
  nextImageHeight,
  viewportWidth,
  viewportHeight,
  maxScale = MAX_ZOOM_SCALE,
}) {
  const normalizedCenter = getNormalizedCenter({
    scale,
    panX,
    panY,
    imageWidth: prevImageWidth,
    imageHeight: prevImageHeight,
  });
  return restoreViewportFromNormalizedCenter({
    scale,
    isFit,
    normalizedCenter,
    nextImageWidth,
    nextImageHeight,
    viewportWidth,
    viewportHeight,
    maxScale,
  });
}
