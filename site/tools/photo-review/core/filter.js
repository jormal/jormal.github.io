import {
  getFolderPath,
  isSupportedPhotoPath,
  normalizeRelativePath,
} from './keys.js';
import { SIDECAR_FILENAME, isValidRating } from './schema.js';

export const FILE_TREE_ROW_KINDS = Object.freeze({
  FOLDER: 'folder',
  PHOTO: 'photo',
  OTHER: 'other',
});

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

export function normalizePhotoViewState(value = {}) {
  const rawFilter = value?.filter;
  const rawRating = rawFilter?.rating;
  const rating = rawRating === 0 || isValidRating(rawRating) ? rawRating : null;
  const mode =
    (value?.mode ?? rawFilter?.mode) === FILTER_MODES.AT_LEAST
      ? FILTER_MODES.AT_LEAST
      : FILTER_MODES.EXACT;
  const field = Object.values(SORT_FIELDS).includes(value?.sort?.field)
    ? value.sort.field
    : SORT_FIELDS.PATH;

  return {
    filter: rating === null ? null : { rating },
    mode,
    sort: {
      field,
      order: field === SORT_FIELDS.RATING ? SORT_ORDERS.DESC : SORT_ORDERS.ASC,
    },
  };
}

export function findAdjacentFolderIndex(photos, currentIndex, direction) {
  if (currentIndex < 0 || currentIndex >= photos.length) return -1;
  const currentFolder = getFolderPath(photos[currentIndex].relPath);
  if (direction > 0) {
    for (let index = currentIndex + 1; index < photos.length; index += 1) {
      if (getFolderPath(photos[index].relPath) !== currentFolder) return index;
    }
    return -1;
  }

  let index = currentIndex - 1;
  while (index >= 0 && getFolderPath(photos[index].relPath) === currentFolder) {
    index -= 1;
  }
  if (index < 0) return -1;

  const targetFolder = getFolderPath(photos[index].relPath);
  while (
    index > 0 &&
    getFolderPath(photos[index - 1].relPath) === targetFolder
  ) {
    index -= 1;
  }
  return index;
}

const naturalCollator = new Intl.Collator('en', {
  numeric: true,
  sensitivity: 'base',
});

export function normalizeRating(value) {
  return isValidRating(value) ? value : null;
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

function preparePhotosWithRatings(photos, lookup) {
  return photos.map((photo) => {
    const relPath = normalizeRelativePath(photo.relPath);
    return {
      photo,
      relPath,
      rating: getRatingForPath(lookup, relPath),
    };
  });
}

function countPreparedPhotos(preparedPhotos) {
  const byRating = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };

  for (const { rating } of preparedPhotos) {
    if (rating === null) {
      byRating[0] += 1;
    } else {
      byRating[rating] += 1;
    }
  }

  const total = preparedPhotos.length;
  const unrated = byRating[0];

  return {
    total,
    unrated,
    rated: total - unrated,
    byRating,
  };
}

export function rebuildRatingState(entries, ratingsByPath = null) {
  const photos = filterPhotoEntries(entries);
  const lookup = normalizeRatingsLookup(ratingsByPath);
  const preparedPhotos = preparePhotosWithRatings(photos, lookup);

  return {
    ratingsByPath: new Map(
      preparedPhotos.map(({ relPath, rating }) => [relPath, rating]),
    ),
    counts: countPreparedPhotos(preparedPhotos),
  };
}

export function countByRating(entries, ratingsByPath = null) {
  return rebuildRatingState(entries, ratingsByPath).counts;
}

export function findUnratedPhotoIndex(
  entries,
  ratingsByPath = null,
  startIndex = -1,
  direction = 1,
) {
  const photos = Array.isArray(entries) ? entries : [];
  const lookup = normalizeRatingsLookup(ratingsByPath);
  const step = direction < 0 ? -1 : 1;
  for (
    let index = startIndex + step;
    index >= 0 && index < photos.length;
    index += step
  ) {
    if (
      getRatingForPath(lookup, normalizeRelativePath(photos[index].relPath)) ===
      null
    ) {
      return index;
    }
  }
  return -1;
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

  const prepared = preparePhotosWithRatings(photos, lookup);

  prepared.sort(createPhotoComparator(field, direction));

  return prepared.map((item) => ({
    ...item.photo,
    relPath: item.relPath,
  }));
}

