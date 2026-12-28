import { createFingerprint, normalizeRelativePath } from './keys.js';
import { clonePhotoEntry, photoEntriesEqual } from './schema.js';

export const UNEXPORTED_WARNING_THRESHOLD = 100;

function normalizeEntryMap(map) {
  const normalized = new Map();
  if (!map || typeof map !== 'object') return normalized;

  for (const [rawPath, entry] of Object.entries(map)) {
    const key = normalizeRelativePath(rawPath);
    const existing = normalized.get(key);
    if (
      !existing ||
      Date.parse(entry.updatedAt) > Date.parse(existing.updatedAt)
    ) {
      normalized.set(key, entry);
    }
  }

  return normalized;
}

function mergeEntryMaps(localMapInput, remoteMapInput) {
  const localMap = normalizeEntryMap(localMapInput);
  const remoteMap = normalizeEntryMap(remoteMapInput);
  const allKeys = new Set([...localMap.keys(), ...remoteMap.keys()]);
  const sortedKeys = [...allKeys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const merged = {};
  const counts = {
    total: 0,
    fromLocal: 0,
    fromRemote: 0,
    same: 0,
    localOnly: 0,
    remoteOnly: 0,
    localWon: 0,
    remoteWon: 0,
  };

  for (const key of sortedKeys) {
    const localEntry = localMap.get(key);
    const remoteEntry = remoteMap.get(key);

    if (localEntry && !remoteEntry) {
      merged[key] = clonePhotoEntry(localEntry);
      counts.localOnly += 1;
      counts.fromLocal += 1;
    } else if (!localEntry && remoteEntry) {
      merged[key] = clonePhotoEntry(remoteEntry);
      counts.remoteOnly += 1;
      counts.fromRemote += 1;
    } else if (photoEntriesEqual(localEntry, remoteEntry)) {
      merged[key] = clonePhotoEntry(localEntry);
      counts.same += 1;
    } else {
      const localTime = Date.parse(localEntry.updatedAt);
      const remoteTime = Date.parse(remoteEntry.updatedAt);

      if (remoteTime > localTime) {
        merged[key] = clonePhotoEntry(remoteEntry);
        counts.remoteWon += 1;
        counts.fromRemote += 1;
      } else {
        // On equal updatedAt timestamps, keep the local entry (D16).
        merged[key] = clonePhotoEntry(localEntry);
        counts.localWon += 1;
        counts.fromLocal += 1;
      }
    }

    counts.total += 1;
  }

  return { merged, counts };
}

function getEntriesAtPath(entryMaps, relPath) {
  const entries = [];
  for (const map of [entryMaps.photos, entryMaps.orphans]) {
    const entry = map.get(relPath);
    if (entry) entries.push(entry);
  }
  return entries;
}

function getLatestEntry(entries) {
  let latest = entries[0];
  for (const entry of entries.slice(1)) {
    if (Date.parse(entry.updatedAt) > Date.parse(latest.updatedAt)) {
      latest = entry;
    }
  }
  return latest;
}

function deduplicateMergedPaths(photos, orphans, localRecord, remoteRecord) {
  const localMaps = {
    photos: normalizeEntryMap(localRecord.photos),
    orphans: normalizeEntryMap(localRecord.orphans),
  };
  const remoteMaps = {
    photos: normalizeEntryMap(remoteRecord.photos),
    orphans: normalizeEntryMap(remoteRecord.orphans),
  };

  for (const relPath of Object.keys(photos)) {
    if (!Object.prototype.hasOwnProperty.call(orphans, relPath)) continue;

    const localEntries = getEntriesAtPath(localMaps, relPath);
    const remoteEntries = getEntriesAtPath(remoteMaps, relPath);
    const entry = getLatestEntry([...localEntries, ...remoteEntries]);

    if (localMaps.orphans.has(relPath)) {
      delete photos[relPath];
      orphans[relPath] = clonePhotoEntry(entry);
    } else if (
      localMaps.photos.has(relPath) ||
      remoteMaps.photos.has(relPath)
    ) {
      photos[relPath] = clonePhotoEntry(entry);
      delete orphans[relPath];
    } else {
      delete photos[relPath];
      orphans[relPath] = clonePhotoEntry(entry);
    }
  }
}

function pickSession(localRecord, remoteRecord, remoteNewer) {
  const primary = remoteNewer ? remoteRecord.session : localRecord.session;
  const fallback = remoteNewer ? localRecord.session : remoteRecord.session;
  const chosen = primary !== undefined ? primary : fallback;
  if (chosen === undefined) return undefined;

  const copy = {};
  if (chosen.lastPath !== undefined) {
    copy.lastPath = normalizeRelativePath(chosen.lastPath);
  }
  return copy;
}

export function mergeRecords(localRecord, remoteRecord, options = {}) {
  const { merged: photos, counts } = mergeEntryMaps(
    localRecord.photos,
    remoteRecord.photos,
  );
  const { merged: orphans, counts: orphanCounts } = mergeEntryMaps(
    localRecord.orphans ?? {},
    remoteRecord.orphans ?? {},
  );
  deduplicateMergedPaths(photos, orphans, localRecord, remoteRecord);

  const localSavedAt = Date.parse(localRecord.savedAt);
  const remoteSavedAt = Date.parse(remoteRecord.savedAt);
  const remoteNewer = remoteSavedAt > localSavedAt;
  const savedAt =
    options.savedAt ??
    (remoteNewer ? remoteRecord.savedAt : localRecord.savedAt);

  const record = {
    format: localRecord.format,
    version: localRecord.version,
    albumId: localRecord.albumId,
    rootName: localRecord.rootName,
    savedAt,
    photos,
    orphans,
  };

  const session =
    options.session !== undefined
      ? options.session
        ? { ...options.session }
        : undefined
      : pickSession(localRecord, remoteRecord, remoteNewer);

  if (session !== undefined) {
    record.session = session;
  }

  return {
    record,
    counts,
    orphanCounts,
  };
}

function entryMapWithoutPaths(mapInput, excludedPaths) {
  const entries = {};
  for (const [path, entry] of normalizeEntryMap(mapInput).entries()) {
    if (!excludedPaths.has(path)) entries[path] = clonePhotoEntry(entry);
  }
  return entries;
}

function addEntriesByFingerprint(entries, grouped) {
  for (const [path, entry] of Object.entries(entries)) {
    const fingerprint = createFingerprint(entry);
    const matches = grouped.get(fingerprint);
    if (matches) matches.push({ path, entry });
    else grouped.set(fingerprint, [{ path, entry }]);
  }
}

export function mergeRecordsForWrite(localRecord, remoteRecord) {
  const localPhotos = normalizeEntryMap(localRecord.photos);
  const remotePaths = new Set([
    ...normalizeEntryMap(remoteRecord.photos).keys(),
    ...normalizeEntryMap(remoteRecord.orphans).keys(),
  ]);
  const localCandidates = entryMapWithoutPaths(localRecord.photos, remotePaths);
  const remoteCandidates = entryMapWithoutPaths(
    remoteRecord.photos,
    localPhotos,
  );
  const remoteOrphanCandidates = entryMapWithoutPaths(
    remoteRecord.orphans,
    localPhotos,
  );
  const localByFingerprint = new Map();
  const remoteByFingerprint = new Map();
  addEntriesByFingerprint(localCandidates, localByFingerprint);
  addEntriesByFingerprint(remoteCandidates, remoteByFingerprint);
  addEntriesByFingerprint(remoteOrphanCandidates, remoteByFingerprint);

  const remotePhotos = entryMapWithoutPaths(remoteRecord.photos, new Set());
  const remoteOrphans = entryMapWithoutPaths(remoteRecord.orphans, new Set());

  for (const [fingerprint, localMatches] of localByFingerprint) {
    const remoteMatches = remoteByFingerprint.get(fingerprint);
    if (localMatches.length !== 1 || remoteMatches?.length !== 1) continue;

    const [{ path: localPath, entry: localEntry }] = localMatches;
    const [{ path: remotePath, entry: remoteEntry }] = remoteMatches;
    delete remotePhotos[remotePath];
    delete remoteOrphans[remotePath];

    if (Date.parse(remoteEntry.updatedAt) > Date.parse(localEntry.updatedAt)) {
      remotePhotos[localPath] = clonePhotoEntry(remoteEntry);
    }
  }

  return mergeRecords(localRecord, {
    ...remoteRecord,
    photos: remotePhotos,
    orphans: remoteOrphans,
  });
}

export function countChangesSince(record, sinceIsoTimestamp = null) {
  if (!record || typeof record !== 'object') {
    throw new TypeError('record must be an object.');
  }

  let sinceTime = null;
  if (sinceIsoTimestamp !== null && sinceIsoTimestamp !== undefined) {
    sinceTime = Date.parse(sinceIsoTimestamp);
    if (Number.isNaN(sinceTime)) {
      throw new RangeError(
        'sinceIsoTimestamp must be a valid ISO timestamp or null.',
      );
    }
  }

  let count = 0;
  for (const map of [record.photos ?? {}, record.orphans ?? {}]) {
    for (const entry of Object.values(map)) {
      if (sinceTime === null || Date.parse(entry.updatedAt) > sinceTime) {
        count += 1;
      }
    }
  }

  return count;
}

export function reconcileRecords(record, scannedFiles) {
  if (!record || typeof record !== 'object') {
    throw new TypeError('record must be an object.');
  }
  if (!Array.isArray(scannedFiles)) {
    throw new TypeError('scannedFiles must be an array.');
  }

  const scannedByPath = new Map();
  for (const file of scannedFiles) {
    const relPath = normalizeRelativePath(file.relPath);
    scannedByPath.set(relPath, {
      relPath,
      size: file.size,
      lastModified: file.lastModified,
    });
  }

  const nextPhotos = {};
  const missingEntries = [];
  const existingPhotos = normalizeEntryMap(record.photos);
  const existingOrphans = normalizeEntryMap(record.orphans);
  const existingEntries = new Map();

  for (const [relPath, entry] of existingPhotos.entries()) {
    existingEntries.set(relPath, { entry, wasOrphan: false });
  }

  for (const [relPath, entry] of existingOrphans.entries()) {
    const existing = existingEntries.get(relPath);
    if (
      !existing ||
      Date.parse(entry.updatedAt) > Date.parse(existing.entry.updatedAt)
    ) {
      existingEntries.set(relPath, { entry, wasOrphan: true });
    }
  }

  for (const [relPath, { entry, wasOrphan }] of existingEntries.entries()) {
    if (scannedByPath.has(relPath)) {
      nextPhotos[relPath] = clonePhotoEntry(entry);
    } else {
      missingEntries.push({ oldPath: relPath, entry, wasOrphan });
    }
  }

  const unmatchedFiles = [];
  for (const [relPath, file] of scannedByPath.entries()) {
    if (!Object.prototype.hasOwnProperty.call(nextPhotos, relPath)) {
      unmatchedFiles.push(file);
    }
  }

  const missingByFp = new Map();
  for (const item of missingEntries) {
    const fp = createFingerprint(item.entry);
    const list = missingByFp.get(fp);
    if (list) {
      list.push(item);
    } else {
      missingByFp.set(fp, [item]);
    }
  }

  const filesByFp = new Map();
  for (const file of unmatchedFiles) {
    const fp = createFingerprint(file);
    const list = filesByFp.get(fp);
    if (list) {
      list.push(file);
    } else {
      filesByFp.set(fp, [file]);
    }
  }

  const nextOrphans = {};
  const reconnected = [];
  const orphanedPaths = [];

  for (const item of missingEntries) {
    const fp = createFingerprint(item.entry);
    const matchingMissing = missingByFp.get(fp);
    const matchingFiles = filesByFp.get(fp);

    if (
      matchingMissing.length === 1 &&
      matchingFiles &&
      matchingFiles.length === 1
    ) {
      const target = matchingFiles[0];
      nextPhotos[target.relPath] = clonePhotoEntry(item.entry);
      reconnected.push({
        from: item.oldPath,
        to: target.relPath,
        fingerprint: fp,
      });
    } else {
      nextOrphans[item.oldPath] = clonePhotoEntry(item.entry);
      if (!item.wasOrphan) {
        orphanedPaths.push(item.oldPath);
      }
    }
  }

  const nextRecord = {
    format: record.format,
    version: record.version,
    albumId: record.albumId,
    rootName: record.rootName,
    savedAt: record.savedAt,
    photos: nextPhotos,
    orphans: nextOrphans,
  };

  if (record.session !== undefined) {
    nextRecord.session = { ...record.session };
  }

  return {
    record: nextRecord,
    reconnected,
    orphanedPaths,
    missingCount: missingEntries.filter((item) => !item.wasOrphan).length,
  };
}
