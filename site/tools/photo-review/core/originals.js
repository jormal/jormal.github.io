export const LARGE_PHOTO_PIXELS = 40_000_000;

function isLargePhoto(photo, dimensionsByPath) {
  const dimensions = dimensionsByPath.get(photo?.relPath);
  return Boolean(
    dimensions && dimensions.width * dimensions.height >= LARGE_PHOTO_PIXELS,
  );
}

export function selectOriginalPaths({
  photos = [],
  currentIndex = -1,
  direction = 1,
  dimensionsByPath = new Map(),
} = {}) {
  if (
    !Array.isArray(photos) ||
    currentIndex < 0 ||
    currentIndex >= photos.length
  ) {
    return { retainedPaths: [], predecodePath: null };
  }

  const step = direction === -1 ? -1 : 1;
  const predecodeIndex = currentIndex + step;
  const indexes = [currentIndex, predecodeIndex, currentIndex - step].filter(
    (index) => index >= 0 && index < photos.length,
  );
  const containsLargePhoto = indexes.some((index) =>
    isLargePhoto(photos[index], dimensionsByPath),
  );
  const limit = containsLargePhoto ? 2 : 3;
  return {
    retainedPaths: indexes
      .slice(0, limit)
      .map((index) => photos[index].relPath),
    predecodePath:
      predecodeIndex >= 0 && predecodeIndex < photos.length
        ? photos[predecodeIndex].relPath
        : null,
  };
}
