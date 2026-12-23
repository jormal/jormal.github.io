import { isSupportedPhotoPath, normalizeRelativePath } from './keys.js';
import { MAX_RATING, MIN_RATING } from './schema.js';

export const FILTER_MODES = Object.freeze({
  EXACT: 'exact',
  AT_LEAST: 'at-least',
});

export const SORT_FIELDS = Object.freeze({
  PATH: 'path',
  LAST_MODIFIED: 'lastModified',
  RATING: 'rating',
});

export const SORT_ORDERS = Object.freeze({
  ASC: 'asc',
  DESC: 'desc',
});

const naturalCollator = new Intl.Collator('en', {
  numeric: true,
  sensitivity: 'base',
});

export function normalizeRating(value) {
  if (value === null || value === undefined || value === 0) return null;
  if (Number.isInteger(value) && value >= MIN_RATING && value <= MAX_RATING)
    return value;
  return null;
}

function getRatingForPath(ratingsByPath, normalizedPath) {
  if (!ratingsByPath) return null;
  let raw;
  if (ratingsByPath instanceof Map) {
    raw = ratingsByPath.get(normalizedPath);
  } else {
    raw = ratingsByPath[normalizedPath];
  }
  if (raw && typeof raw === 'object') {
    return normalizeRating(raw.rating);
  }
  return normalizeRating(raw);
}

function normalizeRatingsLookup(ratingsByPath) {
  const lookup = new Map();
  if (!ratingsByPath) return lookup;

  if (ratingsByPath instanceof Map) {
    for (const [rawPath, value] of ratingsByPath.entries()) {
      lookup.set(normalizeRelativePath(rawPath), value);
    }
    return lookup;
  }

  for (const [rawPath, value] of Object.entries(ratingsByPath)) {
    lookup.set(normalizeRelativePath(rawPath), value);
  }
  return lookup;
}

export function filterPhotoEntries(entries) {
  if (!Array.isArray(entries)) {
    throw new TypeError('entries must be an array.');
  }
  return entries.filter((entry) =>
    isSupportedPhotoPath(entry.relPath ?? entry.name),
  );
}

function countByRatingWithLookup(photos, lookup) {
  const byRating = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };

  for (const photo of photos) {
    const relPath = normalizeRelativePath(photo.relPath);
    const rating = getRatingForPath(lookup, relPath);
    if (rating === null) {
      byRating[0] += 1;
    } else {
      byRating[rating] += 1;
    }
  }

  const total = photos.length;
  const unrated = byRating[0];

  return {
    total,
    unrated,
    rated: total - unrated,
    byRating,
  };
}

export function countByRating(entries, ratingsByPath = null) {
  const photos = filterPhotoEntries(entries);
  const lookup = normalizeRatingsLookup(ratingsByPath);
  return countByRatingWithLookup(photos, lookup);
}

export function matchesRatingFilter(rating, filter) {
  if (!filter || filter.rating === null || filter.rating === undefined) {
    return true;
  }

  const normalized = normalizeRating(rating);
  if (filter.rating === 0) {
    return normalized === null;
  }

  if (normalized === null) return false;

  const mode = filter.mode ?? FILTER_MODES.EXACT;
  if (mode === FILTER_MODES.AT_LEAST) {
    return normalized >= filter.rating;
  }
  return normalized === filter.rating;
}

