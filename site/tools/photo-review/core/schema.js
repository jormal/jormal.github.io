export const RECORD_FORMAT = 'photo-review';
export const SCHEMA_VERSION = 1;
export const SIDECAR_FILENAME = 'photo-review.json';
export const MIN_RATING = 1;
export const MAX_RATING = 5;

const ISO_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isValidIsoTimestamp(value) {
  return (
    typeof value === 'string' &&
    ISO_TIMESTAMP_PATTERN.test(value) &&
    !Number.isNaN(Date.parse(value))
  );
}

function isValidRating(value) {
  return (
    value === null ||
    (Number.isInteger(value) && value >= MIN_RATING && value <= MAX_RATING)
  );
}

export function clonePhotoEntry(entry) {
  return {
    rating: entry.rating,
    note: entry.note,
    size: entry.size,
    lastModified: entry.lastModified,
    updatedAt: entry.updatedAt,
  };
}

export function photoEntriesEqual(a, b) {
  return (
    a.rating === b.rating &&
    a.note === b.note &&
    a.size === b.size &&
    a.lastModified === b.lastModified &&
    a.updatedAt === b.updatedAt
  );
}

function clonePhotoMap(map, sortKeys = false) {
  const result = {};
  const keys = Object.keys(map);
  if (sortKeys) {
    keys.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  for (const key of keys) {
    result[key] = clonePhotoEntry(map[key]);
  }

  return result;
}

function cloneSession(session) {
  if (!isPlainObject(session)) return undefined;
  const copy = {};
  if (session.lastPath !== undefined) {
    copy.lastPath = session.lastPath;
  }
  return copy;
}

function deepCloneValue(value) {
  if (Array.isArray(value)) {
    return value.map((item) => deepCloneValue(item));
  }
  if (isPlainObject(value)) {
    const copy = {};
    for (const key of Object.keys(value)) {
      copy[key] = deepCloneValue(value[key]);
    }
    return copy;
  }
  return value;
}

function validatePhotoEntry(entry, label, errors) {
  if (!isPlainObject(entry)) {
    errors.push(`${label} must be an object.`);
    return;
  }
  if (!isValidRating(entry.rating)) {
    errors.push(
      `${label}.rating must be null or an integer between ${MIN_RATING} and ${MAX_RATING}.`,
    );
  }
  if (typeof entry.note !== 'string') {
    errors.push(`${label}.note must be a string.`);
  }
  if (!Number.isSafeInteger(entry.size) || entry.size < 0) {
    errors.push(`${label}.size must be a non-negative integer.`);
  }
  if (
    typeof entry.lastModified !== 'number' ||
    !Number.isFinite(entry.lastModified) ||
    entry.lastModified < 0
  ) {
    errors.push(`${label}.lastModified must be a non-negative finite number.`);
  }
  if (!isValidIsoTimestamp(entry.updatedAt)) {
    errors.push(`${label}.updatedAt must be a valid ISO-8601 timestamp.`);
  }
}

function validatePhotoMap(map, fieldName, errors) {
  if (!isPlainObject(map)) {
    errors.push(`${fieldName} must be an object.`);
    return;
  }

  for (const key of Object.keys(map)) {
    if (key.length === 0) {
      errors.push(`${fieldName} keys must be non-empty strings.`);
      continue;
    }
    validatePhotoEntry(map[key], `${fieldName}["${key}"]`, errors);
  }
}

function validateSession(session, errors) {
  if (session === undefined) return;
  if (!isPlainObject(session)) {
    errors.push('session must be an object when provided.');
    return;
  }
  if (
    session.lastPath !== undefined &&
    (typeof session.lastPath !== 'string' || session.lastPath.length === 0)
  ) {
    errors.push('session.lastPath must be a non-empty string when provided.');
  }
}

const DEFAULT_MIGRATIONS = Object.freeze({});

export function classifyVersion(version) {
  if (!Number.isInteger(version) || version < 0) {
    return { status: 'invalid', readOnly: false, needsMigration: false };
  }
  if (version === SCHEMA_VERSION) {
    return { status: 'current', readOnly: false, needsMigration: false };
  }
  if (version > SCHEMA_VERSION) {
    return { status: 'future', readOnly: true, needsMigration: false };
  }
  return { status: 'legacy', readOnly: false, needsMigration: true };
}

export function validateRecord(record) {
  const errors = [];

  if (!isPlainObject(record)) {
    return {
      valid: false,
      readOnly: false,
      needsMigration: false,
      versionStatus: 'invalid',
      errors: ['Record must be a plain object.'],
    };
  }

  if (record.format !== RECORD_FORMAT) {
    errors.push(`format must be "${RECORD_FORMAT}".`);
  }

  const versionInfo = classifyVersion(record.version);
  if (versionInfo.status === 'invalid') {
    errors.push('version must be a non-negative integer.');
  }

  if (typeof record.albumId !== 'string' || record.albumId.length === 0) {
    errors.push('albumId must be a non-empty string.');
  }

  if (typeof record.rootName !== 'string' || record.rootName.length === 0) {
    errors.push('rootName must be a non-empty string.');
  }

  if (!isValidIsoTimestamp(record.savedAt)) {
    errors.push('savedAt must be a valid ISO-8601 timestamp.');
  }

  validateSession(record.session, errors);

  if (versionInfo.status === 'current') {
    validatePhotoMap(record.photos, 'photos', errors);
    validatePhotoMap(record.orphans, 'orphans', errors);
  } else if (versionInfo.status !== 'invalid') {
    // Non-current valid versions (future or legacy) may differ in entry shape; check only shared map shapes.
    if (record.photos !== undefined && !isPlainObject(record.photos)) {
      errors.push('photos must be an object when provided.');
    }
    if (record.orphans !== undefined && !isPlainObject(record.orphans)) {
      errors.push('orphans must be an object when provided.');
    }
  }

  if (errors.length > 0) {
    return {
      valid: false,
      readOnly: false,
      needsMigration: false,
      versionStatus: versionInfo.status,
      errors,
    };
  }

  return {
    valid: true,
    readOnly: versionInfo.readOnly,
    needsMigration: versionInfo.needsMigration,
    versionStatus: versionInfo.status,
    errors: [],
  };
}

export function createEmptyRecord({
  albumId,
  rootName,
  savedAt,
  session,
} = {}) {
  if (typeof albumId !== 'string' || albumId.length === 0) {
    throw new TypeError('albumId must be a non-empty string.');
  }
  if (typeof rootName !== 'string' || rootName.length === 0) {
    throw new TypeError('rootName must be a non-empty string.');
  }
  if (!isValidIsoTimestamp(savedAt)) {
    throw new TypeError('savedAt must be a valid ISO-8601 timestamp.');
  }

  const sessionErrors = [];
  validateSession(session, sessionErrors);
  if (sessionErrors.length > 0) {
    throw new TypeError(sessionErrors[0]);
  }

  const record = {
    format: RECORD_FORMAT,
    version: SCHEMA_VERSION,
    albumId,
    rootName,
    savedAt,
    photos: {},
    orphans: {},
  };

  if (session !== undefined) {
    record.session = cloneSession(session);
  }

  return record;
}

export function migrate(record, migrations = DEFAULT_MIGRATIONS) {
  if (!isPlainObject(record)) {
    throw new TypeError('Record must be a plain object.');
  }
  if (record.format !== RECORD_FORMAT) {
    throw new Error(`Unsupported record format: ${String(record.format)}.`);
  }

  const versionInfo = classifyVersion(record.version);
  if (versionInfo.status === 'invalid') {
    throw new Error('Record version must be a non-negative integer.');
  }
  if (versionInfo.status === 'future') {
    throw new Error(
      `Cannot migrate future schema version ${record.version} to ${SCHEMA_VERSION}.`,
    );
  }

  let current = deepCloneValue(record);

  while (current.version < SCHEMA_VERSION) {
    const step = migrations[current.version];
    if (typeof step !== 'function') {
      throw new Error(
        `No migration defined from schema version ${current.version}.`,
      );
    }
    const next = step(deepCloneValue(current));
    if (
      !isPlainObject(next) ||
      !Number.isInteger(next.version) ||
      next.version <= current.version
    ) {
      throw new Error(
        `Migration from version ${current.version} did not advance schema version.`,
      );
    }
    current = next;
  }

  const validation = validateRecord(current);
  if (!validation.valid) {
    throw new Error(
      `Migrated record is invalid: ${validation.errors.join(' ')}`,
    );
  }

  return current;
}

export function serializeRecord(record) {
  const validation = validateRecord(record);
  if (!validation.valid) {
    throw new Error(
      `Cannot serialize invalid record: ${validation.errors.join(' ')}`,
    );
  }
  if (validation.readOnly) {
    throw new Error(
      `Cannot serialize read-only future schema version ${record.version}.`,
    );
  }
  if (validation.needsMigration) {
    throw new Error(
      `Migrate legacy schema version ${record.version} before serializing.`,
    );
  }

  const normalized = {
    format: RECORD_FORMAT,
    version: SCHEMA_VERSION,
    albumId: record.albumId,
    rootName: record.rootName,
    savedAt: record.savedAt,
  };

  if (record.session !== undefined && record.session.lastPath !== undefined) {
    normalized.session = { lastPath: record.session.lastPath };
  } else if (record.session !== undefined) {
    normalized.session = {};
  }

  normalized.photos = clonePhotoMap(record.photos, true);
  normalized.orphans = clonePhotoMap(record.orphans, true);

  return `${JSON.stringify(normalized, null, 2)}\n`;
}

export function parseRecord(jsonText, options = {}) {
  if (typeof jsonText !== 'string') {
    return {
      ok: false,
      reason: 'invalid-json',
      errors: ['Record input must be a JSON string.'],
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return {
      ok: false,
      reason: 'invalid-json',
      errors: ['Record is not valid JSON.'],
    };
  }

  const validation = validateRecord(parsed);
  if (!validation.valid) {
    return {
      ok: false,
      reason: 'invalid-schema',
      errors: validation.errors,
    };
  }

  if (validation.versionStatus === 'future') {
    return {
      ok: true,
      record: deepCloneValue(parsed),
      readOnly: true,
      migrated: false,
      versionStatus: 'future',
    };
  }

  if (validation.versionStatus === 'legacy') {
    try {
      const migratedRecord = migrate(parsed, options.migrations);
      return {
        ok: true,
        record: migratedRecord,
        readOnly: false,
        migrated: true,
        versionStatus: 'legacy',
      };
    } catch (error) {
      return {
        ok: false,
        reason: 'migration-failed',
        errors: [error.message],
      };
    }
  }

  const cloned = {
    format: parsed.format,
    version: parsed.version,
    albumId: parsed.albumId,
    rootName: parsed.rootName,
    savedAt: parsed.savedAt,
    photos: clonePhotoMap(parsed.photos, false),
    orphans: clonePhotoMap(parsed.orphans, false),
  };

  if (parsed.session !== undefined) {
    cloned.session = cloneSession(parsed.session);
  }

  return {
    ok: true,
    record: cloned,
    readOnly: false,
    migrated: false,
    versionStatus: 'current',
  };
}

function photoMapsEqual(mapA, mapB) {
  const keysA = Object.keys(mapA);
  const keysB = Object.keys(mapB);
  if (keysA.length !== keysB.length) return false;

  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(mapB, key)) return false;
    if (!photoEntriesEqual(mapA[key], mapB[key])) {
      return false;
    }
  }

  return true;
}

function extractCurrentRecord(input) {
  if (typeof input === 'string') {
    const parsed = parseRecord(input);
    if (!parsed.ok || parsed.readOnly) return null;
    return parsed.record;
  }

  const validation = validateRecord(input);
  if (!validation.valid || validation.readOnly || validation.needsMigration) {
    return null;
  }
  return input;
}

export function isRecordContentEqual(written, reread) {
  const recordA = extractCurrentRecord(written);
  const recordB = extractCurrentRecord(reread);
  if (!recordA || !recordB) return false;

  if (
    recordA.format !== recordB.format ||
    recordA.version !== recordB.version ||
    recordA.albumId !== recordB.albumId ||
    recordA.rootName !== recordB.rootName ||
    recordA.savedAt !== recordB.savedAt
  ) {
    return false;
  }

  const lastPathA = recordA.session?.lastPath ?? null;
  const lastPathB = recordB.session?.lastPath ?? null;
  if (lastPathA !== lastPathB) return false;

  return (
    photoMapsEqual(recordA.photos, recordB.photos) &&
    photoMapsEqual(recordA.orphans, recordB.orphans)
  );
}
