export const SUPPORTED_PHOTO_EXTENSIONS = Object.freeze([
  'jpg',
  'jpeg',
  'png',
  'gif',
  'webp',
  'avif',
  'heic',
  'heif',
]);

export const ALBUM_MATCH_AUTO_THRESHOLD = 0.8;

const SUPPORTED_EXTENSION_SET = new Set(SUPPORTED_PHOTO_EXTENSIONS);
const HEIC_EXTENSION_SET = new Set(['heic', 'heif']);

export function normalizeRelativePath(relPath) {
  if (typeof relPath !== 'string') {
    throw new TypeError('Relative path must be a string.');
  }

  let normalized = relPath.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  while (normalized.startsWith('./') || normalized.startsWith('/')) {
    normalized = normalized.startsWith('./')
      ? normalized.slice(2)
      : normalized.slice(1);
  }
  while (normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1);
  }

  return normalized.normalize('NFC');
}

export function getFileExtension(pathOrName) {
  if (typeof pathOrName !== 'string' || pathOrName.length === 0) return '';
  const normalized = pathOrName.replace(/\\/g, '/');
  const slashIndex = normalized.lastIndexOf('/');
  const basename =
    slashIndex >= 0 ? normalized.slice(slashIndex + 1) : normalized;
  const dotIndex = basename.lastIndexOf('.');
  if (dotIndex <= 0 || dotIndex === basename.length - 1) return '';
  return basename.slice(dotIndex + 1).toLowerCase();
}

export function isSupportedPhotoPath(pathOrName) {
  return SUPPORTED_EXTENSION_SET.has(getFileExtension(pathOrName));
}

export function isHeicPath(pathOrName) {
  return HEIC_EXTENSION_SET.has(getFileExtension(pathOrName));
}

export function getFolderPath(relPath) {
  if (typeof relPath !== 'string' || relPath.length === 0) return '';
  const normalized = normalizeRelativePath(relPath);
  const slashIndex = normalized.lastIndexOf('/');
  return slashIndex >= 0 ? normalized.slice(0, slashIndex) : '';
}

export function getAncestorFolderPaths(relPath) {
  const folder = getFolderPath(relPath);
  if (!folder) return [];
  const ancestors = [];
  let current = '';
  for (const part of folder.split('/')) {
    current = current ? `${current}/${part}` : part;
    ancestors.push(current);
  }
  return ancestors;
}

export function createFingerprint(entry) {
  if (!entry || typeof entry !== 'object') {
    throw new TypeError(
      'Fingerprint input must be an object with size and lastModified.',
    );
  }
  const { size, lastModified } = entry;
  if (!Number.isSafeInteger(size) || size < 0) {
    throw new TypeError('size must be a non-negative integer.');
  }
  if (
    typeof lastModified !== 'number' ||
    !Number.isFinite(lastModified) ||
    lastModified < 0
  ) {
    throw new TypeError('lastModified must be a non-negative finite number.');
  }
  return `${size}:${lastModified}`;
}

function encodeAlbumIdPrefix(albumId) {
  if (typeof albumId !== 'string' || albumId.length === 0) {
    throw new TypeError('albumId must be a non-empty string.');
  }
  return encodeURIComponent(albumId);
}

export function createThumbnailCacheKey({
  albumId,
  relPath,
  size,
  lastModified,
}) {
  const encodedAlbumId = encodeAlbumIdPrefix(albumId);
  const normalizedPath = normalizeRelativePath(relPath);
  if (!normalizedPath) {
    throw new TypeError('relPath must be a non-empty relative path.');
  }
  const fingerprint = createFingerprint({ size, lastModified });
  return `${encodedAlbumId}\u0000${normalizedPath}\u0000${fingerprint}`;
}

export function getThumbnailAlbumKeyRange(albumId) {
  const encodedAlbumId = encodeAlbumIdPrefix(albumId);
  return {
    lower: `${encodedAlbumId}\u0000`,
    upper: `${encodedAlbumId}\u0001`,
  };
}

// Uses the global Web Crypto API (available in both browsers and Node) to avoid
// hand-rolling SHA-256; this is the only platform API used here and makes this function async.
export async function computeProvisionalAlbumKey(rootName, entries) {
  if (typeof rootName !== 'string') {
    throw new TypeError('rootName must be a string.');
  }
  if (!Array.isArray(entries)) {
    throw new TypeError('entries must be an array.');
  }

  const normalizedRoot = rootName.normalize('NFC');
  const normalizedEntries = entries.map((entry) => ({
    relPath: normalizeRelativePath(entry.relPath),
    size: entry.size,
  }));

  normalizedEntries.sort((a, b) => {
    if (a.relPath < b.relPath) return -1;
    if (a.relPath > b.relPath) return 1;
    return a.size - b.size;
  });

  const parts = [`${normalizedRoot.length}:${normalizedRoot}`];
  for (const entry of normalizedEntries) {
    parts.push(`${entry.relPath.length}:${entry.relPath}:${entry.size}`);
  }

  const payload = new TextEncoder().encode(parts.join('\0'));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', payload);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

function toPathSizeMap(collection) {
  const map = new Map();
  if (Array.isArray(collection)) {
    for (const entry of collection) {
      map.set(normalizeRelativePath(entry.relPath), entry.size);
    }
    return map;
  }
  if (collection && typeof collection === 'object') {
    for (const [relPath, entry] of Object.entries(collection)) {
      map.set(normalizeRelativePath(relPath), entry.size);
    }
    return map;
  }
  throw new TypeError('Collection must be an array or a path-keyed object.');
}

export function evaluateAlbumMatch(
  scannedEntries,
  storedEntries,
  threshold = ALBUM_MATCH_AUTO_THRESHOLD,
) {
  const scannedMap = toPathSizeMap(scannedEntries);
  const storedMap = toPathSizeMap(storedEntries);

  let matchedCount = 0;
  for (const [relPath, size] of scannedMap.entries()) {
    if (storedMap.has(relPath) && storedMap.get(relPath) === size) {
      matchedCount += 1;
    }
  }

  const denominator = Math.max(scannedMap.size, storedMap.size);
  const ratio = denominator === 0 ? 0 : matchedCount / denominator;

  let decision = 'new';
  if (matchedCount > 0) {
    decision = ratio >= threshold ? 'auto' : 'candidate';
  }

  return {
    matchedCount,
    scannedCount: scannedMap.size,
    storedCount: storedMap.size,
    ratio,
    decision,
  };
}
