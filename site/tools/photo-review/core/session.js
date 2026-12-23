import {
  ALBUM_MATCH_AUTO_THRESHOLD,
  evaluateAlbumMatch,
  normalizeRelativePath,
} from './keys.js';
import {
  MAX_RATING,
  MIN_RATING,
  SCHEMA_VERSION,
  clonePhotoEntry,
  isValidRating,
} from './schema.js';

function parseTimestampMs(value) {
  if (typeof value !== 'string' || value.length === 0) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

export function getLatestTimestamp(...timestamps) {
  let latestValue = null;
  let latestMs = -Infinity;

  for (const ts of timestamps) {
    const ms = parseTimestampMs(ts);
    if (ms !== null && ms > latestMs) {
      latestMs = ms;
      latestValue = ts;
    }
  }

  return latestValue;
}

export function applyPhotoUpdate(record, photo, patch, nowIso) {
  if (!record || typeof record !== 'object') {
    throw new TypeError('record must be an object.');
  }
  if (!photo || typeof photo !== 'object') {
    throw new TypeError('photo must be an object.');
  }
  if (!patch || typeof patch !== 'object') {
    throw new TypeError('patch must be an object.');
  }
  if (parseTimestampMs(nowIso) === null) {
    throw new TypeError('nowIso must be a valid ISO timestamp string.');
  }

  const relPath = normalizeRelativePath(photo.relPath);
  const photosMap = record.photos ?? {};
  const existing = Object.prototype.hasOwnProperty.call(photosMap, relPath)
    ? photosMap[relPath]
    : null;

  const nextRating =
    patch.rating !== undefined
      ? patch.rating
      : existing
        ? existing.rating
        : null;
  const nextNote =
    patch.note !== undefined ? patch.note : existing ? existing.note : '';

  if (nextRating !== null && !isValidRating(nextRating)) {
    throw new TypeError(
      `rating must be null or an integer between ${MIN_RATING} and ${MAX_RATING}.`,
    );
  }
  if (typeof nextNote !== 'string') {
    throw new TypeError('note must be a string.');
  }

  if (!existing) {
    if (nextRating === null && nextNote === '') {
      return { record, entry: null, changed: false };
    }
  } else if (existing.rating === nextRating && existing.note === nextNote) {
    return { record, entry: clonePhotoEntry(existing), changed: false };
  }

  const size =
    Number.isSafeInteger(photo.size) && photo.size >= 0
      ? photo.size
      : (existing?.size ?? 0);
  const lastModified =
    typeof photo.lastModified === 'number' &&
    Number.isFinite(photo.lastModified) &&
    photo.lastModified >= 0
      ? photo.lastModified
      : (existing?.lastModified ?? 0);

  const nextEntry = {
    rating: nextRating,
    note: nextNote,
    size,
    lastModified,
    updatedAt: nowIso,
  };

  const nextPhotos = {
    ...photosMap,
    [relPath]: nextEntry,
  };

  const nextRecord = {
    ...record,
    photos: nextPhotos,
  };

  return {
    record: nextRecord,
    entry: clonePhotoEntry(nextEntry),
    changed: true,
  };
}

function getAlbumRecencyMs(album) {
  return (
    parseTimestampMs(album.updatedAt) ??
    parseTimestampMs(album.record?.savedAt) ??
    -Infinity
  );
}

function compareAlbumMatches(a, b) {
  const rankA = a.match.decision === 'auto' ? 2 : 1;
  const rankB = b.match.decision === 'auto' ? 2 : 1;
  if (rankA !== rankB) return rankA - rankB;
  if (a.match.ratio !== b.match.ratio) return a.match.ratio - b.match.ratio;
  if (a.match.matchedCount !== b.match.matchedCount) {
    return a.match.matchedCount - b.match.matchedCount;
  }
  const timeA = getAlbumRecencyMs(a.album);
  const timeB = getAlbumRecencyMs(b.album);
  if (timeA === timeB) return 0;
  return timeA > timeB ? 1 : -1;
}

export function selectBestAlbumMatch(
  scannedPhotos,
  storedAlbums,
  threshold = ALBUM_MATCH_AUTO_THRESHOLD,
) {
  if (!Array.isArray(storedAlbums) || storedAlbums.length === 0) {
    return { decision: 'new', album: null, match: null };
  }

  let best = null;

  for (const album of storedAlbums) {
    if (!album || typeof album !== 'object' || !album.albumId) continue;
    const storedEntries = Array.isArray(album.photoList)
      ? album.photoList
      : (album.record?.photos ?? []);
    const match = evaluateAlbumMatch(scannedPhotos, storedEntries, threshold);
    if (match.decision === 'new') continue;

    const candidate = { album, match };
    if (!best || compareAlbumMatches(candidate, best) > 0) {
      best = candidate;
    }
  }

  if (!best) {
    return { decision: 'new', album: null, match: null };
  }

  return {
    decision: best.match.decision,
    album: best.album,
    match: best.match,
  };
}

export function resolveAlbumIdentification({
  sidecarRecord = null,
  provisionalAlbumId = null,
  scannedPhotos = [],
  storedAlbums = [],
  threshold = ALBUM_MATCH_AUTO_THRESHOLD,
} = {}) {
  if (sidecarRecord && typeof sidecarRecord.albumId === 'string') {
    return {
      decision: 'resolved',
      source: 'sidecar',
      albumId: sidecarRecord.albumId,
      album: null,
      match: null,
    };
  }

  if (typeof provisionalAlbumId === 'string' && provisionalAlbumId.length > 0) {
    return {
      decision: 'resolved',
      source: 'provisional-map',
      albumId: provisionalAlbumId,
      album: null,
      match: null,
    };
  }

  const best = selectBestAlbumMatch(scannedPhotos, storedAlbums, threshold);
  if (best.decision === 'auto' && best.album) {
    return {
      decision: 'resolved',
      source: 'match-auto',
      albumId: best.album.albumId,
      album: best.album,
      match: best.match,
    };
  }

  if (best.decision === 'candidate' && best.album) {
    return {
      decision: 'confirm-candidate',
      source: 'match-candidate',
      albumId: null,
      album: best.album,
      match: best.match,
    };
  }

  return {
    decision: 'new',
    source: 'new',
    albumId: null,
    album: null,
    match: null,
  };
}

export function resolveInitialPhotoIndex(
  photos,
  { browserLastPath = null, recordLastPath = null } = {},
) {
  if (!Array.isArray(photos) || photos.length === 0) {
    return { index: -1, resumedFromLastPath: false, matchedPath: null };
  }

  const candidates = [browserLastPath, recordLastPath];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || candidate.length === 0) continue;
    const normalized = normalizeRelativePath(candidate);
    const index = photos.findIndex(
      (photo) => normalizeRelativePath(photo.relPath) === normalized,
    );
    if (index >= 0) {
      return {
        index,
        resumedFromLastPath: true,
        matchedPath: photos[index].relPath,
      };
    }
  }

  return {
    index: 0,
    resumedFromLastPath: false,
    matchedPath: photos[0].relPath,
  };
}