export function compareNatural(a, b) {
  const primary = naturalCollator.compare(a, b);
  if (primary !== 0) return primary;
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function splitPathParts(normalizedPath) {
  const segments = normalizedPath.split('/');
  const fileName = segments.pop() ?? '';
  return { dirSegments: segments, fileName };
}

export function comparePhotoPath(pathA, pathB) {
  const normA = normalizeRelativePath(pathA);
  const normB = normalizeRelativePath(pathB);
  const partsA = splitPathParts(normA);
  const partsB = splitPathParts(normB);

  const sharedLength = Math.min(
    partsA.dirSegments.length,
    partsB.dirSegments.length,
  );
  for (let index = 0; index < sharedLength; index += 1) {
    const diff = compareNatural(
      partsA.dirSegments[index],
      partsB.dirSegments[index],
    );
    if (diff !== 0) return diff;
  }

  if (partsA.dirSegments.length !== partsB.dirSegments.length) {
    return partsA.dirSegments.length - partsB.dirSegments.length;
  }

  return compareNatural(partsA.fileName, partsB.fileName);
}

function sortPhotosWithLookup(
  photos,
  lookup,
  sort = { field: SORT_FIELDS.PATH, order: SORT_ORDERS.ASC },
) {
  const field = sort?.field ?? SORT_FIELDS.PATH;
  const direction = sort?.order === SORT_ORDERS.DESC ? -1 : 1;

  const prepared = photos.map((photo) => {
    const relPath = normalizeRelativePath(photo.relPath);
    return {
      photo,
      relPath,
      rating: getRatingForPath(lookup, relPath),
    };
  });

  prepared.sort((a, b) => {
    let diff = 0;
    if (field === SORT_FIELDS.LAST_MODIFIED) {
      diff = (a.photo.lastModified - b.photo.lastModified) * direction;
    } else if (field === SORT_FIELDS.RATING) {
      const ratingA = a.rating ?? 0;
      const ratingB = b.rating ?? 0;
      diff = (ratingA - ratingB) * direction;
    } else {
      return comparePhotoPath(a.relPath, b.relPath) * direction;
    }

    if (diff !== 0) return diff;
    return comparePhotoPath(a.relPath, b.relPath);
  });

  return prepared.map((item) => ({
    ...item.photo,
    relPath: item.relPath,
  }));
}

export function sortPhotos(
  entries,
  ratingsByPath = null,
  sort = { field: SORT_FIELDS.PATH, order: SORT_ORDERS.ASC },
) {
  const photos = filterPhotoEntries(entries);
  const lookup = normalizeRatingsLookup(ratingsByPath);
  return sortPhotosWithLookup(photos, lookup, sort);
}

export function createOutOfFilterState() {
  return {
    currentPath: null,
    previousAutoAdvancePath: null,
  };
}

export function updateOutOfFilterOnRating(state, { path, matchesFilter }) {
  const base = state ?? createOutOfFilterState();
  const normalizedPath = normalizeRelativePath(path);

  if (matchesFilter) {
    return {
      currentPath:
        base.currentPath === normalizedPath ? null : base.currentPath,
      previousAutoAdvancePath:
        base.previousAutoAdvancePath === normalizedPath
          ? null
          : base.previousAutoAdvancePath,
    };
  }

  return {
    currentPath: normalizedPath,
    previousAutoAdvancePath:
      base.previousAutoAdvancePath === normalizedPath
        ? null
        : base.previousAutoAdvancePath,
  };
}

export function updateOutOfFilterOnNavigate(
  state,
  {
    fromPath = null,
    toPath = null,
    isAutoAdvance = false,
    fromMatchesFilter = true,
  } = {},
) {
  const base = state ?? createOutOfFilterState();
  const normalizedFrom = fromPath ? normalizeRelativePath(fromPath) : null;
  const normalizedTo = toPath ? normalizeRelativePath(toPath) : null;

  if (isAutoAdvance) {
    const keepPrevious =
      normalizedFrom !== null &&
      (!fromMatchesFilter || base.currentPath === normalizedFrom);
    return {
      currentPath: null,
      previousAutoAdvancePath: keepPrevious ? normalizedFrom : null,
    };
  }

  // Returning to the just-left auto-advanced photo keeps it visible until the next move (D42).
  if (normalizedTo !== null && normalizedTo === base.previousAutoAdvancePath) {
    return {
      currentPath: normalizedTo,
      previousAutoAdvancePath: null,
    };
  }

  return createOutOfFilterState();
}

export function filterAndSortPhotos(
  entries,
  ratingsByPath = null,
  options = {},
) {
  const {
    filter = null,
    sort = { field: SORT_FIELDS.PATH, order: SORT_ORDERS.ASC },
    outOfFilterState = null,
  } = options;

  const photos = filterPhotoEntries(entries);
  const lookup = normalizeRatingsLookup(ratingsByPath);
  const counts = countByRatingWithLookup(photos, lookup);
  const sorted = sortPhotosWithLookup(photos, lookup, sort);

  const retainedPaths = new Set();
  if (outOfFilterState?.currentPath) {
    retainedPaths.add(normalizeRelativePath(outOfFilterState.currentPath));
  }
  if (outOfFilterState?.previousAutoAdvancePath) {
    retainedPaths.add(
      normalizeRelativePath(outOfFilterState.previousAutoAdvancePath),
    );
  }

  const items = [];
  for (const photo of sorted) {
    const rating = getRatingForPath(lookup, photo.relPath);
    const matches = matchesRatingFilter(rating, filter);
    if (matches) {
      items.push({ ...photo, rating, outOfFilter: false });
    } else if (retainedPaths.has(photo.relPath)) {
      items.push({ ...photo, rating, outOfFilter: true });
    }
  }

  return { items, counts };
}