function createPhotoComparator(field, direction) {
  return (a, b) => {
    let diff = 0;
    if (field === SORT_FIELDS.LAST_MODIFIED) {
      diff = (a.photo.lastModified - b.photo.lastModified) * direction;
    } else if (field === SORT_FIELDS.RATING) {
      diff = ((a.rating ?? 0) - (b.rating ?? 0)) * direction;
    } else {
      return comparePhotoPath(a.relPath, b.relPath) * direction;
    }

    if (diff !== 0) return diff;
    return comparePhotoPath(a.relPath, b.relPath);
  };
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
  const ratingState = rebuildRatingState(photos, ratingsByPath);
  const sorted = preparePhotosWithRatings(photos, ratingState.ratingsByPath);
  const { counts } = ratingState;
  const field = sort?.field ?? SORT_FIELDS.PATH;
  const direction = sort?.order === SORT_ORDERS.DESC ? -1 : 1;

  sorted.sort(createPhotoComparator(field, direction));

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
  let matchedCount = 0;
  for (const { photo, relPath, rating } of sorted) {
    const matches = matchesRatingFilter(rating, filter);
    if (matches) {
      matchedCount += 1;
      items.push({ ...photo, relPath, rating, outOfFilter: false });
    } else if (retainedPaths.has(relPath)) {
      items.push({ ...photo, relPath, rating, outOfFilter: true });
    }
  }

  return { items, counts, matchedCount };
}

function createFolderNode(name, path, depth) {
  return {
    kind: FILE_TREE_ROW_KINDS.FOLDER,
    name,
    path,
    depth,
    photoCount: 0,
    otherCount: 0,
    folders: [],
    files: [],
  };
}

function sortFolderNode(folder) {
  folder.folders.sort((a, b) => compareNatural(a.name, b.name));
  folder.files.sort((a, b) => compareNatural(a.name, b.name));
  for (const childFolder of folder.folders) {
    sortFolderNode(childFolder);
  }
}

export function buildFileTree(entries) {
  if (!Array.isArray(entries)) {
    throw new TypeError('entries must be an array.');
  }

  const root = createFolderNode('', '', -1);
  const folderByPath = new Map([['', root]]);

  for (const entry of entries) {
    const rawPath = entry?.relPath ?? entry?.name ?? '';
    if (typeof rawPath !== 'string' || rawPath.length === 0) continue;

    const relPath = normalizeRelativePath(rawPath);
    if (!relPath) continue;

    const segments = relPath.split('/');
    const fileName = segments[segments.length - 1];
    const dirSegments = segments.slice(0, -1);

    const ancestors = [root];
    let currentFolder = root;
    let currentPath = '';

    for (let index = 0; index < dirSegments.length; index += 1) {
      const segment = dirSegments[index];
      currentPath = currentPath ? `${currentPath}/${segment}` : segment;
      let nextFolder = folderByPath.get(currentPath);
      if (!nextFolder) {
        nextFolder = createFolderNode(segment, currentPath, index);
        folderByPath.set(currentPath, nextFolder);
        currentFolder.folders.push(nextFolder);
      }
      currentFolder = nextFolder;
      ancestors.push(currentFolder);
    }

    const isPhoto = isSupportedPhotoPath(relPath);
    const isSidecar = relPath === SIDECAR_FILENAME;

    currentFolder.files.push({
      kind: isPhoto ? FILE_TREE_ROW_KINDS.PHOTO : FILE_TREE_ROW_KINDS.OTHER,
      name: fileName,
      path: relPath,
      relPath,
      depth: dirSegments.length,
      size: entry.size ?? 0,
      lastModified: entry.lastModified ?? 0,
      isSidecar,
      entry,
    });

    for (const folder of ancestors) {
      if (isPhoto) {
        folder.photoCount += 1;
      } else {
        folder.otherCount += 1;
      }
    }
  }

  sortFolderNode(root);
  return root;
}

export function flattenFileTree(tree, collapsedFolders = null) {
  if (!tree || typeof tree !== 'object') {
    throw new TypeError('tree must be a folder node created by buildFileTree.');
  }

  const collapsedSet = new Set();
  if (collapsedFolders) {
    for (const rawPath of collapsedFolders) {
      if (typeof rawPath === 'string' && rawPath.length > 0) {
        collapsedSet.add(normalizeRelativePath(rawPath));
      }
    }
  }

  const rows = [];

  const visit = (folder) => {
    for (const subFolder of folder.folders) {
      const collapsed = collapsedSet.has(subFolder.path);
      rows.push({
        kind: FILE_TREE_ROW_KINDS.FOLDER,
        path: subFolder.path,
        name: subFolder.name,
        depth: subFolder.depth,
        photoCount: subFolder.photoCount,
        otherCount: subFolder.otherCount,
        collapsed,
      });
      if (!collapsed) {
        visit(subFolder);
      }
    }

    for (const file of folder.files) {
      rows.push({
        kind: file.kind,
        path: file.path,
        relPath: file.relPath,
        name: file.name,
        depth: file.depth,
        size: file.size,
        lastModified: file.lastModified,
        isSidecar: file.isSidecar,
        entry: file.entry,
      });
    }
  };

  visit(tree);
  return rows;
}