export function countRatedEntries(record) {
  if (!record || typeof record !== 'object' || !record.photos) return 0;
  let count = 0;
  for (const entry of Object.values(record.photos)) {
    if (entry && isValidRating(entry.rating)) {
      count += 1;
    }
  }
  return count;
}

export function countStoredEntries(record) {
  if (!record || typeof record !== 'object') return 0;
  const photoCount =
    record.photos && typeof record.photos === 'object'
      ? Object.keys(record.photos).length
      : 0;
  const orphanCount =
    record.orphans && typeof record.orphans === 'object'
      ? Object.keys(record.orphans).length
      : 0;
  return photoCount + orphanCount;
}

export function findFirstUnratedIndex(photos, record) {
  if (!Array.isArray(photos) || photos.length === 0) return -1;
  const photoMap = record?.photos ?? {};
  for (let index = 0; index < photos.length; index += 1) {
    const entry = photoMap[photos[index].relPath];
    if (!isValidRating(entry?.rating)) {
      return index;
    }
  }
  return -1;
}

export function prepareExportRecord(
  record,
  { currentPath = null, nowIso } = {},
) {
  if (!record || typeof record !== 'object') {
    throw new TypeError('record must be an object.');
  }

  if (Number.isInteger(record.version) && record.version > SCHEMA_VERSION) {
    return record;
  }

  if (parseTimestampMs(nowIso) === null) {
    throw new TypeError('nowIso must be a valid ISO timestamp string.');
  }

  const next = {
    ...record,
    savedAt: nowIso,
  };

  if (typeof currentPath === 'string' && currentPath.length > 0) {
    next.session = { lastPath: normalizeRelativePath(currentPath) };
  } else if (record.session !== undefined) {
    next.session = { ...record.session };
  }

  return next;
}
