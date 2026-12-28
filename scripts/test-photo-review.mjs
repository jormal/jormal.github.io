import assert from 'node:assert/strict';

import {
  MAX_RATING,
  MIN_RATING,
  RECORD_FORMAT,
  SCHEMA_VERSION,
  SIDECAR_FILENAME,
  classifyVersion,
  createEmptyRecord,
  isRecordContentEqual,
  migrate,
  parseRecord,
  serializeRecord,
  validateRecord,
} from '../site/tools/photo-review/core/schema.js';
import {
  UNEXPORTED_WARNING_THRESHOLD,
  countChangesSince,
  mergeRecords,
  mergeRecordsForWrite,
  reconcileRecords,
} from '../site/tools/photo-review/core/merge.js';
import {
  ALBUM_MATCH_AUTO_THRESHOLD,
  SUPPORTED_PHOTO_EXTENSIONS,
  computeProvisionalAlbumKey,
  createFingerprint,
  createThumbnailCacheKey,
  evaluateAlbumMatch,
  getFileExtension,
  getFolderPath,
  getThumbnailAlbumKeyRange,
  isHeicPath,
  isSupportedPhotoPath,
  normalizeRelativePath,
} from '../site/tools/photo-review/core/keys.js';
import {
  FILE_TREE_ROW_KINDS,
  FILTER_MODES,
  SORT_FIELDS,
  SORT_ORDERS,
  buildFileTree,
  compareNatural,
  comparePhotoPath,
  countByRating,
  createOutOfFilterState,
  findAdjacentFolderIndex,
  findUnratedPhotoIndex,
  filterAndSortPhotos,
  filterPhotoEntries,
  flattenFileTree,
  matchesRatingFilter,
  normalizePhotoViewState,
  normalizeRating,
  rebuildRatingState,
  sortPhotos,
  updateOutOfFilterOnNavigate,
  updateOutOfFilterOnRating,
} from '../site/tools/photo-review/core/filter.js';
import {
  FILE_TREE_ROW_HEIGHT,
  FILMSTRIP_TILE_SIZE,
  GRID_TILE_SIZE_MEDIUM,
  GRID_TILE_SIZE_SMALL,
  MAX_ZOOM_SCALE,
  MIN_OBJECT_URL_LIMIT,
  OBJECT_URL_SCREEN_MULTIPLIER,
  VIRTUAL_OVERSCAN_SCREENS,
  calculateObjectUrlLimit,
  clampViewportTransform,
  getFitScale,
  getGridFirstVisibleFolder,
  getGridVerticalTargetIndex,
  getGridVisibleRange,
  getHorizontalVisibleRange,
  getNormalizedCenter,
  isAtScale,
  restoreViewportFromNormalizedCenter,
  getVerticalVisibleRange,
  hasFolderBoundaryBefore,
  getZoomStep,
  preserveViewportOnPhotoChange,
  shouldSetFitIntentOnZoomStep,
  zoomViewportAtPoint,
} from '../site/tools/photo-review/core/viewport.js';
import {
  LARGE_PHOTO_PIXELS,
  selectOriginalPaths,
} from '../site/tools/photo-review/core/originals.js';
import {
  THUMBNAIL_JPEG_QUALITY,
  THUMBNAIL_MAX_EDGE,
  computeThumbnailDimensions,
  estimateWasmRemainingSeconds,
  selectObjectUrlsToEvict,
  summarizeThumbnailProgress,
} from '../site/tools/photo-review/core/thumbnails.js';
import {
  ACTIONS,
  VIEWS,
  resolveKeyAction,
} from '../site/tools/photo-review/core/keymap.js';
import {
  DEFAULT_RATING_HISTORY_LIMIT,
  createRatingHistory,
  pushRatingChange,
  redoRatingChange,
  undoRatingChange,
} from '../site/tools/photo-review/core/rating-history.js';
import {
  AUTO_ADVANCE_DELAY_MS,
  cancelAutoAdvance,
  consumeAutoAdvance,
  createAutoAdvanceState,
  scheduleAutoAdvance,
} from '../site/tools/photo-review/core/auto-advance.js';
import {
  MAX_CONCURRENT_HEIC,
  MAX_POOL_SIZE,
  MIN_POOL_SIZE,
  NEARBY_SCREENS,
  HEIC_TASK_ROUTES,
  PRIORITIES,
  TASK_KINDS,
  calculatePoolSize,
  classifyTaskPriority,
  completeTask,
  createPathIndex,
  createQueueState,
  createTaskKey,
  dequeueNextTask,
  enqueueTask,
  enqueueTasks,
  enqueueTasksWithResult,
  getPendingCount,
  listPendingTasks,
  reprioritizeQueue,
  reroutePendingHeicTasks,
  resolveHeicTaskRoute,
  restoreTask,
  routeHeicTasks,
} from '../site/tools/photo-review/core/queue.js';
import {
  READ_ONLY_REASONS,
  SAVE_STATUSES,
  resolveSaveStatus,
} from '../site/tools/photo-review/core/status.js';
import {
  SIDECAR_WRITE_DEBOUNCE_MS,
  SIDECAR_WRITE_MAX_WAIT_MS,
  applyPhotoUpdate,
  capturePendingVersions,
  computeSidecarWriteDelayMs,
  countRatedEntries,
  countStoredEntries,
  findFirstUnratedIndex,
  getLatestTimestamp,
  pickPendingRecord,
  prepareExportRecord,
  resolveAlbumIdentification,
  resolveInitialPhotoIndex,
  selectBestAlbumMatch,
  selectConfirmedPendingPaths,
} from '../site/tools/photo-review/core/session.js';

const cases = [];

function test(name, fn) {
  cases.push({ name, fn });
}

function makePhotoEntry(overrides = {}) {
  return {
    rating: 4,
    note: '',
    size: 2345678,
    lastModified: 1766400000000,
    updatedAt: '2026-12-23T02:59:58.120Z',
    ...overrides,
  };
}

function makeRecord(overrides = {}) {
  return {
    format: RECORD_FORMAT,
    version: SCHEMA_VERSION,
    albumId: 'album-0001-fixed',
    rootName: '2026-Iberia',
    savedAt: '2026-12-23T03:00:00.000Z',
    session: { lastPath: 'day1/IMG_0001.HEIC' },
    photos: {
      'day1/IMG_0001.HEIC': makePhotoEntry(),
    },
    orphans: {},
    ...overrides,
  };
}

// ============================================================================
// core/rating-history
// ============================================================================

test('rating history: supports multi-step undo and redo without mutating prior state', () => {
  const initial = createRatingHistory();
  const first = pushRatingChange(initial, {
    relPath: 'IMG_0001.jpg',
    previousRating: null,
    nextRating: 3,
  });
  const second = pushRatingChange(first, {
    relPath: 'IMG_0002.jpg',
    previousRating: 2,
    nextRating: 5,
  });
  const undone = undoRatingChange(second);
  const twiceUndone = undoRatingChange(undone.history);
  const redone = redoRatingChange(twiceUndone.history);

  assert.equal(initial.undo.length, 0);
  assert.equal(second.undo.length, 2);
  assert.deepEqual(undone.change, {
    relPath: 'IMG_0002.jpg',
    previousRating: 2,
    nextRating: 5,
  });
  assert.equal(undone.rating, 2);
  assert.equal(twiceUndone.rating, null);
  assert.equal(redone.rating, 3);
  assert.equal(redone.history.redo.length, 1);
});

test('rating history: new changes clear redo, equal ratings are ignored, and empty stacks do nothing', () => {
  const changed = pushRatingChange(createRatingHistory(), {
    relPath: 'IMG_0001.jpg',
    previousRating: null,
    nextRating: 4,
  });
  const undone = undoRatingChange(changed);
  const replaced = pushRatingChange(undone.history, {
    relPath: 'IMG_0002.jpg',
    previousRating: null,
    nextRating: 2,
  });
  const same = pushRatingChange(replaced, {
    relPath: 'IMG_0002.jpg',
    previousRating: 2,
    nextRating: 2,
  });

  assert.equal(replaced.redo.length, 0);
  assert.equal(same, replaced);
  assert.equal(undoRatingChange(createRatingHistory()).change, null);
  assert.equal(redoRatingChange(createRatingHistory()).change, null);
});

test('rating history: initializes per session and retains only the configured stack limit', () => {
  let history = createRatingHistory({ limit: 2 });
  for (const rating of [1, 2, 3]) {
    history = pushRatingChange(history, {
      relPath: `IMG_${rating}.jpg`,
      previousRating: null,
      nextRating: rating,
    });
  }

  assert.equal(DEFAULT_RATING_HISTORY_LIMIT > 0, true);
  assert.deepEqual(
    history.undo.map((change) => change.relPath),
    ['IMG_2.jpg', 'IMG_3.jpg'],
  );
  assert.deepEqual(createRatingHistory(), {
    limit: DEFAULT_RATING_HISTORY_LIMIT,
    undo: [],
    redo: [],
  });
});

test('rating history: replays undone steps in forward redo order until exhausted', () => {
  let history = createRatingHistory();
  history = pushRatingChange(history, {
    relPath: 'IMG_0001.jpg',
    previousRating: null,
    nextRating: 2,
  });
  history = pushRatingChange(history, {
    relPath: 'IMG_0002.jpg',
    previousRating: 1,
    nextRating: 4,
  });
  history = pushRatingChange(history, {
    relPath: 'IMG_0001.jpg',
    previousRating: 2,
    nextRating: null,
  });

  const undo1 = undoRatingChange(history);
  const undo2 = undoRatingChange(undo1.history);
  const undo3 = undoRatingChange(undo2.history);
  const undo4 = undoRatingChange(undo3.history);

  assert.deepEqual(
    [undo1, undo2, undo3].map((step) => [step.change.relPath, step.rating]),
    [
      ['IMG_0001.jpg', 2],
      ['IMG_0002.jpg', 1],
      ['IMG_0001.jpg', null],
    ],
  );
  assert.equal(undo4.change, null);

  const redo1 = redoRatingChange(undo3.history);
  const redo2 = redoRatingChange(redo1.history);
  const redo3 = redoRatingChange(redo2.history);
  const redo4 = redoRatingChange(redo3.history);

  assert.deepEqual(
    [redo1, redo2, redo3].map((step) => [step.change.relPath, step.rating]),
    [
      ['IMG_0001.jpg', 2],
      ['IMG_0002.jpg', 4],
      ['IMG_0001.jpg', null],
    ],
  );
  assert.equal(redo4.change, null);
  assert.equal(redo3.history.redo.length, 0);
  assert.equal(redo3.history.undo.length, 3);
});

test('rating history: drops oldest entry past default limit and ignores unchanged null ratings', () => {
  let history = createRatingHistory();
  const totalPushes = DEFAULT_RATING_HISTORY_LIMIT + 2;
  for (let index = 1; index <= totalPushes; index += 1) {
    history = pushRatingChange(history, {
      relPath: `IMG_${index}.jpg`,
      previousRating: null,
      nextRating: ((index - 1) % 5) + 1,
    });
  }

  assert.equal(history.undo.length, DEFAULT_RATING_HISTORY_LIMIT);
  assert.equal(history.undo[0].relPath, 'IMG_3.jpg');
  assert.equal(
    history.undo[history.undo.length - 1].relPath,
    `IMG_${totalPushes}.jpg`,
  );

  const unchangedNull = pushRatingChange(history, {
    relPath: 'IMG_1.jpg',
    previousRating: null,
    nextRating: null,
  });
  assert.equal(unchangedNull, history);

  const afterUndo = undoRatingChange(history).history;
  assert.equal(afterUndo.redo.length, 1);
  const afterNewChange = pushRatingChange(afterUndo, {
    relPath: 'IMG_NEW.jpg',
    previousRating: 1,
    nextRating: 5,
  });
  assert.equal(afterNewChange.redo.length, 0);
  assert.equal(redoRatingChange(afterNewChange).change, null);
});

// ============================================================================
// core/auto-advance
// ============================================================================

test('auto advance: creates a 150ms wait only for editable non-final star ratings', () => {
  const base = {
    autoAdvance: true,
    rating: 4,
    view: VIEWS.SINGLE,
    noteFocused: false,
    currentIndex: 1,
    photoCount: 3,
    relPath: 'IMG_0002.jpg',
  };
  const scheduled = scheduleAutoAdvance(createAutoAdvanceState(), base);

  assert.deepEqual(scheduled.request, {
    relPath: 'IMG_0002.jpg',
    nextIndex: 2,
    delayMs: AUTO_ADVANCE_DELAY_MS,
  });
  assert.equal(
    scheduleAutoAdvance(createAutoAdvanceState(), {
      ...base,
      noteFocused: true,
    }).request,
    null,
  );
  assert.equal(
    scheduleAutoAdvance(createAutoAdvanceState(), {
      ...base,
      autoAdvance: false,
    }).request,
    null,
  );
  assert.equal(
    scheduleAutoAdvance(createAutoAdvanceState(), { ...base, rating: null })
      .request,
    null,
  );
  assert.equal(
    scheduleAutoAdvance(createAutoAdvanceState(), { ...base, currentIndex: 2 })
      .request,
    null,
  );
  assert.equal(
    scheduleAutoAdvance(createAutoAdvanceState(), {
      ...base,
      view: VIEWS.FILES,
    }).request,
    null,
  );
});

test('auto advance: a navigation input cancels a wait so it can be consumed at most once', () => {
  const scheduled = scheduleAutoAdvance(createAutoAdvanceState(), {
    autoAdvance: true,
    rating: 5,
    view: VIEWS.GRID,
    noteFocused: false,
    currentIndex: 0,
    photoCount: 2,
    relPath: 'IMG_0001.jpg',
  });
  const cancelled = cancelAutoAdvance(scheduled.state);
  const afterCancel = consumeAutoAdvance(cancelled);
  const consumed = consumeAutoAdvance(scheduled.state);
  const consumedAgain = consumeAutoAdvance(consumed.state);

  assert.equal(afterCancel.request, null);
  assert.equal(consumed.request.relPath, 'IMG_0001.jpg');
  assert.equal(consumedAgain.request, null);
  assert.equal(consumed.state.pending, null);
  assert.equal(cancelled.pending, null);
});

test('auto advance: clears pending state and skips wait for every disallowed condition', () => {
  const base = {
    autoAdvance: true,
    rating: 3,
    view: VIEWS.SINGLE,
    noteFocused: false,
    currentIndex: 0,
    photoCount: 3,
    relPath: 'IMG_0001.jpg',
  };
  const active = scheduleAutoAdvance(createAutoAdvanceState(), base);
  assert.equal(active.state.pending?.nextIndex, 1);

  const disallowedCases = [
    { label: 'disabled', overrides: { autoAdvance: false } },
    { label: 'cleared rating null', overrides: { rating: null } },
    { label: 'cleared rating zero', overrides: { rating: 0 } },
    { label: 'files view', overrides: { view: VIEWS.FILES } },
    { label: 'note focused', overrides: { noteFocused: true } },
    { label: 'last photo', overrides: { currentIndex: 2 } },
    { label: 'single photo', overrides: { currentIndex: 0, photoCount: 1 } },
  ];

  for (const { label, overrides } of disallowedCases) {
    const next = scheduleAutoAdvance(active.state, { ...base, ...overrides });
    assert.equal(next.request, null, label);
    assert.equal(next.state.pending, null, label);
    assert.equal(consumeAutoAdvance(next.state).request, null, label);
  }
});

// ============================================================================
// core/schema
// ============================================================================

test('schema: exports format, version, filename, and rating bounds constants', () => {
  assert.equal(RECORD_FORMAT, 'photo-review');
  assert.equal(SCHEMA_VERSION, 1);
  assert.equal(SIDECAR_FILENAME, 'photo-review.json');
  assert.equal(MIN_RATING, 1);
  assert.equal(MAX_RATING, 5);
});

test('filter: normalizes persisted view state and rejects invalid values', () => {
  assert.deepEqual(
    normalizePhotoViewState({
      filter: { rating: 3, mode: FILTER_MODES.AT_LEAST },
      sort: { field: SORT_FIELDS.RATING },
    }),
    {
      filter: { rating: 3 },
      mode: FILTER_MODES.AT_LEAST,
      sort: { field: SORT_FIELDS.RATING, order: SORT_ORDERS.DESC },
    },
  );
  assert.deepEqual(normalizePhotoViewState({ filter: { rating: 8 } }), {
    filter: null,
    mode: FILTER_MODES.EXACT,
    sort: { field: SORT_FIELDS.PATH, order: SORT_ORDERS.ASC },
  });
  assert.deepEqual(normalizePhotoViewState({ mode: FILTER_MODES.AT_LEAST }), {
    filter: null,
    mode: FILTER_MODES.AT_LEAST,
    sort: { field: SORT_FIELDS.PATH, order: SORT_ORDERS.ASC },
  });
  assert.deepEqual(
    normalizePhotoViewState({
      filter: { rating: 0 },
      mode: FILTER_MODES.AT_LEAST,
    }),
    {
      filter: { rating: 0 },
      mode: FILTER_MODES.AT_LEAST,
      sort: { field: SORT_FIELDS.PATH, order: SORT_ORDERS.ASC },
    },
  );
});

test('schema: creates empty record without mutating input options', () => {
  const session = { lastPath: 'day1/IMG_0001.JPG' };
  const record = createEmptyRecord({
    albumId: 'album-empty',
    rootName: 'Trip',
    savedAt: '2026-12-23T03:00:00.000Z',
    session,
  });

  session.lastPath = 'mutated.jpg';
  assert.equal(record.format, RECORD_FORMAT);
  assert.equal(record.version, SCHEMA_VERSION);
  assert.deepEqual(record.photos, {});
  assert.deepEqual(record.orphans, {});
  assert.equal(record.session.lastPath, 'day1/IMG_0001.JPG');

  const withoutSession = createEmptyRecord({
    albumId: 'album-no-session',
    rootName: 'Trip',
    savedAt: '2026-12-23T03:00:00.000Z',
  });
  assert.equal('session' in withoutSession, false);
});

test('schema: serialization and deserialization round-trip preserves data', () => {
  const original = makeRecord({
    photos: {
      'day2/IMG_0002.JPG': makePhotoEntry({
        rating: null,
        note: 'cleared',
        size: 1000,
      }),
      'day1/IMG_0001.HEIC': makePhotoEntry({ rating: 5, note: 'sharp focus' }),
    },
    orphans: {
      'day0/OLD.JPG': makePhotoEntry({
        rating: 2,
        note: 'missing file',
        size: 500,
      }),
    },
  });

  const serialized = serializeRecord(original);
  const parsed = parseRecord(serialized);

  assert.equal(parsed.ok, true);
  assert.equal(parsed.readOnly, false);
  assert.equal(parsed.migrated, false);
  assert.equal(parsed.versionStatus, 'current');
  assert.deepEqual(parsed.record, original);
  assert.notEqual(parsed.record, original);
});

test('schema: rejects malformed JSON and invalid record shapes with reasons', () => {
  const badJson = parseRecord('{not valid json');
  assert.equal(badJson.ok, false);
  assert.equal(badJson.reason, 'invalid-json');
  assert.ok(badJson.errors.length > 0);

  const invalidCases = [
    null,
    [],
    makeRecord({ format: 'other-format' }),
    makeRecord({ version: -1 }),
    makeRecord({ version: 1.5 }),
    makeRecord({ albumId: '' }),
    makeRecord({ rootName: '' }),
    makeRecord({ savedAt: 'not-a-timestamp' }),
    makeRecord({ session: 'bad-session' }),
    makeRecord({ session: { lastPath: '' } }),
    makeRecord({ photos: null }),
    makeRecord({ orphans: [] }),
    makeRecord({
      photos: { 'day1/a.jpg': makePhotoEntry({ rating: 0 }) },
    }),
    makeRecord({
      photos: { 'day1/a.jpg': makePhotoEntry({ rating: 6 }) },
    }),
    makeRecord({
      photos: { 'day1/a.jpg': makePhotoEntry({ note: 123 }) },
    }),
    makeRecord({
      photos: { 'day1/a.jpg': makePhotoEntry({ size: -10 }) },
    }),
    makeRecord({
      photos: { 'day1/a.jpg': makePhotoEntry({ lastModified: -1 }) },
    }),
    makeRecord({
      photos: { 'day1/a.jpg': makePhotoEntry({ updatedAt: '2026-12-23' }) },
    }),
  ];

  for (const invalid of invalidCases) {
    const validation = validateRecord(invalid);
    assert.equal(validation.valid, false);
    assert.ok(validation.errors.length > 0);
  }
});

test('schema: classifies higher version as read-only and preserves unknown fields', () => {
  const futureRecord = {
    ...makeRecord({ version: SCHEMA_VERSION + 1 }),
    futureFeatureFlag: { enabled: true },
  };

  assert.deepEqual(classifyVersion(SCHEMA_VERSION + 1), {
    status: 'future',
    readOnly: true,
    needsMigration: false,
  });

  const parsed = parseRecord(JSON.stringify(futureRecord));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.readOnly, true);
  assert.equal(parsed.migrated, false);
  assert.equal(parsed.versionStatus, 'future');
  assert.deepEqual(parsed.record.futureFeatureFlag, { enabled: true });

  assert.throws(() => serializeRecord(futureRecord));
  assert.throws(() => migrate(futureRecord));
});

test('schema: rejects legacy version 0 with default migrations and migrates with injected migrations', () => {
  const legacy = {
    format: RECORD_FORMAT,
    version: 0,
    albumId: 'album-legacy',
    rootName: '2025-Trip',
    savedAt: '2025-10-01T10:00:00.000Z',
    photos: {
      'day1/IMG_0001.JPG': {
        size: 12345,
        lastModified: 1759300000000,
      },
      'day1/IMG_0002.JPG': {
        rating: 5,
        note: 'favorite',
        size: 67890,
        lastModified: 1759300001000,
        updatedAt: '2025-10-01T09:55:00.000Z',
      },
    },
  };

  const legacySnapshot = JSON.stringify(legacy);

  // Default migration table is empty, so version 0 is rejected.
  assert.throws(() => migrate(legacy), /No migration defined/);
  const defaultParsed = parseRecord(legacySnapshot);
  assert.equal(defaultParsed.ok, false);
  assert.equal(defaultParsed.reason, 'migration-failed');
  assert.ok(defaultParsed.errors.length > 0);

  // Injected migrations apply sequentially up to SCHEMA_VERSION without mutating input.
  const appliedVersions = [];
  const fakeMigrations = {
    0(input) {
      appliedVersions.push(input.version);
      input.rootName = 'mutated-inside-step';
      return {
        format: RECORD_FORMAT,
        version: 1,
        albumId: input.albumId,
        rootName: '2025-Trip',
        savedAt: input.savedAt,
        photos: {
          'day1/IMG_0001.JPG': makePhotoEntry({
            rating: null,
            note: '',
            size: input.photos['day1/IMG_0001.JPG'].size,
            lastModified: input.photos['day1/IMG_0001.JPG'].lastModified,
            updatedAt: input.savedAt,
          }),
          'day1/IMG_0002.JPG': makePhotoEntry({
            rating: 5,
            note: 'favorite',
            size: 67890,
            lastModified: 1759300001000,
            updatedAt: '2025-10-01T09:55:00.000Z',
          }),
        },
        orphans: {},
      };
    },
    1(input) {
      appliedVersions.push(input.version);
      return input;
    },
  };

  const migrated = migrate(legacy, fakeMigrations);
  assert.deepEqual(appliedVersions, [0]);
  assert.equal(JSON.stringify(legacy), legacySnapshot);
  assert.equal(migrated.version, SCHEMA_VERSION);
  assert.deepEqual(migrated.orphans, {});
  assert.equal(migrated.photos['day1/IMG_0001.JPG'].rating, null);
  assert.equal(migrated.photos['day1/IMG_0001.JPG'].note, '');
  assert.equal(migrated.photos['day1/IMG_0001.JPG'].updatedAt, legacy.savedAt);
  assert.equal(migrated.photos['day1/IMG_0002.JPG'].rating, 5);
  assert.equal(migrated.photos['day1/IMG_0002.JPG'].note, 'favorite');

  const parsed = parseRecord(legacySnapshot, { migrations: fakeMigrations });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.migrated, true);
  assert.equal(parsed.readOnly, false);
  assert.equal(parsed.versionStatus, 'legacy');
  assert.deepEqual(parsed.record, migrated);

  // Missing or non-advancing migration steps fail.
  assert.throws(() => migrate(legacy, {}), /No migration defined/);
  assert.throws(
    () => migrate(legacy, { 0: (input) => ({ ...input, version: 0 }) }),
    /did not advance/,
  );

  // Migrated output is validated against the current schema.
  const invalidMigrations = {
    0(input) {
      return {
        format: RECORD_FORMAT,
        version: 1,
        albumId: input.albumId,
        rootName: input.rootName,
        savedAt: input.savedAt,
        photos: {
          'day1/IMG_0001.JPG': makePhotoEntry({ rating: 99 }),
        },
        orphans: {},
      };
    },
  };
  assert.throws(
    () => migrate(legacy, invalidMigrations),
    /Migrated record is invalid/,
  );
  const invalidParsed = parseRecord(legacySnapshot, {
    migrations: invalidMigrations,
  });
  assert.equal(invalidParsed.ok, false);
  assert.equal(invalidParsed.reason, 'migration-failed');
});

test('schema: passes validation when session or session.lastPath is omitted', () => {
  const noSession = makeRecord();
  delete noSession.session;
  assert.equal(validateRecord(noSession).valid, true);

  const emptySession = makeRecord({ session: {} });
  assert.equal(validateRecord(emptySession).valid, true);

  const roundTrip = parseRecord(serializeRecord(noSession));
  assert.equal(roundTrip.ok, true);
  assert.equal(roundTrip.record.session, undefined);
});

test('schema: verifies written content equals re-read content', () => {
  const record = makeRecord();
  const written = serializeRecord(record);
  const compactSame = JSON.stringify(record);
  const modified = serializeRecord(
    makeRecord({
      photos: {
        'day1/IMG_0001.HEIC': makePhotoEntry({ rating: 3 }),
      },
    }),
  );
  const modifiedNote = serializeRecord(
    makeRecord({
      photos: {
        'day1/IMG_0001.HEIC': makePhotoEntry({ note: 'changed note' }),
      },
    }),
  );
  const modifiedOrphans = serializeRecord(
    makeRecord({
      orphans: {
        'day0/ORPHAN.JPG': makePhotoEntry({ rating: 2, note: 'missing' }),
      },
    }),
  );
  const modifiedOrphanNote = serializeRecord(
    makeRecord({
      orphans: {
        'day0/ORPHAN.JPG': makePhotoEntry({
          rating: 2,
          note: 'changed orphan note',
        }),
      },
    }),
  );

  const modifiedSessionPath = serializeRecord(
    makeRecord({
      session: { lastPath: 'day2/IMG_0002.HEIC' },
    }),
  );
  const withoutSessionRecord = makeRecord();
  delete withoutSessionRecord.session;
  const withoutSession = serializeRecord(withoutSessionRecord);

  const reorderedJson = JSON.stringify({
    orphans: {
      'day0/B.JPG': makePhotoEntry({ rating: 1 }),
      'day0/A.JPG': makePhotoEntry({ rating: 2 }),
    },
    photos: {
      'day1/B.JPG': makePhotoEntry({ rating: 5, note: 'second' }),
      'day1/A.JPG': makePhotoEntry({ rating: 4, note: 'first' }),
    },
    session: { lastPath: 'day1/A.JPG' },
    savedAt: '2026-12-23T03:00:00.000Z',
    rootName: '2026-Iberia',
    albumId: 'album-0001-fixed',
    version: SCHEMA_VERSION,
    format: RECORD_FORMAT,
  });
  const canonicalMulti = serializeRecord(
    makeRecord({
      session: { lastPath: 'day1/A.JPG' },
      photos: {
        'day1/A.JPG': makePhotoEntry({ rating: 4, note: 'first' }),
        'day1/B.JPG': makePhotoEntry({ rating: 5, note: 'second' }),
      },
      orphans: {
        'day0/A.JPG': makePhotoEntry({ rating: 2 }),
        'day0/B.JPG': makePhotoEntry({ rating: 1 }),
      },
    }),
  );

  assert.equal(isRecordContentEqual(written, written), true);
  assert.equal(isRecordContentEqual(written, compactSame), true);
  assert.equal(isRecordContentEqual(record, written), true);
  assert.equal(isRecordContentEqual(canonicalMulti, reorderedJson), true);
  assert.equal(isRecordContentEqual(written, modified), false);
  assert.equal(isRecordContentEqual(written, modifiedNote), false);
  assert.equal(isRecordContentEqual(written, modifiedSessionPath), false);
  assert.equal(isRecordContentEqual(written, withoutSession), false);
  assert.equal(isRecordContentEqual(written, modifiedOrphans), false);
  assert.equal(
    isRecordContentEqual(modifiedOrphans, modifiedOrphanNote),
    false,
  );
  assert.equal(isRecordContentEqual(written, '{truncated'), false);
});

// ============================================================================
// core/merge
// ============================================================================

test('merge: is commutative for distinct timestamps and idempotent', () => {
  const recordA = makeRecord({
    savedAt: '2026-12-23T03:00:00.000Z',
    photos: {
      'day1/A.JPG': makePhotoEntry({
        rating: 3,
        updatedAt: '2026-12-23T02:00:00.000Z',
      }),
      'day1/B.JPG': makePhotoEntry({
        rating: 5,
        updatedAt: '2026-12-23T02:10:00.000Z',
      }),
      'day1/ONLY_A.JPG': makePhotoEntry({
        rating: 2,
        updatedAt: '2026-12-23T02:05:00.000Z',
      }),
    },
  });
  const recordB = makeRecord({
    savedAt: '2026-12-23T03:05:00.000Z',
    photos: {
      'day1/A.JPG': makePhotoEntry({
        rating: 4,
        updatedAt: '2026-12-23T02:20:00.000Z',
      }),
      'day1/B.JPG': makePhotoEntry({
        rating: 1,
        updatedAt: '2026-12-23T02:01:00.000Z',
      }),
      'day1/ONLY_B.JPG': makePhotoEntry({
        rating: 5,
        updatedAt: '2026-12-23T02:15:00.000Z',
      }),
    },
  });

  const mergedAB = mergeRecords(recordA, recordB);
  const mergedBA = mergeRecords(recordB, recordA);
  assert.deepEqual(mergedAB.record, mergedBA.record);

  const mergedTwice = mergeRecords(mergedAB.record, recordB);
  assert.deepEqual(mergedTwice.record, mergedAB.record);

  const mergedSelf = mergeRecords(recordA, recordA);
  assert.deepEqual(mergedSelf.record, recordA);
});

test('merge: keeps local entry when updatedAt timestamps tie', () => {
  const tieTime = '2026-12-23T02:30:00.000Z';
  const local = makeRecord({
    photos: {
      'day1/TIE.JPG': makePhotoEntry({
        rating: 4,
        note: 'local',
        updatedAt: tieTime,
      }),
    },
  });
  const remote = makeRecord({
    photos: {
      'day1/TIE.JPG': makePhotoEntry({
        rating: 2,
        note: 'remote',
        updatedAt: tieTime,
      }),
    },
  });

  const result = mergeRecords(local, remote);
  assert.equal(result.record.photos['day1/TIE.JPG'].rating, 4);
  assert.equal(result.record.photos['day1/TIE.JPG'].note, 'local');
  assert.equal(result.counts.localWon, 1);
  assert.equal(result.counts.remoteWon, 0);
});

test('merge: preserves rating: null without resurrecting older non-null ratings', () => {
  const olderRated = makeRecord({
    photos: {
      'day1/IMG_0001.JPG': makePhotoEntry({
        rating: 4,
        updatedAt: '2026-12-23T02:00:00.000Z',
      }),
    },
  });
  const newerCleared = makeRecord({
    photos: {
      'day1/IMG_0001.JPG': makePhotoEntry({
        rating: null,
        note: '',
        updatedAt: '2026-12-23T02:05:00.000Z',
      }),
    },
  });

  const mergedForward = mergeRecords(olderRated, newerCleared);
  assert.equal(mergedForward.record.photos['day1/IMG_0001.JPG'].rating, null);

  const mergedAgain = mergeRecords(mergedForward.record, olderRated);
  assert.equal(mergedAgain.record.photos['day1/IMG_0001.JPG'].rating, null);
});

test('merge: reports accurate per-source counts', () => {
  const sameEntry = makePhotoEntry({
    rating: 3,
    updatedAt: '2026-12-23T01:00:00.000Z',
  });
  const local = makeRecord({
    photos: {
      'same.jpg': sameEntry,
      'local-only.jpg': makePhotoEntry({
        rating: 5,
        updatedAt: '2026-12-23T01:01:00.000Z',
      }),
      'local-wins.jpg': makePhotoEntry({
        rating: 4,
        updatedAt: '2026-12-23T01:10:00.000Z',
      }),
      'remote-wins.jpg': makePhotoEntry({
        rating: 2,
        updatedAt: '2026-12-23T01:02:00.000Z',
      }),
    },
  });
  const remote = makeRecord({
    photos: {
      'same.jpg': sameEntry,
      'remote-only.jpg': makePhotoEntry({
        rating: 1,
        updatedAt: '2026-12-23T01:03:00.000Z',
      }),
      'local-wins.jpg': makePhotoEntry({
        rating: 1,
        updatedAt: '2026-12-23T01:04:00.000Z',
      }),
      'remote-wins.jpg': makePhotoEntry({
        rating: 5,
        updatedAt: '2026-12-23T01:20:00.000Z',
      }),
    },
  });

  const { counts } = mergeRecords(local, remote);
  assert.deepEqual(counts, {
    total: 5,
    fromLocal: 2,
    fromRemote: 2,
    same: 1,
    localOnly: 1,
    remoteOnly: 1,
    localWon: 1,
    remoteWon: 1,
  });
});

test('merge: keeps duplicate paths in the local orphan classification', () => {
  const local = makeRecord({
    photos: {
      'z.jpg': makePhotoEntry({ size: 7, lastModified: 7 }),
    },
    orphans: {
      'a.jpg': makePhotoEntry({
        rating: 3,
        note: 'local orphan',
        size: 100,
        lastModified: 1000,
        updatedAt: '2026-12-23T02:00:00.000Z',
      }),
    },
  });
  const remote = makeRecord({
    photos: {
      'a.jpg': makePhotoEntry({
        rating: 1,
        note: 'remote photo',
        size: 100,
        lastModified: 1000,
        updatedAt: '2026-12-23T01:00:00.000Z',
      }),
      'z.jpg': makePhotoEntry({ size: 7, lastModified: 7 }),
    },
  });

  for (const merge of [mergeRecords, mergeRecordsForWrite]) {
    const result = merge(local, remote).record;
    assert.equal(result.photos['a.jpg'], undefined);
    assert.equal(result.orphans['a.jpg'].note, 'local orphan');
  }
});

test('merge: keeps duplicate paths in the local photo classification', () => {
  const local = makeRecord({
    photos: {
      'a.jpg': makePhotoEntry({
        rating: 3,
        note: 'local photo',
        size: 100,
        lastModified: 1000,
        updatedAt: '2026-12-23T01:00:00.000Z',
      }),
    },
  });
  const remote = makeRecord({
    photos: {},
    orphans: {
      'a.jpg': makePhotoEntry({
        rating: 5,
        note: 'remote orphan',
        size: 100,
        lastModified: 1000,
        updatedAt: '2026-12-23T02:00:00.000Z',
      }),
    },
  });

  for (const merge of [mergeRecords, mergeRecordsForWrite]) {
    const result = merge(local, remote).record;
    assert.equal(result.photos['a.jpg'].note, 'remote orphan');
    assert.equal(result.orphans['a.jpg'], undefined);
  }
});

test('merge: keeps many overlapping paths in the local orphan classification', () => {
  const paths = Array.from(
    { length: 2_000 },
    (_, index) => `overlap/${index}.jpg`,
  );
  const local = makeRecord({
    photos: {},
    orphans: Object.fromEntries(
      paths.map((path) => [
        path,
        makePhotoEntry({
          note: `local ${path}`,
          updatedAt: '2026-12-23T02:00:00.000Z',
        }),
      ]),
    ),
  });
  const remote = makeRecord({
    photos: Object.fromEntries(
      paths.map((path) => [
        path,
        makePhotoEntry({
          note: `remote ${path}`,
          updatedAt: '2026-12-23T01:00:00.000Z',
        }),
      ]),
    ),
  });

  for (const merge of [mergeRecords, mergeRecordsForWrite]) {
    const result = merge(local, remote).record;
    assert.deepEqual(Object.keys(result.photos), []);
    assert.equal(Object.keys(result.orphans).length, paths.length);
    assert.equal(result.orphans['overlap/0.jpg'].note, 'local overlap/0.jpg');
    assert.equal(
      result.orphans['overlap/1999.jpg'].note,
      'local overlap/1999.jpg',
    );
  }
});

test('merge: counts records changed since last export timestamp', () => {
  assert.equal(UNEXPORTED_WARNING_THRESHOLD, 100);

  const record = makeRecord({
    photos: {
      'a.jpg': makePhotoEntry({ updatedAt: '2026-12-23T01:00:00.000Z' }),
      'b.jpg': makePhotoEntry({ updatedAt: '2026-12-23T02:00:00.000Z' }),
      'c.jpg': makePhotoEntry({ updatedAt: '2026-12-23T02:00:00.001Z' }),
      'd.jpg': makePhotoEntry({ updatedAt: '2026-12-23T03:00:00.000Z' }),
    },
  });

  assert.equal(countChangesSince(record, null), 4);
  assert.equal(countChangesSince(record, '2026-12-23T02:00:00.000Z'), 2);
  assert.equal(countChangesSince(record, '2026-12-23T03:00:00.000Z'), 0);
});

test('merge(reconcile): reconnects unique 1:1 fingerprint matches, skips ambiguous matches, and preserves orphans', () => {
  const record = makeRecord({
    photos: {
      'kept.jpg': makePhotoEntry({ size: 100, lastModified: 1000, rating: 5 }),
      'moved-unique.jpg': makePhotoEntry({
        size: 200,
        lastModified: 2000,
        rating: 4,
      }),
      'dup-old-1.jpg': makePhotoEntry({
        size: 300,
        lastModified: 3000,
        rating: 3,
      }),
      'dup-old-2.jpg': makePhotoEntry({
        size: 300,
        lastModified: 3000,
        rating: 2,
      }),
      'one-to-many.jpg': makePhotoEntry({
        size: 400,
        lastModified: 4000,
        rating: 4,
      }),
      'gone.jpg': makePhotoEntry({ size: 500, lastModified: 5000, rating: 1 }),
    },
    orphans: {
      'previous-orphan.jpg': makePhotoEntry({
        size: 900,
        lastModified: 9000,
        rating: 5,
      }),
    },
  });

  const scannedFiles = [
    { relPath: 'kept.jpg', size: 100, lastModified: 1000 },
    { relPath: 'day2/renamed-unique.jpg', size: 200, lastModified: 2000 },
    { relPath: 'day2/dup-new-1.jpg', size: 300, lastModified: 3000 },
    { relPath: 'day2/dup-new-2.jpg', size: 300, lastModified: 3000 },
    { relPath: 'day2/copy-a.jpg', size: 400, lastModified: 4000 },
    { relPath: 'day2/copy-b.jpg', size: 400, lastModified: 4000 },
    { relPath: 'day2/brand-new.jpg', size: 600, lastModified: 6000 },
  ];

  const snapshot = JSON.stringify(record);
  const result = reconcileRecords(record, scannedFiles);

  assert.equal(JSON.stringify(record), snapshot);
  assert.equal(result.reconnected.length, 1);
  assert.deepEqual(result.reconnected[0], {
    from: 'moved-unique.jpg',
    to: 'day2/renamed-unique.jpg',
    fingerprint: '200:2000',
  });

  assert.equal(result.record.photos['kept.jpg'].rating, 5);
  assert.equal(result.record.photos['day2/renamed-unique.jpg'].rating, 4);
  assert.equal(result.record.photos['moved-unique.jpg'], undefined);

  assert.equal(result.record.orphans['dup-old-1.jpg'].rating, 3);
  assert.equal(result.record.orphans['dup-old-2.jpg'].rating, 2);
  assert.equal(result.record.orphans['one-to-many.jpg'].rating, 4);
  assert.equal(result.record.orphans['gone.jpg'].rating, 1);
  assert.equal(result.record.orphans['previous-orphan.jpg'].rating, 5);
  assert.equal(Object.keys(result.record.orphans).length, 5);
  assert.equal('newPhotoCount' in result, false);
});

test('merge: keeps records for scanned photos omitted from a filtered visible list', () => {
  const record = makeRecord({
    photos: {
      'visible.jpg': makePhotoEntry({ rating: 5 }),
      'hidden.jpg': makePhotoEntry({ rating: 4, note: 'keep this note' }),
    },
  });
  const allScannedPhotos = [
    { relPath: 'visible.jpg', size: 100, lastModified: 1000 },
    { relPath: 'hidden.jpg', size: 200, lastModified: 2000 },
  ];

  const result = reconcileRecords(record, allScannedPhotos);

  assert.equal(result.record.photos['hidden.jpg'].rating, 4);
  assert.equal(result.record.photos['hidden.jpg'].note, 'keep this note');
  assert.equal(result.record.orphans['hidden.jpg'], undefined);
});

test('merge(reconcile): collapses duplicate paths before reconnecting fingerprints', () => {
  const record = makeRecord({
    photos: {
      'a.jpg': makePhotoEntry({
        rating: 1,
        note: 'older photo',
        size: 100,
        lastModified: 1000,
        updatedAt: '2026-12-23T01:00:00.000Z',
      }),
    },
    orphans: {
      'a.jpg': makePhotoEntry({
        rating: 4,
        note: 'newer orphan',
        size: 100,
        lastModified: 1000,
        updatedAt: '2026-12-23T02:00:00.000Z',
      }),
    },
  });

  const result = reconcileRecords(record, [
    { relPath: 'b.jpg', size: 100, lastModified: 1000 },
  ]);

  assert.deepEqual(
    result.reconnected.map(({ from, to }) => ({ from, to })),
    [{ from: 'a.jpg', to: 'b.jpg' }],
  );
  assert.equal(result.record.photos['b.jpg'].rating, 4);
  assert.equal(result.record.photos['b.jpg'].note, 'newer orphan');
  assert.equal(result.record.orphans['a.jpg'], undefined);
});

test('merge(write): carries a renamed record through a second rename', () => {
  const original = makeRecord({
    photos: {
      'a.jpg': makePhotoEntry({
        rating: 2,
        note: 'keep this note',
        size: 100,
        lastModified: 1000,
        updatedAt: '2026-12-23T01:00:00.000Z',
      }),
    },
  });
  const renamedToB = reconcileRecords(original, [
    { relPath: 'b.jpg', size: 100, lastModified: 1000 },
  ]).record;
  renamedToB.photos['b.jpg'] = makePhotoEntry({
    rating: 5,
    note: 'keep this note',
    size: 100,
    lastModified: 1000,
    updatedAt: '2026-12-23T02:00:00.000Z',
  });

  const saved = mergeRecordsForWrite(renamedToB, original).record;
  assert.deepEqual(Object.keys(saved.photos), ['b.jpg']);
  assert.deepEqual(Object.keys(saved.orphans), []);

  const renamedToC = reconcileRecords(saved, [
    { relPath: 'c.jpg', size: 100, lastModified: 1000 },
  ]).record;
  assert.equal(renamedToC.photos['c.jpg'].rating, 5);
  assert.equal(renamedToC.photos['c.jpg'].note, 'keep this note');
});

test('merge(write): reconnects an orphan after another photo is saved', () => {
  const disk = makeRecord({
    photos: {
      'a.jpg': makePhotoEntry({
        rating: 3,
        note: 'keep this note',
        size: 100,
        lastModified: 1000,
        updatedAt: '2026-12-23T01:00:00.000Z',
      }),
      'z.jpg': makePhotoEntry({
        rating: 2,
        size: 7,
        lastModified: 7,
        updatedAt: '2026-12-23T01:00:00.000Z',
      }),
    },
  });
  const session = reconcileRecords(disk, [
    { relPath: 'z.jpg', size: 7, lastModified: 7 },
  ]).record;
  session.photos['z.jpg'] = makePhotoEntry({
    rating: 5,
    size: 7,
    lastModified: 7,
    updatedAt: '2026-12-23T02:00:00.000Z',
  });

  const merged = mergeRecords(session, disk).record;
  const saved = mergeRecordsForWrite(session, disk).record;

  for (const record of [merged, saved]) {
    assert.equal(record.photos['a.jpg'], undefined);
    assert.equal(record.orphans['a.jpg'].note, 'keep this note');
  }

  const reopened = reconcileRecords(saved, [
    { relPath: 'z.jpg', size: 7, lastModified: 7 },
    { relPath: 'b.jpg', size: 100, lastModified: 1000 },
  ]).record;
  assert.equal(reopened.photos['b.jpg'].rating, 3);
  assert.equal(reopened.photos['b.jpg'].note, 'keep this note');
});

test('merge(write): preserves a distinct disk-only record', () => {
  const local = makeRecord({
    photos: {
      'b.jpg': makePhotoEntry({
        size: 100,
        lastModified: 1000,
        updatedAt: '2026-12-23T02:00:00.000Z',
      }),
    },
  });
  const disk = makeRecord({
    photos: {
      'a.jpg': makePhotoEntry({
        size: 100,
        lastModified: 1000,
        updatedAt: '2026-12-23T01:00:00.000Z',
      }),
      'other.jpg': makePhotoEntry({
        rating: 1,
        size: 200,
        lastModified: 2000,
      }),
    },
  });

  const saved = mergeRecordsForWrite(local, disk).record;
  assert.equal(saved.photos['a.jpg'], undefined);
  assert.equal(saved.photos['other.jpg'].rating, 1);
  assert.equal(saved.photos['b.jpg'].rating, 4);
});

test('merge(write): applies a newer old-path disk update to the renamed path', () => {
  const local = makeRecord({
    photos: {
      'b.jpg': makePhotoEntry({
        rating: 2,
        note: 'local',
        size: 100,
        lastModified: 1000,
        updatedAt: '2026-12-23T02:00:00.000Z',
      }),
    },
  });
  const disk = makeRecord({
    photos: {
      'a.jpg': makePhotoEntry({
        rating: 5,
        note: 'remote',
        size: 100,
        lastModified: 1000,
        updatedAt: '2026-12-23T03:00:00.000Z',
      }),
    },
  });

  const saved = mergeRecordsForWrite(local, disk).record;
  assert.equal(saved.photos['a.jpg'], undefined);
  assert.equal(saved.orphans['a.jpg'], undefined);
  assert.equal(saved.photos['b.jpg'].rating, 5);
  assert.equal(saved.photos['b.jpg'].note, 'remote');
});

test('merge(write): keeps every path when disk-only rename candidates are ambiguous', () => {
  const local = makeRecord({
    photos: {
      'b.jpg': makePhotoEntry({
        rating: 4,
        size: 100,
        lastModified: 1000,
        updatedAt: '2026-12-23T02:00:00.000Z',
      }),
    },
  });
  const disk = makeRecord({
    photos: {
      'a.jpg': makePhotoEntry({
        rating: 1,
        size: 100,
        lastModified: 1000,
        updatedAt: '2026-12-23T01:00:00.000Z',
      }),
      'copy.jpg': makePhotoEntry({
        rating: 2,
        size: 100,
        lastModified: 1000,
        updatedAt: '2026-12-23T03:00:00.000Z',
      }),
    },
  });

  const saved = mergeRecordsForWrite(local, disk).record;

  assert.equal(saved.photos['a.jpg'].rating, 1);
  assert.equal(saved.photos['b.jpg'].rating, 4);
  assert.equal(saved.photos['copy.jpg'].rating, 2);
});

test('merge(write): keeps every path when local-only rename candidates are ambiguous', () => {
  const local = makeRecord({
    photos: {
      'b.jpg': makePhotoEntry({
        rating: 4,
        size: 100,
        lastModified: 1000,
        updatedAt: '2026-12-23T02:00:00.000Z',
      }),
      'copy.jpg': makePhotoEntry({
        rating: 2,
        size: 100,
        lastModified: 1000,
        updatedAt: '2026-12-23T03:00:00.000Z',
      }),
    },
  });
  const disk = makeRecord({
    photos: {
      'a.jpg': makePhotoEntry({
        rating: 1,
        size: 100,
        lastModified: 1000,
        updatedAt: '2026-12-23T01:00:00.000Z',
      }),
    },
  });

  const saved = mergeRecordsForWrite(local, disk).record;

  assert.equal(saved.photos['a.jpg'].rating, 1);
  assert.equal(saved.photos['b.jpg'].rating, 4);
  assert.equal(saved.photos['copy.jpg'].rating, 2);
});

test('merge(write): does not revive an old disk orphan after a rename', () => {
  const local = makeRecord({
    photos: {
      'b.jpg': makePhotoEntry({
        rating: 4,
        size: 100,
        lastModified: 1000,
        updatedAt: '2026-12-23T02:00:00.000Z',
      }),
    },
  });
  const disk = makeRecord({
    photos: {},
    orphans: {
      'a.jpg': makePhotoEntry({
        rating: 1,
        size: 100,
        lastModified: 1000,
        updatedAt: '2026-12-23T01:00:00.000Z',
      }),
    },
  });

  const saved = mergeRecordsForWrite(local, disk).record;

  assert.equal(saved.photos['a.jpg'], undefined);
  assert.equal(saved.photos['b.jpg'].rating, 4);
  assert.equal(saved.orphans['a.jpg'], undefined);
});

test('merge(write): does not treat different fingerprints as a rename', () => {
  const local = makeRecord({
    photos: {
      'b.jpg': makePhotoEntry({
        rating: 4,
        size: 100,
        lastModified: 2000,
        updatedAt: '2026-12-23T02:00:00.000Z',
      }),
    },
  });
  const disk = makeRecord({
    photos: {
      'a.jpg': makePhotoEntry({
        rating: 1,
        size: 100,
        lastModified: 1000,
        updatedAt: '2026-12-23T01:00:00.000Z',
      }),
    },
  });

  const saved = mergeRecordsForWrite(local, disk).record;

  assert.equal(saved.photos['a.jpg'].rating, 1);
  assert.equal(saved.photos['b.jpg'].rating, 4);
});

// ============================================================================
// core/keys
// ============================================================================

test('keys: normalizes NFC/NFD Korean filenames and path separators identically', () => {
  const nfc = '여행/광장_사진.JPG'.normalize('NFC');
  const nfd = '여행/광장_사진.JPG'.normalize('NFD');
  assert.notEqual(nfc, nfd);
  assert.equal(normalizeRelativePath(nfd), nfc);
  assert.equal(normalizeRelativePath(nfc), nfc);

  assert.equal(
    normalizeRelativePath('day1\\sub\\IMG_0001.JPG'),
    'day1/sub/IMG_0001.JPG',
  );
  assert.equal(
    normalizeRelativePath('./day1//sub///IMG_0001.JPG'),
    'day1/sub/IMG_0001.JPG',
  );
  assert.equal(
    normalizeRelativePath('/./day1/IMG_0001.JPG/'),
    'day1/IMG_0001.JPG',
  );
});

test('keys: creates deterministic fingerprints from size and lastModified', () => {
  assert.equal(
    createFingerprint({ size: 2345678, lastModified: 1766400000000 }),
    '2345678:1766400000000',
  );
  assert.notEqual(
    createFingerprint({ size: 12, lastModified: 345 }),
    createFingerprint({ size: 123, lastModified: 45 }),
  );
});

test('keys: evaluates album match ratio boundaries (80% auto, >=1 candidate, 0 new)', () => {
  assert.equal(ALBUM_MATCH_AUTO_THRESHOLD, 0.8);

  const stored = Array.from({ length: 10 }, (_, index) => ({
    relPath: `day1/IMG_${index}.JPG`,
    size: 1000 + index,
  }));

  // Exactly 80% -> auto
  const eightMatch = [
    ...stored.slice(0, 8),
    { relPath: 'day1/IMG_8.JPG', size: 9999 },
    { relPath: 'day1/IMG_9.JPG', size: 9999 },
  ];
  const autoResult = evaluateAlbumMatch(eightMatch, stored);
  assert.equal(autoResult.matchedCount, 8);
  assert.equal(autoResult.ratio, 0.8);
  assert.equal(autoResult.decision, 'auto');

  // 70% (< 80%, >= 1) -> candidate
  const sevenMatch = [
    ...stored.slice(0, 7),
    { relPath: 'day1/NEW_1.JPG', size: 1 },
    { relPath: 'day1/NEW_2.JPG', size: 2 },
    { relPath: 'day1/NEW_3.JPG', size: 3 },
  ];
  const candidateResult = evaluateAlbumMatch(sevenMatch, stored);
  assert.equal(candidateResult.matchedCount, 7);
  assert.equal(candidateResult.ratio, 0.7);
  assert.equal(candidateResult.decision, 'candidate');

  // Single match (1/10) -> candidate
  const oneMatch = [stored[0]];
  const oneResult = evaluateAlbumMatch(oneMatch, stored);
  assert.equal(oneResult.matchedCount, 1);
  assert.equal(oneResult.ratio, 0.1);
  assert.equal(oneResult.decision, 'candidate');

  // Zero matches -> new
  const noneMatch = [{ relPath: 'other/IMG_1.JPG', size: 1000 }];
  const newResult = evaluateAlbumMatch(noneMatch, stored);
  assert.equal(newResult.matchedCount, 0);
  assert.equal(newResult.ratio, 0);
  assert.equal(newResult.decision, 'new');
});

test('keys: provisional album key ignores order and NFC/NFD, and changes when any file changes', async () => {
  const nfcFiles = [
    { relPath: '일차1/사진_1.HEIC'.normalize('NFC'), size: 2048 },
    { relPath: '일차1/사진_2.JPG'.normalize('NFC'), size: 4096 },
  ];
  const nfdReversedFiles = [
    { relPath: '일차1\\사진_2.JPG'.normalize('NFD'), size: 4096 },
    { relPath: './일차1/사진_1.HEIC'.normalize('NFD'), size: 2048 },
  ];

  const keyA = await computeProvisionalAlbumKey(
    '여행'.normalize('NFC'),
    nfcFiles,
  );
  const keyB = await computeProvisionalAlbumKey(
    '여행'.normalize('NFD'),
    nfdReversedFiles,
  );
  assert.equal(keyA, keyB);
  assert.match(keyA, /^[0-9a-f]{64}$/);

  const keySizeChanged = await computeProvisionalAlbumKey('여행', [
    { relPath: '일차1/사진_1.HEIC', size: 2049 },
    { relPath: '일차1/사진_2.JPG', size: 4096 },
  ]);
  assert.notEqual(keyA, keySizeChanged);

  const keyPathChanged = await computeProvisionalAlbumKey('여행', [
    { relPath: '일차1/사진_1.HEIC', size: 2048 },
    { relPath: '일차1/사진_3.JPG', size: 4096 },
  ]);
  assert.notEqual(keyA, keyPathChanged);

  const keyRootChanged = await computeProvisionalAlbumKey('다른폴더', nfcFiles);
  assert.notEqual(keyA, keyRootChanged);
});

test('keys: detects supported photo extensions case-insensitively and rejects non-photos', () => {
  assert.deepEqual(
    [...SUPPORTED_PHOTO_EXTENSIONS],
    ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'heic', 'heif'],
  );

  for (const ext of SUPPORTED_PHOTO_EXTENSIONS) {
    assert.equal(isSupportedPhotoPath(`folder/photo.${ext}`), true);
    assert.equal(
      isSupportedPhotoPath(`folder/photo.${ext.toUpperCase()}`),
      true,
    );
  }

  assert.equal(getFileExtension('day1/photo.JpEg'), 'jpeg');
  assert.equal(isSupportedPhotoPath('day1/clip.MOV'), false);
  assert.equal(isSupportedPhotoPath('day1/IMG_0001.CR3'), false);
  assert.equal(isSupportedPhotoPath('day1/IMG_0001.xmp'), false);
  assert.equal(isSupportedPhotoPath('photo-review.json'), false);
  assert.equal(isSupportedPhotoPath('README'), false);
  assert.equal(isSupportedPhotoPath('.jpg'), false);
});

// ============================================================================
// core/filter
// ============================================================================

test('filter: evaluates exact, at-least, and unrated-only rating boundaries', () => {
  assert.equal(normalizeRating(0), null);
  assert.equal(normalizeRating(null), null);
  assert.equal(normalizeRating(undefined), null);
  assert.equal(normalizeRating(3), 3);

  assert.equal(
    matchesRatingFilter(3, { rating: 3, mode: FILTER_MODES.EXACT }),
    true,
  );
  assert.equal(
    matchesRatingFilter(4, { rating: 3, mode: FILTER_MODES.EXACT }),
    false,
  );
  assert.equal(
    matchesRatingFilter(null, { rating: 3, mode: FILTER_MODES.EXACT }),
    false,
  );

  assert.equal(
    matchesRatingFilter(2, { rating: 3, mode: FILTER_MODES.AT_LEAST }),
    false,
  );
  assert.equal(
    matchesRatingFilter(3, { rating: 3, mode: FILTER_MODES.AT_LEAST }),
    true,
  );
  assert.equal(
    matchesRatingFilter(5, { rating: 3, mode: FILTER_MODES.AT_LEAST }),
    true,
  );
  assert.equal(
    matchesRatingFilter(null, { rating: 1, mode: FILTER_MODES.AT_LEAST }),
    false,
  );

  // Unrated-only ignores exact/at-least mode and treats 0, null, undefined identically.
  assert.equal(
    matchesRatingFilter(null, { rating: 0, mode: FILTER_MODES.EXACT }),
    true,
  );
  assert.equal(
    matchesRatingFilter(0, { rating: 0, mode: FILTER_MODES.AT_LEAST }),
    true,
  );
  assert.equal(
    matchesRatingFilter(undefined, { rating: 0, mode: FILTER_MODES.AT_LEAST }),
    true,
  );
  assert.equal(
    matchesRatingFilter(1, { rating: 0, mode: FILTER_MODES.AT_LEAST }),
    false,
  );
});

test('filter: finds unrated photos in both directions and handles boundaries', () => {
  const photos = [
    { relPath: 'a.jpg' },
    { relPath: 'b.jpg' },
    { relPath: 'c.jpg' },
  ];
  const ratings = new Map([
    ['a.jpg', 3],
    ['b.jpg', null],
    ['c.jpg', 5],
  ]);

  assert.equal(findUnratedPhotoIndex(photos, ratings, -1, 1), 1);
  assert.equal(findUnratedPhotoIndex(photos, ratings, 3, -1), 1);
  assert.equal(findUnratedPhotoIndex(photos, ratings, 2, 1), -1);
  assert.equal(findUnratedPhotoIndex(photos, ratings, -1, -1), -1);
});

test('filter: rebuilds the rating cache and counts from imported record entries', () => {
  const photos = [
    { relPath: 'day1/IMG_1.JPG' },
    { relPath: 'day1/IMG_2.JPG' },
    { relPath: 'day2/IMG_3.JPG' },
  ];
  const rebuilt = rebuildRatingState(photos, {
    'day1/IMG_1.JPG': { rating: 4 },
    'day1/IMG_2.JPG': { rating: null },
    'missing.JPG': { rating: 5 },
  });

  assert.deepEqual(
    [...rebuilt.ratingsByPath],
    [
      ['day1/IMG_1.JPG', 4],
      ['day1/IMG_2.JPG', null],
      ['day2/IMG_3.JPG', null],
    ],
  );
  assert.deepEqual(rebuilt.counts, {
    total: 3,
    unrated: 2,
    rated: 1,
    byRating: { 0: 2, 1: 0, 2: 0, 3: 0, 4: 1, 5: 0 },
  });
});

test('filter: finds the first photo in adjacent folders and handles boundaries', () => {
  const photos = [
    { relPath: 'day1/a.jpg' },
    { relPath: 'day1/b.jpg' },
    { relPath: 'day2/a.jpg' },
    { relPath: 'day2/b.jpg' },
    { relPath: 'day3/a.jpg' },
  ];

  assert.equal(findAdjacentFolderIndex(photos, 1, 1), 2);
  assert.equal(findAdjacentFolderIndex(photos, 4, -1), 2);
  assert.equal(findAdjacentFolderIndex(photos, 0, -1), -1);
  assert.equal(findAdjacentFolderIndex(photos, 4, 1), -1);
});

test('filter: excludes non-photo files and keeps rating counts across all photos regardless of filter', () => {
  const entries = [
    { relPath: 'day1/IMG_1.JPG', lastModified: 1000, size: 100 },
    { relPath: 'day1/IMG_2.HEIC', lastModified: 2000, size: 200 },
    { relPath: 'day1/IMG_3.png', lastModified: 3000, size: 300 },
    { relPath: 'day1/IMG_4.webp', lastModified: 4000, size: 400 },
    { relPath: 'day1/CLIP.MOV', lastModified: 5000, size: 500 },
    { relPath: 'day1/IMG_1.xmp', lastModified: 6000, size: 600 },
    { relPath: 'photo-review.json', lastModified: 7000, size: 700 },
  ];

  const ratings = {
    'day1/IMG_1.JPG': { rating: 5 },
    'day1/IMG_2.HEIC': { rating: 3 },
    'day1/IMG_3.png': { rating: null },
    'day1/CLIP.MOV': { rating: 5 },
  };

  assert.equal(filterPhotoEntries(entries).length, 4);

  const fullCounts = countByRating(entries, ratings);
  const sum = Object.values(fullCounts.byRating).reduce(
    (acc, value) => acc + value,
    0,
  );
  assert.equal(fullCounts.total, 4);
  assert.equal(sum, fullCounts.total);
  assert.equal(fullCounts.unrated, 2);
  assert.equal(fullCounts.byRating[5], 1);
  assert.equal(fullCounts.byRating[3], 1);

  const filtered = filterAndSortPhotos(entries, ratings, {
    filter: { rating: 4, mode: FILTER_MODES.AT_LEAST },
  });
  assert.equal(filtered.items.length, 1);
  assert.equal(filtered.items[0].relPath, 'day1/IMG_1.JPG');
  assert.deepEqual(filtered.counts, fullCounts);
});

test('filter: sorts naturally by folder then filename, plus lastModified and rating', () => {
  assert.ok(compareNatural('IMG_2.JPG', 'IMG_10.JPG') < 0);
  assert.ok(comparePhotoPath('day1/IMG_2.JPG', 'day1/IMG_10.JPG') < 0);
  assert.ok(comparePhotoPath('day2/IMG_1.JPG', 'day10/IMG_1.JPG') < 0);
  assert.ok(comparePhotoPath('IMG_99.JPG', 'day1/IMG_1.JPG') < 0);

  const entries = [
    { relPath: 'day10/IMG_1.JPG', lastModified: 3000, size: 10 },
    { relPath: 'day2/IMG_10.JPG', lastModified: 1000, size: 10 },
    { relPath: 'day2/IMG_2.JPG', lastModified: 4000, size: 10 },
    { relPath: 'IMG_1.JPG', lastModified: 2000, size: 10 },
  ];
  const ratings = {
    'day10/IMG_1.JPG': { rating: 2 },
    'day2/IMG_10.JPG': { rating: 5 },
    'day2/IMG_2.JPG': { rating: 4 },
    'IMG_1.JPG': { rating: null },
  };

  const byPath = sortPhotos(entries, ratings, {
    field: SORT_FIELDS.PATH,
    order: SORT_ORDERS.ASC,
  }).map((item) => item.relPath);
  assert.deepEqual(byPath, [
    'IMG_1.JPG',
    'day2/IMG_2.JPG',
    'day2/IMG_10.JPG',
    'day10/IMG_1.JPG',
  ]);

  const byModified = sortPhotos(entries, ratings, {
    field: SORT_FIELDS.LAST_MODIFIED,
    order: SORT_ORDERS.ASC,
  }).map((item) => item.relPath);
  assert.deepEqual(byModified, [
    'day2/IMG_10.JPG',
    'IMG_1.JPG',
    'day10/IMG_1.JPG',
    'day2/IMG_2.JPG',
  ]);

  const byRatingDesc = sortPhotos(entries, ratings, {
    field: SORT_FIELDS.RATING,
    order: SORT_ORDERS.DESC,
  }).map((item) => item.relPath);
  assert.deepEqual(byRatingDesc, [
    'day2/IMG_10.JPG',
    'day2/IMG_2.JPG',
    'day10/IMG_1.JPG',
    'IMG_1.JPG',
  ]);
});

test('filter: retains auto-advanced out-of-filter photo for back navigation and drops it on next move (D42)', () => {
  const entries = [
    { relPath: 'p1.jpg', lastModified: 1000, size: 100 },
    { relPath: 'p2.jpg', lastModified: 2000, size: 100 },
    { relPath: 'p3.jpg', lastModified: 3000, size: 100 },
  ];
  const filter = { rating: 4, mode: FILTER_MODES.AT_LEAST };
  const ratings = {
    'p1.jpg': { rating: 2 }, // lowered below filter while viewing p1.jpg
    'p2.jpg': { rating: 5 },
    'p3.jpg': { rating: 4 },
  };

  let outOfFilter = createOutOfFilterState();
  outOfFilter = updateOutOfFilterOnRating(outOfFilter, {
    path: 'p1.jpg',
    matchesFilter: false,
  });

  // Still viewing p1.jpg: kept in place with outOfFilter = true.
  const whileViewing = filterAndSortPhotos(entries, ratings, {
    filter,
    outOfFilterState: outOfFilter,
  });
  assert.deepEqual(
    whileViewing.items.map((item) => [item.relPath, item.outOfFilter]),
    [
      ['p1.jpg', true],
      ['p2.jpg', false],
      ['p3.jpg', false],
    ],
  );

  // Auto-advance moves from p1.jpg to p2.jpg: p1.jpg stays outOfFilter so Left can return.
  outOfFilter = updateOutOfFilterOnNavigate(outOfFilter, {
    fromPath: 'p1.jpg',
    toPath: 'p2.jpg',
    isAutoAdvance: true,
    fromMatchesFilter: false,
  });
  const afterAutoAdvance = filterAndSortPhotos(entries, ratings, {
    filter,
    outOfFilterState: outOfFilter,
  });
  assert.deepEqual(
    afterAutoAdvance.items.map((item) => [item.relPath, item.outOfFilter]),
    [
      ['p1.jpg', true],
      ['p2.jpg', false],
      ['p3.jpg', false],
    ],
  );

  // Stepping back to p1.jpg keeps p1.jpg visible until leaving it again.
  const returnedState = updateOutOfFilterOnNavigate(outOfFilter, {
    fromPath: 'p2.jpg',
    toPath: 'p1.jpg',
    isAutoAdvance: false,
  });
  assert.equal(returnedState.currentPath, 'p1.jpg');

  // Moving forward from p2.jpg to p3.jpg drops p1.jpg.
  const afterNextMove = updateOutOfFilterOnNavigate(outOfFilter, {
    fromPath: 'p2.jpg',
    toPath: 'p3.jpg',
    isAutoAdvance: false,
  });
  const finalView = filterAndSortPhotos(entries, ratings, {
    filter,
    outOfFilterState: afterNextMove,
  });
  assert.deepEqual(
    finalView.items.map((item) => item.relPath),
    ['p2.jpg', 'p3.jpg'],
  );
});

test('filter: counts only filter matches when retaining out-of-filter photos', () => {
  const entries = [
    { relPath: 'IMG_1.JPG', lastModified: 1000, size: 100 },
    { relPath: 'IMG_2.JPG', lastModified: 2000, size: 100 },
    { relPath: 'IMG_3.JPG', lastModified: 3000, size: 100 },
  ];
  const ratings = {
    'IMG_1.JPG': { rating: 2 },
    'IMG_2.JPG': { rating: 5 },
    'IMG_3.JPG': { rating: 4 },
  };
  const outOfFilterState = updateOutOfFilterOnRating(createOutOfFilterState(), {
    path: 'IMG_1.JPG',
    matchesFilter: false,
  });

  const filtered = filterAndSortPhotos(entries, ratings, {
    filter: { rating: 4, mode: FILTER_MODES.AT_LEAST },
    outOfFilterState,
  });
  assert.deepEqual(
    filtered.items.map((item) => [item.relPath, item.outOfFilter]),
    [
      ['IMG_1.JPG', true],
      ['IMG_2.JPG', false],
      ['IMG_3.JPG', false],
    ],
  );
  assert.equal(filtered.matchedCount, 2);

  const unfiltered = filterAndSortPhotos(entries, ratings);
  assert.equal(unfiltered.matchedCount, 3);
});

test('filter: sorts equal ratings and unrated photos by natural path order', () => {
  const entries = [
    { relPath: 'IMG_20.JPG', lastModified: 1000, size: 100 },
    { relPath: 'IMG_10.JPG', lastModified: 2000, size: 100 },
    { relPath: 'IMG_1.JPG', lastModified: 3000, size: 100 },
    { relPath: 'IMG_2.JPG', lastModified: 4000, size: 100 },
    { relPath: 'IMG_3.JPG', lastModified: 5000, size: 100 },
  ];
  const ratings = {
    'IMG_20.JPG': { rating: null },
    'IMG_10.JPG': { rating: 5 },
    'IMG_1.JPG': { rating: null },
    'IMG_2.JPG': { rating: 5 },
    'IMG_3.JPG': { rating: 4 },
  };
  const sort = { field: SORT_FIELDS.RATING, order: SORT_ORDERS.DESC };
  const expected = [
    'IMG_2.JPG',
    'IMG_10.JPG',
    'IMG_3.JPG',
    'IMG_1.JPG',
    'IMG_20.JPG',
  ];

  assert.deepEqual(
    sortPhotos(entries, ratings, sort).map((item) => item.relPath),
    expected,
  );
  assert.deepEqual(
    filterAndSortPhotos(entries, ratings, { sort }).items.map(
      (item) => item.relPath,
    ),
    expected,
  );
});

test('filter(tree): builds nested folder counts, matches root total, handles photo-less folders, NFD names, natural sort, collapsing, and sidecar count', () => {
  const nfdFolder = '여행'.normalize('NFD');
  const nfcFolder = '여행'.normalize('NFC');
  assert.notEqual(nfdFolder, nfcFolder);

  const entries = [
    { relPath: 'photo-review.json', size: 512, lastModified: 1000 },
    { relPath: 'day10/IMG_1.JPG', size: 1000, lastModified: 1100 },
    { relPath: 'day2/IMG_10.JPG', size: 2000, lastModified: 1200 },
    { relPath: 'day2/IMG_2.HEIC', size: 3000, lastModified: 1300 },
    { relPath: 'day2/sub/IMG_1.png', size: 4000, lastModified: 1400 },
    { relPath: 'day2/sub/CLIP.MOV', size: 5000, lastModified: 1500 },
    { relPath: 'day2/sub/photo-review.json', size: 120, lastModified: 1550 },
    { relPath: 'docs/notes.txt', size: 300, lastModified: 1600 },
    { relPath: 'docs/meta.xmp', size: 400, lastModified: 1700 },
    { relPath: `${nfdFolder}/IMG_10.JPG`, size: 6000, lastModified: 1800 },
    { relPath: `${nfcFolder}/IMG_2.JPG`, size: 7000, lastModified: 1900 },
    { relPath: 'root_2.jpg', size: 800, lastModified: 2000 },
    { relPath: 'root_10.jpg', size: 900, lastModified: 2100 },
  ];

  const tree = buildFileTree(entries);

  // Root totals match the full file count; photo-review.json is counted as other.
  assert.equal(tree.photoCount, 8);
  assert.equal(tree.otherCount, 5);
  assert.equal(tree.photoCount + tree.otherCount, entries.length);

  // Top-level folders are sorted naturally and NFD/NFC folders merge into one NFC node.
  assert.deepEqual(
    tree.folders.map((folder) => folder.name),
    ['day2', 'day10', 'docs', nfcFolder],
  );

  // Nested folder counts roll up from descendants.
  const day2 = tree.folders[0];
  assert.equal(day2.photoCount, 3);
  assert.equal(day2.otherCount, 2);
  assert.equal(day2.folders[0].path, 'day2/sub');
  assert.equal(day2.folders[0].photoCount, 1);
  assert.equal(day2.folders[0].otherCount, 2);

  // Folder with zero photos keeps photoCount = 0 and otherCount = 2.
  const docs = tree.folders[2];
  assert.equal(docs.photoCount, 0);
  assert.equal(docs.otherCount, 2);

  // NFD/NFC merged folder preserves both photos in natural order.
  const trip = tree.folders[3];
  assert.equal(trip.path, nfcFolder);
  assert.equal(trip.photoCount, 2);
  assert.equal(trip.otherCount, 0);
  assert.deepEqual(
    trip.files.map((file) => file.name),
    ['IMG_2.JPG', 'IMG_10.JPG'],
  );

  // Flattened rows place folders before files, both naturally sorted.
  const expandedRows = flattenFileTree(tree);
  assert.deepEqual(
    expandedRows.map((row) => `${row.depth}:${row.kind}:${row.path}`),
    [
      '0:folder:day2',
      '1:folder:day2/sub',
      '2:other:day2/sub/CLIP.MOV',
      '2:photo:day2/sub/IMG_1.png',
      '2:other:day2/sub/photo-review.json',
      '1:photo:day2/IMG_2.HEIC',
      '1:photo:day2/IMG_10.JPG',
      '0:folder:day10',
      '1:photo:day10/IMG_1.JPG',
      '0:folder:docs',
      '1:other:docs/meta.xmp',
      '1:other:docs/notes.txt',
      `0:folder:${nfcFolder}`,
      `1:photo:${nfcFolder}/IMG_2.JPG`,
      `1:photo:${nfcFolder}/IMG_10.JPG`,
      '0:other:photo-review.json',
      '0:photo:root_2.jpg',
      '0:photo:root_10.jpg',
    ],
  );

  // Only root-level photo-review.json is marked as the sidecar review record.
  const rootSidecar = expandedRows.find(
    (row) => row.path === 'photo-review.json',
  );
  const nestedJson = expandedRows.find(
    (row) => row.path === 'day2/sub/photo-review.json',
  );
  assert.equal(rootSidecar.kind, FILE_TREE_ROW_KINDS.OTHER);
  assert.equal(rootSidecar.isSidecar, true);
  assert.equal(nestedJson.kind, FILE_TREE_ROW_KINDS.OTHER);
  assert.equal(nestedJson.isSidecar, false);

  // Collapsing a folder omits all direct and nested descendants (also accepts NFD paths).
  const collapsedRows = flattenFileTree(tree, new Set(['day2', nfdFolder]));
  assert.deepEqual(
    collapsedRows.map((row) => `${row.kind}:${row.path}`),
    [
      'folder:day2',
      'folder:day10',
      'photo:day10/IMG_1.JPG',
      'folder:docs',
      'other:docs/meta.xmp',
      'other:docs/notes.txt',
      `folder:${nfcFolder}`,
      'other:photo-review.json',
      'photo:root_2.jpg',
      'photo:root_10.jpg',
    ],
  );
  assert.equal(collapsedRows[0].collapsed, true);
  assert.equal(collapsedRows[1].collapsed, false);
  assert.equal(collapsedRows[6].collapsed, true);
});

// ============================================================================
// core/viewport
// ============================================================================

test('viewport: computes visible range and +/-1 screen overscan for horizontal strip and vertical grid', () => {
  assert.equal(FILMSTRIP_TILE_SIZE, 72);
  assert.equal(GRID_TILE_SIZE_SMALL, 112);
  assert.equal(GRID_TILE_SIZE_MEDIUM, 160);
  assert.equal(VIRTUAL_OVERSCAN_SCREENS, 1);

  const strip = getHorizontalVisibleRange({
    totalCount: 100,
    scrollLeft: 720,
    viewportWidth: 720,
    itemSize: FILMSTRIP_TILE_SIZE,
    gap: 0,
  });
  assert.equal(strip.visibleStart, 10);
  assert.equal(strip.visibleEnd, 20);
  assert.equal(strip.renderStart, 0);
  assert.equal(strip.renderEnd, 30);
  assert.equal(strip.itemsPerScreen, 10);
  assert.equal(strip.totalSize, 7200);

  const gappedStrip = getHorizontalVisibleRange({
    totalCount: 10,
    scrollLeft: 0,
    viewportWidth: 720,
    itemSize: FILMSTRIP_TILE_SIZE,
    gap: 8,
  });
  assert.equal(gappedStrip.totalSize, 792);

  const emptyStrip = getHorizontalVisibleRange({
    totalCount: 0,
    scrollLeft: 0,
    viewportWidth: 720,
    itemSize: FILMSTRIP_TILE_SIZE,
    gap: 8,
  });
  assert.equal(emptyStrip.renderEnd, 0);
  assert.equal(emptyStrip.totalSize, 0);

  const grid = getGridVisibleRange({
    totalCount: 200,
    scrollTop: 320,
    viewportWidth: 640,
    viewportHeight: 320,
    itemSize: GRID_TILE_SIZE_MEDIUM,
    gap: 0,
  });
  assert.equal(grid.columns, 4);
  assert.equal(grid.visibleStartRow, 2);
  assert.equal(grid.visibleEndRow, 4);
  assert.equal(grid.renderStartRow, 0);
  assert.equal(grid.renderEndRow, 6);
  assert.equal(grid.visibleStart, 8);
  assert.equal(grid.visibleEnd, 16);
  assert.equal(grid.renderStart, 0);
  assert.equal(grid.renderEnd, 24);
  assert.equal(grid.itemsPerScreen, 8);

  assert.equal(FILE_TREE_ROW_HEIGHT, 32);
  const vertical = getVerticalVisibleRange({
    totalCount: 100,
    scrollTop: 320,
    viewportHeight: 320,
    itemSize: FILE_TREE_ROW_HEIGHT,
    gap: 0,
  });
  assert.equal(vertical.visibleStart, 10);
  assert.equal(vertical.visibleEnd, 20);
  assert.equal(vertical.renderStart, 0);
  assert.equal(vertical.renderEnd, 30);
  assert.equal(vertical.visibleCount, 10);
  assert.equal(vertical.itemsPerScreen, 10);
  assert.equal(vertical.totalHeight, 3200);

  const partialVertical = getVerticalVisibleRange({
    totalCount: 100,
    scrollTop: 340,
    viewportHeight: 310,
    itemSize: FILE_TREE_ROW_HEIGHT,
    gap: 0,
  });
  assert.equal(partialVertical.visibleStart, 10);
  assert.equal(partialVertical.visibleEnd, 21);
  assert.equal(partialVertical.visibleCount, 11);
  assert.equal(partialVertical.renderStart, 0);
  assert.equal(partialVertical.renderEnd, 31);
  assert.equal(partialVertical.itemsPerScreen, 10);

  const emptyVertical = getVerticalVisibleRange({
    totalCount: 0,
    scrollTop: 0,
    viewportHeight: 320,
    itemSize: FILE_TREE_ROW_HEIGHT,
  });
  assert.equal(emptyVertical.renderEnd, 0);
  assert.equal(emptyVertical.totalHeight, 0);
});

test('viewport: calculates Object URL limit as max(600, itemsPerScreen * 5)', () => {
  assert.equal(MIN_OBJECT_URL_LIMIT, 600);
  assert.equal(OBJECT_URL_SCREEN_MULTIPLIER, 5);
  assert.equal(calculateObjectUrlLimit(50), 600);
  assert.equal(calculateObjectUrlLimit(120), 600);
  assert.equal(calculateObjectUrlLimit(200), 1000);
});

test('viewport: clamps zoom scale (fit to 400%) and pan coordinates', () => {
  assert.equal(MAX_ZOOM_SCALE, 4);
  assert.equal(getFitScale(4000, 3000, 1000, 800), 0.25);

  const belowFit = clampViewportTransform({
    scale: 0.1,
    panX: 500,
    panY: -500,
    imageWidth: 4000,
    imageHeight: 3000,
    viewportWidth: 1000,
    viewportHeight: 800,
  });
  assert.equal(belowFit.scale, 0.25);
  assert.equal(belowFit.panX, 0);
  assert.equal(belowFit.panY, 0);

  const aboveMax = clampViewportTransform({
    scale: 8,
    panX: 99999,
    panY: -99999,
    imageWidth: 4000,
    imageHeight: 3000,
    viewportWidth: 1000,
    viewportHeight: 800,
  });
  assert.equal(aboveMax.scale, 4);
  assert.equal(aboveMax.panX, 7500);
  assert.equal(aboveMax.panY, -5600);
});

test('viewport: preserves normalized center when switching to a photo with a different aspect ratio (D34)', () => {
  const prevCenter = getNormalizedCenter({
    scale: 1,
    panX: -1000,
    panY: 750,
    imageWidth: 4000,
    imageHeight: 3000,
  });
  assert.deepEqual(prevCenter, { x: 0.75, y: 0.25 });

  // Switch from 4:3 landscape (4000x3000) to 3:4 portrait (3000x4000) at 100%.
  const next = preserveViewportOnPhotoChange({
    scale: 1,
    panX: -1000,
    panY: 750,
    prevImageWidth: 4000,
    prevImageHeight: 3000,
    nextImageWidth: 3000,
    nextImageHeight: 4000,
    viewportWidth: 1000,
    viewportHeight: 800,
  });
  assert.equal(next.scale, 1);
  assert.equal(next.panX, -750);
  assert.equal(next.panY, 1000);
  assert.deepEqual(next.normalizedCenter, { x: 0.75, y: 0.25 });

  // Narrow portrait photo clamps panX to image bounds while preserving vertical center.
  const narrow = preserveViewportOnPhotoChange({
    scale: 1,
    panX: -1000,
    panY: 750,
    prevImageWidth: 4000,
    prevImageHeight: 3000,
    nextImageWidth: 1200,
    nextImageHeight: 4000,
    viewportWidth: 1000,
    viewportHeight: 800,
  });
  assert.equal(narrow.panX, -100);
  assert.equal(narrow.panY, 1000);
});

test('viewport: does not upscale fit size and zoom steps preserve a cursor point', () => {
  assert.equal(getFitScale(320, 240, 1000, 800), 1);
  assert.equal(getZoomStep({ scale: 0.25, fitScale: 0.25, direction: 1 }), 0.5);
  assert.equal(getZoomStep({ scale: 1, fitScale: 0.25, direction: -1 }), 2 / 3);

  const zoomed = zoomViewportAtPoint({
    scale: 1,
    panX: 0,
    panY: 0,
    nextScale: 2,
    pointX: 750,
    pointY: 500,
    imageWidth: 2000,
    imageHeight: 1600,
    viewportWidth: 1000,
    viewportHeight: 800,
  });
  assert.equal(zoomed.panX, -250);
  assert.equal(zoomed.panY, -100);
});

test('viewport: keeps 100% intent through a small photo and sets fit intent only when zooming out to fit', () => {
  const zoomIntent = {
    scale: 1,
    isFit: false,
    normalizedCenter: { x: 0.75, y: 0.25 },
  };
  const smallPhoto = restoreViewportFromNormalizedCenter({
    ...zoomIntent,
    nextImageWidth: 300,
    nextImageHeight: 300,
    viewportWidth: 1000,
    viewportHeight: 800,
  });
  assert.equal(smallPhoto.scale, 1);
  assert.equal(smallPhoto.isFit, false);

  const nextLargePhoto = restoreViewportFromNormalizedCenter({
    ...zoomIntent,
    nextImageWidth: 3000,
    nextImageHeight: 2000,
    viewportWidth: 1000,
    viewportHeight: 800,
  });
  assert.equal(nextLargePhoto.scale, 1);
  assert.equal(nextLargePhoto.isFit, false);
  assert.deepEqual(
    nextLargePhoto.normalizedCenter,
    zoomIntent.normalizedCenter,
  );

  assert.equal(
    shouldSetFitIntentOnZoomStep({
      nextScale: 1 / 3,
      fitScale: 1 / 3,
      direction: -1,
    }),
    true,
  );
  assert.equal(
    shouldSetFitIntentOnZoomStep({
      nextScale: 1,
      fitScale: 1,
      direction: 1,
    }),
    false,
  );
  assert.equal(isAtScale(1.00009, 1), true);
  assert.equal(isAtScale(1.001, 1), false);
});

test('originals: returns retained paths and a directional predecode target', () => {
  const photos = ['a', 'b', 'c', 'd'].map((relPath) => ({ relPath }));
  assert.deepEqual(
    selectOriginalPaths({ photos, currentIndex: 1, direction: 1 }),
    { retainedPaths: ['b', 'c', 'a'], predecodePath: 'c' },
  );
  assert.deepEqual(
    selectOriginalPaths({ photos, currentIndex: 2, direction: -1 }),
    { retainedPaths: ['c', 'b', 'd'], predecodePath: 'b' },
  );
  assert.deepEqual(
    selectOriginalPaths({ photos, currentIndex: 3, direction: 1 }),
    { retainedPaths: ['d', 'c'], predecodePath: null },
  );
  assert.equal(LARGE_PHOTO_PIXELS, 40_000_000);
  assert.deepEqual(
    selectOriginalPaths({
      photos,
      currentIndex: 1,
      direction: 1,
      dimensionsByPath: new Map([['c', { width: 8000, height: 5000 }]]),
    }),
    { retainedPaths: ['b', 'c'], predecodePath: 'c' },
  );
});

// ============================================================================
// core/keymap
// ============================================================================

// Assumed keydown event fixtures (not measured Stage 0 S2 recordings).
// Covers both English layout and Korean IME states where code stays constant while key varies.
// Assumes Korean IME (e.g. macOS 2-set) emits key '₩' for Backslash; unverified until S2 measurement.
const ASSUMED_S2_FIXTURES = [
  // English input state
  {
    label: 'EN ArrowLeft',
    event: { code: 'ArrowLeft', key: 'ArrowLeft' },
    expected: ACTIONS.PREV_PHOTO,
  },
  {
    label: 'EN ArrowRight',
    event: { code: 'ArrowRight', key: 'ArrowRight' },
    expected: ACTIONS.NEXT_PHOTO,
  },
  {
    label: 'EN KeyK',
    event: { code: 'KeyK', key: 'k' },
    expected: ACTIONS.PREV_PHOTO,
  },
  {
    label: 'EN KeyJ',
    event: { code: 'KeyJ', key: 'j' },
    expected: ACTIONS.NEXT_PHOTO,
  },
  {
    label: 'EN Space',
    event: { code: 'Space', key: ' ' },
    expected: ACTIONS.NEXT_PHOTO,
  },
  {
    label: 'EN Shift+Space',
    event: { code: 'Space', key: ' ', shiftKey: true },
    expected: ACTIONS.PREV_PHOTO,
  },
  {
    label: 'EN Home',
    event: { code: 'Home', key: 'Home' },
    expected: ACTIONS.FIRST_PHOTO,
  },
  {
    label: 'EN End',
    event: { code: 'End', key: 'End' },
    expected: ACTIONS.LAST_PHOTO,
  },
  {
    label: 'EN [',
    event: { code: 'BracketLeft', key: '[' },
    expected: ACTIONS.PREV_FOLDER,
  },
  {
    label: 'EN ]',
    event: { code: 'BracketRight', key: ']' },
    expected: ACTIONS.NEXT_FOLDER,
  },
  {
    label: 'EN KeyU',
    event: { code: 'KeyU', key: 'u' },
    expected: ACTIONS.NEXT_UNRATED,
  },
  {
    label: 'EN Shift+KeyU',
    event: { code: 'KeyU', key: 'U', shiftKey: true },
    expected: ACTIONS.PREV_UNRATED,
  },
  {
    label: 'EN KeyG',
    event: { code: 'KeyG', key: 'g' },
    expected: ACTIONS.TOGGLE_GRID_VIEW,
  },
  {
    label: 'EN KeyL',
    event: { code: 'KeyL', key: 'l' },
    expected: ACTIONS.TOGGLE_FILES_VIEW,
  },
  {
    label: 'EN Digit3',
    event: { code: 'Digit3', key: '3' },
    expected: ACTIONS.RATE_3,
  },
  {
    label: 'EN Digit0',
    event: { code: 'Digit0', key: '0' },
    expected: ACTIONS.RATE_CLEAR,
  },
  {
    label: 'EN KeyA',
    event: { code: 'KeyA', key: 'a' },
    expected: ACTIONS.TOGGLE_AUTO_ADVANCE,
  },
  {
    label: 'EN Cmd+Z',
    event: { code: 'KeyZ', key: 'z', metaKey: true },
    expected: ACTIONS.UNDO,
  },
  {
    label: 'EN Ctrl+Z',
    event: { code: 'KeyZ', key: 'z', ctrlKey: true },
    expected: ACTIONS.UNDO,
  },
  {
    label: 'EN Shift+Cmd+Z',
    event: { code: 'KeyZ', key: 'Z', metaKey: true, shiftKey: true },
    expected: ACTIONS.REDO,
  },
  {
    label: 'EN Shift+Ctrl+Z',
    event: { code: 'KeyZ', key: 'Z', ctrlKey: true, shiftKey: true },
    expected: ACTIONS.REDO,
  },
  {
    label: 'EN KeyM',
    event: { code: 'KeyM', key: 'm' },
    expected: ACTIONS.FOCUS_NOTE,
  },
  {
    label: 'EN KeyZ',
    event: { code: 'KeyZ', key: 'z' },
    expected: ACTIONS.TOGGLE_ZOOM,
  },
  {
    label: 'EN + (Shift+=)',
    event: { code: 'Equal', key: '+', shiftKey: true },
    expected: ACTIONS.ZOOM_IN,
  },
  {
    label: 'EN + (Numpad)',
    event: { code: 'NumpadAdd', key: '+' },
    expected: ACTIONS.ZOOM_IN,
  },
  {
    label: 'EN -',
    event: { code: 'Minus', key: '-' },
    expected: ACTIONS.ZOOM_OUT,
  },
  {
    label: 'EN - (Numpad)',
    event: { code: 'NumpadSubtract', key: '-' },
    expected: ACTIONS.ZOOM_OUT,
  },
  {
    label: 'EN Shift+ArrowLeft',
    event: { code: 'ArrowLeft', key: 'ArrowLeft', shiftKey: true },
    expected: ACTIONS.PAN_LEFT,
  },
  {
    label: 'EN Shift+ArrowRight',
    event: { code: 'ArrowRight', key: 'ArrowRight', shiftKey: true },
    expected: ACTIONS.PAN_RIGHT,
  },
  {
    label: 'EN Shift+ArrowUp',
    event: { code: 'ArrowUp', key: 'ArrowUp', shiftKey: true },
    expected: ACTIONS.PAN_UP,
  },
  {
    label: 'EN Shift+ArrowDown',
    event: { code: 'ArrowDown', key: 'ArrowDown', shiftKey: true },
    expected: ACTIONS.PAN_DOWN,
  },
  {
    label: 'EN Shift+Digit4',
    event: { code: 'Digit4', key: '$', shiftKey: true },
    expected: ACTIONS.FILTER_RATING_4,
  },
  {
    label: 'EN Shift+Digit0',
    event: { code: 'Digit0', key: ')', shiftKey: true },
    expected: ACTIONS.FILTER_UNRATED,
  },
  {
    label: 'EN KeyE',
    event: { code: 'KeyE', key: 'e' },
    expected: ACTIONS.TOGGLE_FILTER_MODE,
  },
  {
    label: 'EN Backslash',
    event: { code: 'Backslash', key: '\\' },
    expected: ACTIONS.CLEAR_FILTER,
  },
  {
    label: 'EN Question',
    event: { code: 'Slash', key: '?', shiftKey: true },
    expected: ACTIONS.TOGGLE_HELP,
  },
  // Korean IME input state (same physical code, Hangul jamo or Process key)
  {
    label: 'KR KeyJ (jamo)',
    event: { code: 'KeyJ', key: 'ㅓ' },
    expected: ACTIONS.NEXT_PHOTO,
  },
  {
    label: 'KR KeyK (Process)',
    event: { code: 'KeyK', key: 'Process' },
    expected: ACTIONS.PREV_PHOTO,
  },
  {
    label: 'KR KeyG (jamo)',
    event: { code: 'KeyG', key: 'ㅎ' },
    expected: ACTIONS.TOGGLE_GRID_VIEW,
  },
  {
    label: 'KR KeyL (jamo)',
    event: { code: 'KeyL', key: 'ㅣ' },
    expected: ACTIONS.TOGGLE_FILES_VIEW,
  },
  {
    label: 'KR KeyA (jamo)',
    event: { code: 'KeyA', key: 'ㅁ' },
    expected: ACTIONS.TOGGLE_AUTO_ADVANCE,
  },
  {
    label: 'KR KeyM (jamo)',
    event: { code: 'KeyM', key: 'ㅡ' },
    expected: ACTIONS.FOCUS_NOTE,
  },
  {
    label: 'KR KeyZ (jamo)',
    event: { code: 'KeyZ', key: 'ㅋ' },
    expected: ACTIONS.TOGGLE_ZOOM,
  },
  {
    label: 'KR KeyE (jamo)',
    event: { code: 'KeyE', key: 'ㄷ' },
    expected: ACTIONS.TOGGLE_FILTER_MODE,
  },
  {
    label: 'KR KeyU (jamo)',
    event: { code: 'KeyU', key: 'ㅕ' },
    expected: ACTIONS.NEXT_UNRATED,
  },
  {
    label: 'KR Shift+KeyU (jamo)',
    event: { code: 'KeyU', key: 'ㅕ', shiftKey: true },
    expected: ACTIONS.PREV_UNRATED,
  },
  {
    label: 'KR Digit5 (Process)',
    event: { code: 'Digit5', key: 'Process' },
    expected: ACTIONS.RATE_5,
  },
  {
    label: 'KR Shift+Digit2 (Process)',
    event: { code: 'Digit2', key: 'Process', shiftKey: true },
    expected: ACTIONS.FILTER_RATING_2,
  },
  {
    label: 'KR Cmd+Z (jamo)',
    event: { code: 'KeyZ', key: 'ㅋ', metaKey: true },
    expected: ACTIONS.UNDO,
  },
  {
    label: 'KR Backslash (won)',
    event: { code: 'Backslash', key: '₩' },
    expected: ACTIONS.CLEAR_FILTER,
  },
  {
    label: 'KR Question',
    event: { code: 'Slash', key: '?', shiftKey: true },
    expected: ACTIONS.TOGGLE_HELP,
  },
];

test('keymap: maps assumed S2 English and Korean IME keydown events to actions', () => {
  for (const fixture of ASSUMED_S2_FIXTURES) {
    assert.equal(
      resolveKeyAction(fixture.event, { view: VIEWS.SINGLE }),
      fixture.expected,
      `Mismatch for fixture "${fixture.label}"`,
    );
  }

  assert.equal(
    resolveKeyAction({ code: 'Enter', key: 'Enter' }, { view: VIEWS.GRID }),
    ACTIONS.OPEN_SINGLE_VIEW,
  );
  assert.equal(
    resolveKeyAction({ code: 'Enter', key: 'Enter' }, { view: VIEWS.FILES }),
    ACTIONS.OPEN_SINGLE_VIEW,
  );
  assert.equal(
    resolveKeyAction({ code: 'Enter', key: 'Enter' }, { view: VIEWS.SINGLE }),
    null,
  );
});

test('keymap: ignores single keys in text inputs, modals, and when single-key shortcuts are disabled', () => {
  // Text input allows only Esc and Cmd/Ctrl+Enter (when not composing).
  assert.equal(
    resolveKeyAction({ code: 'KeyJ', key: 'j' }, { isTextInput: true }),
    null,
  );
  assert.equal(
    resolveKeyAction({ code: 'Digit3', key: '3' }, { isTextInput: true }),
    null,
  );
  assert.equal(
    resolveKeyAction(
      { code: 'KeyZ', key: 'z', metaKey: true },
      { isTextInput: true },
    ),
    null,
  );
  assert.equal(
    resolveKeyAction(
      { code: 'KeyZ', key: 'z', ctrlKey: true },
      { isTextInput: true },
    ),
    null,
  );
  assert.equal(
    resolveKeyAction(
      { code: 'KeyZ', key: 'Z', metaKey: true, shiftKey: true },
      { isTextInput: true },
    ),
    null,
  );
  assert.equal(
    resolveKeyAction(
      { code: 'KeyZ', key: 'Z', ctrlKey: true, shiftKey: true },
      { isTextInput: true },
    ),
    null,
  );
  assert.equal(
    resolveKeyAction({ code: 'Escape', key: 'Escape' }, { isTextInput: true }),
    ACTIONS.EXIT_NOTE,
  );
  assert.equal(
    resolveKeyAction(
      { code: 'Enter', key: 'Enter', metaKey: true },
      { isTextInput: true },
    ),
    ACTIONS.SAVE_NOTE_NEXT,
  );
  assert.equal(
    resolveKeyAction(
      { code: 'Enter', key: 'Enter', ctrlKey: true },
      { isTextInput: true },
    ),
    ACTIONS.SAVE_NOTE_NEXT,
  );
  assert.equal(
    resolveKeyAction(
      { code: 'Enter', key: 'Enter', metaKey: true, isComposing: true },
      { isTextInput: true },
    ),
    null,
  );

  // Modal allows only Esc.
  assert.equal(
    resolveKeyAction({ code: 'Escape', key: 'Escape' }, { isModalOpen: true }),
    ACTIONS.CLOSE_MODAL,
  );
  assert.equal(
    resolveKeyAction({ code: 'Digit1', key: '1' }, { isModalOpen: true }),
    null,
  );
  assert.equal(
    resolveKeyAction(
      { code: 'ArrowRight', key: 'ArrowRight' },
      { isModalOpen: true },
    ),
    null,
  );

  // Single-key disabled turns off character shortcuts while keeping arrows and Cmd/Ctrl+Z.
  assert.equal(
    resolveKeyAction({ code: 'Digit1', key: '1' }, { singleKeyDisabled: true }),
    null,
  );
  assert.equal(
    resolveKeyAction({ code: 'KeyG', key: 'g' }, { singleKeyDisabled: true }),
    null,
  );
  for (const event of [
    { code: 'Space', key: ' ' },
    { code: 'KeyA', key: 'a' },
    { code: 'Digit5', key: '5' },
    { code: 'Slash', key: '?', shiftKey: true },
    { code: 'Minus', key: '-' },
    { code: 'Backslash', key: '\\' },
  ]) {
    assert.equal(resolveKeyAction(event, { singleKeyDisabled: true }), null);
  }
  assert.equal(
    resolveKeyAction(
      { code: 'ArrowRight', key: 'ArrowRight' },
      { singleKeyDisabled: true },
    ),
    ACTIONS.NEXT_PHOTO,
  );
  assert.equal(
    resolveKeyAction(
      { code: 'KeyZ', key: 'z', ctrlKey: true },
      { singleKeyDisabled: true },
    ),
    ACTIONS.UNDO,
  );
  assert.equal(
    resolveKeyAction(
      { code: 'KeyZ', key: 'Z', ctrlKey: true, shiftKey: true },
      { singleKeyDisabled: true },
    ),
    ACTIONS.REDO,
  );
  assert.equal(
    resolveKeyAction(
      { code: 'Home', key: 'Home' },
      { singleKeyDisabled: true },
    ),
    ACTIONS.FIRST_PHOTO,
  );
  assert.equal(
    resolveKeyAction({ code: 'End', key: 'End' }, { singleKeyDisabled: true }),
    ACTIONS.LAST_PHOTO,
  );
  assert.equal(
    resolveKeyAction(
      { code: 'Enter', key: 'Enter' },
      { view: VIEWS.GRID, singleKeyDisabled: true },
    ),
    ACTIONS.OPEN_SINGLE_VIEW,
  );
  assert.equal(
    resolveKeyAction(
      { code: 'Escape', key: 'Escape' },
      { singleKeyDisabled: true },
    ),
    null,
  );
});

test('keymap: distinguishes Shift+digit from plain digit and leaves unassigned keys unbound', () => {
  for (let digit = 1; digit <= 5; digit += 1) {
    assert.equal(
      resolveKeyAction({ code: `Digit${digit}`, key: String(digit) }),
      `rate-${digit}`,
    );
    assert.equal(
      resolveKeyAction({ code: `Digit${digit}`, key: '!', shiftKey: true }),
      `filter-rating-${digit}`,
    );
  }
  assert.equal(
    resolveKeyAction({ code: 'Digit0', key: '0' }),
    ACTIONS.RATE_CLEAR,
  );
  assert.equal(
    resolveKeyAction({ code: 'Digit0', key: ')', shiftKey: true }),
    ACTIONS.FILTER_UNRATED,
  );

  const primaryAndAltMods = [
    { metaKey: true },
    { ctrlKey: true },
    { altKey: true },
  ];
  const primaryMods = [{ metaKey: true }, { ctrlKey: true }];
  const unassigned = [
    // Cmd/Ctrl/Alt + digits (0-5)
    ...[0, 1, 2, 3, 4, 5].flatMap((digit) =>
      primaryAndAltMods.map((mod) => ({
        code: `Digit${digit}`,
        key: String(digit),
        ...mod,
      })),
    ),
    // Cmd/Ctrl/Alt + arrows (all four directions)
    ...['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].flatMap((arrow) =>
      primaryAndAltMods.map((mod) => ({
        code: arrow,
        key: arrow,
        ...mod,
      })),
    ),
    // Cmd/Ctrl + '+', '-', '0', 'F', 'L', 'S', 'W', 'R'
    ...primaryMods.flatMap((mod) => [
      { code: 'Equal', key: '+', shiftKey: true, ...mod },
      { code: 'NumpadAdd', key: '+', ...mod },
      { code: 'Minus', key: '-', ...mod },
      { code: 'Digit0', key: '0', ...mod },
      { code: 'KeyF', key: 'f', ...mod },
      { code: 'KeyL', key: 'l', ...mod },
      { code: 'KeyS', key: 's', ...mod },
      { code: 'KeyW', key: 'w', ...mod },
      { code: 'KeyR', key: 'r', ...mod },
    ]),
    // Standalone unassigned keys
    { code: 'Backspace', key: 'Backspace' },
    { code: 'Delete', key: 'Delete' },
    { code: 'Slash', key: '/' },
    { code: 'Quote', key: "'" },
    { code: 'Escape', key: 'Escape' },
    { code: 'ArrowUp', key: 'ArrowUp' },
    { code: 'ArrowDown', key: 'ArrowDown' },
    { code: 'Enter', key: 'Enter', metaKey: true },
    { code: 'Enter', key: 'Enter', ctrlKey: true },
  ];

  for (const event of unassigned) {
    assert.equal(resolveKeyAction(event, { view: VIEWS.SINGLE }), null);
  }
});

// ============================================================================
// core/queue
// ============================================================================

test('queue: calculates pool size as min(hardwareConcurrency - 1, 4) with minimum 1', () => {
  assert.equal(MIN_POOL_SIZE, 1);
  assert.equal(MAX_POOL_SIZE, 4);
  assert.equal(MAX_CONCURRENT_HEIC, 2);
  assert.equal(NEARBY_SCREENS, 2);

  assert.equal(calculatePoolSize(undefined), 1);
  assert.equal(calculatePoolSize(1), 1);
  assert.equal(calculatePoolSize(2), 1);
  assert.equal(calculatePoolSize(3), 2);
  assert.equal(calculatePoolSize(4), 3);
  assert.equal(calculatePoolSize(5), 4);
  assert.equal(calculatePoolSize(16), 4);
});

test('queue: creates normalized path index from ordered paths', () => {
  const nfcPath = '여행/광장_사진.JPG'.normalize('NFC');
  const nfdPath = '여행/광장_사진.JPG'.normalize('NFD');
  assert.notEqual(nfdPath, nfcPath);

  const indexByPath = createPathIndex([
    nfdPath,
    'day1\\sub\\IMG_0002.HEIC',
    'day2/IMG_0003.JPG',
  ]);

  assert.ok(indexByPath instanceof Map);
  assert.equal(indexByPath.size, 3);
  assert.equal(indexByPath.get(nfcPath), 0);
  assert.equal(indexByPath.get('day1/sub/IMG_0002.HEIC'), 1);
  assert.equal(indexByPath.get('day2/IMG_0003.JPG'), 2);
  assert.equal(indexByPath.has(nfdPath), false);
});

test('queue: dequeues P0 through P3 in priority order with distance and direction ordering inside each tier', () => {
  const orderedPaths = Array.from(
    { length: 30 },
    (_, index) => `p${index}.heic`,
  );
  const indexByPath = createPathIndex(orderedPaths);
  const context = {
    anchorIndex: 10,
    direction: 1,
    visibleStart: 9,
    visibleEnd: 12,
    nearbyStart: 6,
    nearbyEnd: 15,
    indexByPath,
  };

  const batchTasks = [
    { path: 'p25.heic', kind: TASK_KINDS.THUMB, usesWasm: false }, // P3 far forward (dist 15)
    { path: 'p2.heic', kind: TASK_KINDS.THUMB, usesWasm: false }, // P3 backward (dist 8)
    { path: 'p18.heic', kind: TASK_KINDS.THUMB, usesWasm: false }, // P3 forward (dist 8)
    { path: 'p8.heic', kind: TASK_KINDS.THUMB, usesWasm: false }, // P2 backward (dist 2)
    { path: 'p13.heic', kind: TASK_KINDS.THUMB, usesWasm: false }, // P2 forward (dist 3)
    { path: 'p12.heic', kind: TASK_KINDS.THUMB, usesWasm: false }, // P2 forward (dist 2)
    { path: 'p11.heic', kind: TASK_KINDS.FULL, usesWasm: true }, // P2 next-in-direction full
    { path: 'p9.heic', kind: TASK_KINDS.THUMB, usesWasm: false }, // P1 backward (dist 1)
    { path: 'p11.heic', kind: TASK_KINDS.THUMB, usesWasm: false }, // P1 forward (dist 1)
    { path: 'p10.heic', kind: TASK_KINDS.THUMB, usesWasm: false }, // P1 anchor (dist 0)
    { path: 'p10.heic', kind: TASK_KINDS.FULL, usesWasm: true }, // P0 anchor full
  ];

  let state = createQueueState({ maxConcurrency: 20, maxHeicConcurrency: 20 });
  state = enqueueTasks(state, batchTasks, context);
  const batchPending = listPendingTasks(state);

  const drained = [];
  while (true) {
    const next = dequeueNextTask(state);
    if (!next.task) break;
    drained.push(`${next.task.priority}:${next.task.kind}:${next.task.path}`);
    state = next.state;
  }

  assert.deepEqual(drained, [
    '0:full:p10.heic',
    '1:thumb:p10.heic',
    '1:thumb:p11.heic',
    '1:thumb:p9.heic',
    '2:full:p11.heic',
    '2:thumb:p12.heic',
    '2:thumb:p13.heic',
    '2:thumb:p8.heic',
    '3:thumb:p18.heic',
    '3:thumb:p2.heic',
    '3:thumb:p25.heic',
  ]);

  // Deterministic coprime-stride permutation mixes P0-P3, full/thumb, and near/far tasks on both sides of the anchor.
  const shuffledTasks = batchTasks.map(
    (_, index) => batchTasks[(index * 3 + 3) % batchTasks.length],
  );

  let singleState = createQueueState({
    maxConcurrency: 20,
    maxHeicConcurrency: 20,
  });
  for (const task of shuffledTasks) {
    singleState = enqueueTask(singleState, task, context);
  }
  assert.deepEqual(listPendingTasks(singleState), batchPending);

  for (const chunkSize of [3, 6]) {
    let chunkedState = createQueueState({
      maxConcurrency: 20,
      maxHeicConcurrency: 20,
    });
    for (let offset = 0; offset < shuffledTasks.length; offset += chunkSize) {
      chunkedState = enqueueTasks(
        chunkedState,
        shuffledTasks.slice(offset, offset + chunkSize),
        context,
      );
    }
    assert.deepEqual(listPendingTasks(chunkedState), batchPending);
  }

  // Within P2, next-photo full pre-decode precedes same-tier thumbnails even when thumbnails were enqueued first.
  const p2Context = {
    anchorIndex: 10,
    direction: 1,
    visibleStart: 10,
    visibleEnd: 11,
    nearbyStart: 8,
    nearbyEnd: 13,
    indexByPath,
  };
  let p2State = createQueueState({
    maxConcurrency: 10,
    maxHeicConcurrency: 10,
  });
  p2State = enqueueTasks(
    p2State,
    [
      { path: 'p11.heic', kind: TASK_KINDS.THUMB, usesWasm: false },
      { path: 'p12.heic', kind: TASK_KINDS.THUMB, usesWasm: false },
    ],
    p2Context,
  );
  p2State = enqueueTask(
    p2State,
    { path: 'p11.heic', kind: TASK_KINDS.FULL, usesWasm: true },
    p2Context,
  );

  const p2Drained = [];
  while (true) {
    const next = dequeueNextTask(p2State);
    if (!next.task) break;
    p2Drained.push(`${next.task.priority}:${next.task.kind}:${next.task.path}`);
    p2State = next.state;
  }

  assert.deepEqual(p2Drained, [
    '2:full:p11.heic',
    '2:thumb:p11.heic',
    '2:thumb:p12.heic',
  ]);
});

test('queue: reroutes pending HEIC thumbnails after native rejection', () => {
  const heicThumbnails = [
    'IMG_0001.HEIC',
    'IMG_0002.HEIC',
    'IMG_0003.HEIC',
  ].map((path) => ({ path, kind: TASK_KINDS.THUMB, isHeicFile: true }));
  const jpeg = { path: 'IMG_0004.JPG', kind: TASK_KINDS.THUMB };
  const [thumbnail, secondThumbnail] = heicThumbnails;
  const full = {
    path: thumbnail.path,
    kind: TASK_KINDS.FULL,
    isHeicFile: true,
  };

  assert.equal(resolveHeicTaskRoute(thumbnail), HEIC_TASK_ROUTES.NATIVE);
  assert.equal(
    resolveHeicTaskRoute(thumbnail, { nativeHeicRejected: true }),
    HEIC_TASK_ROUTES.WASM,
  );
  assert.equal(resolveHeicTaskRoute(full), HEIC_TASK_ROUTES.WASM);
  assert.equal(
    resolveHeicTaskRoute(thumbnail, { decoderUnavailable: true }),
    HEIC_TASK_ROUTES.REJECT,
  );
  assert.equal(
    resolveHeicTaskRoute(jpeg, { decoderUnavailable: true }),
    HEIC_TASK_ROUTES.NATIVE,
  );

  const routed = routeHeicTasks([thumbnail, jpeg], {
    nativeHeicRejected: true,
  });
  assert.equal(routed.rejected.length, 0);
  assert.deepEqual(
    routed.accepted.map((task) => task.usesWasm),
    [true, false],
  );

  const context = {
    anchorIndex: 0,
    direction: 1,
    visibleStart: 0,
    visibleEnd: 4,
    indexByPath: createPathIndex([
      ...heicThumbnails.map(({ path }) => path),
      jpeg.path,
    ]),
  };
  const state = enqueueTasks(
    createQueueState({ maxConcurrency: 4, maxHeicConcurrency: 2 }),
    routeHeicTasks([...heicThumbnails, jpeg]).accepted,
    context,
  );
  const pendingBeforeReroute = listPendingTasks(state).map((task) => ({
    priority: task.priority,
    key: task.key,
    path: task.path,
  }));
  const rerouted = reroutePendingHeicTasks(state, {
    nativeHeicRejected: true,
  });
  assert.deepEqual(
    listPendingTasks(rerouted.state).map((task) => ({
      priority: task.priority,
      key: task.key,
      path: task.path,
    })),
    pendingBeforeReroute,
  );
  assert.deepEqual(
    listPendingTasks(rerouted.state).map((task) => task.usesWasm),
    [true, true, true, false],
  );

  let cappedState = rerouted.state;
  let step = dequeueNextTask(cappedState);
  assert.equal(step.task.path, thumbnail.path);
  cappedState = step.state;
  step = dequeueNextTask(cappedState);
  assert.equal(step.task.path, secondThumbnail.path);
  cappedState = step.state;
  step = dequeueNextTask(cappedState);
  assert.equal(step.task.path, jpeg.path);
  cappedState = step.state;
  assert.equal(dequeueNextTask(cappedState).task, null);

  const decoderUnavailable = reroutePendingHeicTasks(state, {
    decoderUnavailable: true,
  });
  assert.deepEqual(
    decoderUnavailable.rejected.map((task) => task.path),
    heicThumbnails.map(({ path }) => path),
  );
  assert.deepEqual(
    listPendingTasks(decoderUnavailable.state).map((task) => task.path),
    [jpeg.path],
  );
});

test('queue: restores native-rejected HEIC tasks at their original priority', () => {
  const blocker = {
    path: 'blocker.HEIC',
    kind: TASK_KINDS.FULL,
    isHeicFile: true,
  };
  const thumbnail = {
    path: 'IMG_0001.HEIC',
    kind: TASK_KINDS.THUMB,
    isHeicFile: true,
  };
  const context = {
    anchorIndex: 0,
    direction: 1,
    visibleStart: 0,
    visibleEnd: 1,
    nearbyStart: 0,
    nearbyEnd: 3,
    indexByPath: createPathIndex([blocker.path, thumbnail.path]),
  };
  let state = enqueueTask(
    createQueueState({ maxConcurrency: 4, maxHeicConcurrency: 1 }),
    thumbnail,
    context,
  );
  let step = dequeueNextTask(state);
  const nativeTask = step.task;
  assert.equal(nativeTask.priority, PRIORITIES.P2);
  assert.equal(nativeTask.usesWasm, false);

  state = completeTask(step.state, nativeTask);
  const [wasmTask] = routeHeicTasks([nativeTask], {
    nativeHeicRejected: true,
  }).accepted;
  state = restoreTask(state, wasmTask);
  assert.deepEqual(listPendingTasks(state), [
    { ...wasmTask, priority: PRIORITIES.P2 },
  ]);

  // Pending and running duplicates never re-enter the queue.
  assert.equal(restoreTask(state, wasmTask), state);
  step = dequeueNextTask(state);
  assert.equal(restoreTask(step.state, wasmTask), step.state);

  state = completeTask(step.state, wasmTask);
  state = restoreTask(state, wasmTask);
  state = enqueueTask(state, { ...blocker, usesWasm: true }, context);
  step = dequeueNextTask(state);
  assert.equal(step.task.path, blocker.path);
  assert.equal(step.task.usesWasm, true);
  assert.equal(dequeueNextTask(step.state).task, null);
});

test('queue: reprioritizes on anchor move, demotes off-screen thumbs to P3, and discards stale full tasks', () => {
  const orderedPaths = Array.from(
    { length: 20 },
    (_, index) => `p${index}.heic`,
  );
  const indexByPath = createPathIndex(orderedPaths);
  const initialContext = {
    anchorIndex: 2,
    direction: 1,
    visibleStart: 1,
    visibleEnd: 4,
    nearbyStart: 0,
    nearbyEnd: 6,
    indexByPath,
  };

  let state = createQueueState();
  state = enqueueTasks(
    state,
    [
      { path: 'p2.heic', kind: TASK_KINDS.FULL, usesWasm: true },
      { path: 'p3.heic', kind: TASK_KINDS.FULL, usesWasm: true },
      { path: 'p2.heic', kind: TASK_KINDS.THUMB, usesWasm: true },
      { path: 'p15.heic', kind: TASK_KINDS.THUMB, usesWasm: true },
    ],
    initialContext,
  );

  assert.equal(
    classifyTaskPriority(
      { path: 'p2.heic', kind: TASK_KINDS.FULL },
      initialContext,
    ),
    PRIORITIES.P0,
  );
  assert.equal(getPendingCount(state), 4);

  // Move anchor far forward to index 15.
  const movedContext = {
    anchorIndex: 15,
    direction: 1,
    visibleStart: 14,
    visibleEnd: 17,
    nearbyStart: 12,
    nearbyEnd: 19,
    indexByPath,
  };

  const reprioritized = reprioritizeQueue(state, movedContext);
  const pending = listPendingTasks(reprioritized);

  // Original state was not mutated.
  assert.equal(getPendingCount(state), 4);

  // Both stale full-decode tasks (p2, p3) were discarded; p2 thumb was demoted to P3; p15 promoted to P1.
  assert.deepEqual(
    pending.map((item) => [item.priority, item.kind, item.path]),
    [
      [PRIORITIES.P1, TASK_KINDS.THUMB, 'p15.heic'],
      [PRIORITIES.P3, TASK_KINDS.THUMB, 'p2.heic'],
    ],
  );
});

test('queue: reports out-of-range tasks as dropped but not duplicate tasks', () => {
  const context = {
    anchorIndex: 0,
    direction: 1,
    visibleStart: 0,
    visibleEnd: 1,
    indexByPath: createPathIndex(['a.heic', 'b.heic', 'c.heic']),
  };
  const queuedTask = {
    path: 'a.heic',
    kind: TASK_KINDS.FULL,
    usesWasm: true,
  };
  const outOfRangeTask = {
    path: 'c.heic',
    kind: TASK_KINDS.FULL,
    usesWasm: true,
  };
  const state = enqueueTasks(createQueueState(), [queuedTask], context);
  const result = enqueueTasksWithResult(
    state,
    [queuedTask, outOfRangeTask],
    context,
  );

  assert.equal(getPendingCount(result.state), 1);
  assert.deepEqual(
    result.dropped.map((task) => task.key),
    [createTaskKey('c.heic', TASK_KINDS.FULL)],
  );
});

test('queue: enforces HEIC concurrency cap, pool size limit, and task deduplication', () => {
  const orderedPaths = ['a.heic', 'b.heic', 'c.heic', 'd.jpg', 'e.jpg'];
  const context = {
    anchorIndex: 0,
    direction: 1,
    visibleStart: 0,
    visibleEnd: 5,
    indexByPath: createPathIndex(orderedPaths),
  };

  let state = createQueueState({ maxConcurrency: 4, maxHeicConcurrency: 2 });
  state = enqueueTasks(
    state,
    [
      { path: 'a.heic', kind: TASK_KINDS.FULL, usesWasm: true },
      { path: 'a.heic', kind: TASK_KINDS.FULL, usesWasm: true }, // duplicate in batch
      { path: 'a.heic', kind: TASK_KINDS.THUMB, usesWasm: true }, // different kind allowed
      { path: 'b.heic', kind: TASK_KINDS.THUMB, usesWasm: true },
      { path: 'c.heic', kind: TASK_KINDS.THUMB, usesWasm: true },
      { path: 'd.jpg', kind: TASK_KINDS.THUMB, usesWasm: false },
      { path: 'e.jpg', kind: TASK_KINDS.THUMB, usesWasm: false },
    ],
    context,
  );
  // Duplicate against pending key is ignored.
  state = enqueueTask(
    state,
    { path: 'a.heic', kind: TASK_KINDS.FULL, usesWasm: true },
    context,
  );
  assert.equal(getPendingCount(state), 6);

  // Dispatch 1: a.heic FULL (HEIC #1)
  let step = dequeueNextTask(state);
  assert.equal(step.task.key, createTaskKey('a.heic', TASK_KINDS.FULL));
  state = step.state;

  // Duplicate against running task is ignored.
  state = enqueueTask(
    state,
    { path: 'a.heic', kind: TASK_KINDS.FULL, usesWasm: true },
    context,
  );
  assert.equal(getPendingCount(state), 5);

  // Dispatch 2: a.heic THUMB (HEIC #2 -> HEIC cap reached)
  step = dequeueNextTask(state);
  assert.equal(step.task.key, createTaskKey('a.heic', TASK_KINDS.THUMB));
  state = step.state;
  assert.equal(state.runningHeicCount, 2);

  // Dispatch 3 & 4: HEIC cap skips b.heic/c.heic and runs non-HEIC d.jpg and e.jpg.
  step = dequeueNextTask(state);
  assert.equal(step.task.path, 'd.jpg');
  state = step.state;

  step = dequeueNextTask(state);
  assert.equal(step.task.path, 'e.jpg');
  state = step.state;
  assert.equal(state.running.size, 4);
  assert.equal(state.runningHeicCount, 2);

  // Pool full: nothing dequeued until a running task finishes.
  assert.equal(dequeueNextTask(state).task, null);

  // Completing a non-HEIC task frees a pool slot, but HEIC cap still blocks remaining HEIC tasks.
  state = completeTask(state, createTaskKey('d.jpg', TASK_KINDS.THUMB));
  assert.equal(dequeueNextTask(state).task, null);

  // Completing a HEIC task allows the next HEIC task to run.
  state = completeTask(state, createTaskKey('a.heic', TASK_KINDS.FULL));
  step = dequeueNextTask(state);
  assert.equal(step.task.path, 'b.heic');

  // Pool size cap blocks non-HEIC pending tasks when maxConcurrency is reached, then resumes on completion.
  const nonHeicPaths = ['n1.jpg', 'n2.jpg', 'n3.jpg'];
  const nonHeicContext = {
    anchorIndex: 0,
    direction: 1,
    visibleStart: 0,
    visibleEnd: 3,
    indexByPath: createPathIndex(nonHeicPaths),
  };
  let poolState = createQueueState({
    maxConcurrency: 2,
    maxHeicConcurrency: 2,
  });
  poolState = enqueueTasks(
    poolState,
    nonHeicPaths.map((path) => ({
      path,
      kind: TASK_KINDS.THUMB,
      usesWasm: false,
    })),
    nonHeicContext,
  );

  let poolStep = dequeueNextTask(poolState);
  assert.equal(poolStep.task.path, 'n1.jpg');
  poolState = poolStep.state;

  poolStep = dequeueNextTask(poolState);
  assert.equal(poolStep.task.path, 'n2.jpg');
  poolState = poolStep.state;

  assert.equal(poolState.running.size, 2);
  assert.equal(dequeueNextTask(poolState).task, null);

  poolState = completeTask(
    poolState,
    createTaskKey('n1.jpg', TASK_KINDS.THUMB),
  );
  poolStep = dequeueNextTask(poolState);
  assert.equal(poolStep.task.path, 'n3.jpg');
});

test('queue: records reprioritization elapsed time for 5,000 pending tasks', () => {
  const count = 5000;
  const orderedPaths = Array.from(
    { length: count },
    (_, index) => `day1/IMG_${index}.JPG`,
  );
  const indexByPath = createPathIndex(orderedPaths);
  const tasks = orderedPaths.map((path) => ({
    path,
    kind: TASK_KINDS.THUMB,
    usesWasm: false,
  }));

  const initialContext = {
    anchorIndex: 0,
    direction: 1,
    visibleStart: 0,
    visibleEnd: 20,
    indexByPath,
  };
  const movedContext = {
    anchorIndex: 2500,
    direction: -1,
    visibleStart: 2490,
    visibleEnd: 2510,
    indexByPath,
  };

  const state = enqueueTasks(createQueueState(), tasks, initialContext);
  const start = performance.now();
  const reprioritized = reprioritizeQueue(state, movedContext);
  const elapsedMs = performance.now() - start;

  assert.equal(getPendingCount(reprioritized), count);
  assert.equal(dequeueNextTask(reprioritized).task.path, 'day1/IMG_2500.JPG');
  console.log(
    `Queue reprioritization benchmark (5,000 tasks): ${elapsedMs.toFixed(2)}ms`,
  );
});

// ============================================================================
// core/status
// ============================================================================

test('status: exports all six save statuses and read-only reasons', () => {
  assert.deepEqual(SAVE_STATUSES, {
    SAVED_TO_FOLDER: 'saved-to-folder',
    SAVING: 'saving',
    SAVED_IN_BROWSER: 'saved-in-browser',
    PERMISSION_NEEDED: 'permission-needed',
    ERROR: 'error',
    READ_ONLY: 'read-only',
  });
  assert.deepEqual(READ_ONLY_REASONS, {
    FUTURE_VERSION: 'future-version',
    OTHER_TAB: 'other-tab',
  });
});

test('status: resolves read-only for each reason and prioritizes it over unexported counts', () => {
  assert.deepEqual(
    resolveSaveStatus({
      readOnlyReason: READ_ONLY_REASONS.FUTURE_VERSION,
      unexportedCount: 0,
    }),
    {
      status: SAVE_STATUSES.READ_ONLY,
      readOnlyReason: READ_ONLY_REASONS.FUTURE_VERSION,
      unexportedCount: 0,
      isWarning: false,
      needsLeaveConfirmation: false,
    },
  );

  assert.deepEqual(
    resolveSaveStatus({
      readOnlyReason: READ_ONLY_REASONS.OTHER_TAB,
      unexportedCount: 150,
    }),
    {
      status: SAVE_STATUSES.READ_ONLY,
      readOnlyReason: READ_ONLY_REASONS.OTHER_TAB,
      unexportedCount: 0,
      isWarning: false,
      needsLeaveConfirmation: false,
    },
  );

  assert.throws(() =>
    resolveSaveStatus({ readOnlyReason: 'unknown-reason', unexportedCount: 1 }),
  );
});

test('status: resolves saved-in-browser threshold and leave confirmation at 0, 1, 100, and 101', () => {
  assert.deepEqual(resolveSaveStatus({ unexportedCount: 0 }), {
    status: SAVE_STATUSES.SAVED_IN_BROWSER,
    readOnlyReason: null,
    unexportedCount: 0,
    isWarning: false,
    needsLeaveConfirmation: false,
  });

  assert.deepEqual(resolveSaveStatus({ unexportedCount: 1 }), {
    status: SAVE_STATUSES.SAVED_IN_BROWSER,
    readOnlyReason: null,
    unexportedCount: 1,
    isWarning: false,
    needsLeaveConfirmation: true,
  });

  assert.deepEqual(
    resolveSaveStatus({ unexportedCount: UNEXPORTED_WARNING_THRESHOLD }),
    {
      status: SAVE_STATUSES.SAVED_IN_BROWSER,
      readOnlyReason: null,
      unexportedCount: 100,
      isWarning: false,
      needsLeaveConfirmation: true,
    },
  );

  assert.deepEqual(
    resolveSaveStatus({ unexportedCount: UNEXPORTED_WARNING_THRESHOLD + 1 }),
    {
      status: SAVE_STATUSES.SAVED_IN_BROWSER,
      readOnlyReason: null,
      unexportedCount: 101,
      isWarning: true,
      needsLeaveConfirmation: true,
    },
  );
});

test('status: resolves all folder-handle statuses, priority order, and leave confirmation rules', () => {
  // saved-to-folder: clean handle session with write permission.
  assert.deepEqual(
    resolveSaveStatus({
      hasDirectoryHandle: true,
      hasWritePermission: true,
      pendingCount: 0,
      isWriting: false,
      unexportedCount: 250,
    }),
    {
      status: SAVE_STATUSES.SAVED_TO_FOLDER,
      readOnlyReason: null,
      unexportedCount: 0,
      isWarning: false,
      needsLeaveConfirmation: false,
    },
  );

  // saving: always needs leave confirmation (both when pending > 0 and when actively writing).
  assert.deepEqual(
    resolveSaveStatus({
      hasDirectoryHandle: true,
      hasWritePermission: true,
      pendingCount: 2,
      isWriting: false,
    }),
    {
      status: SAVE_STATUSES.SAVING,
      readOnlyReason: null,
      unexportedCount: 0,
      isWarning: false,
      needsLeaveConfirmation: true,
    },
  );
  assert.deepEqual(
    resolveSaveStatus({
      hasDirectoryHandle: true,
      hasWritePermission: true,
      pendingCount: 0,
      isWriting: true,
    }),
    {
      status: SAVE_STATUSES.SAVING,
      readOnlyReason: null,
      unexportedCount: 0,
      isWarning: false,
      needsLeaveConfirmation: true,
    },
  );

  // permission-needed: leave confirmation only when pendingCount >= 1; no >100 warning.
  assert.deepEqual(
    resolveSaveStatus({
      hasDirectoryHandle: true,
      hasWritePermission: false,
      pendingCount: 0,
      unexportedCount: 200,
    }),
    {
      status: SAVE_STATUSES.PERMISSION_NEEDED,
      readOnlyReason: null,
      unexportedCount: 0,
      isWarning: false,
      needsLeaveConfirmation: false,
    },
  );
  assert.deepEqual(
    resolveSaveStatus({
      hasDirectoryHandle: true,
      hasWritePermission: false,
      hasWriteError: true,
      isWriting: true,
      pendingCount: 150,
    }),
    {
      status: SAVE_STATUSES.PERMISSION_NEEDED,
      readOnlyReason: null,
      unexportedCount: 0,
      isWarning: false,
      needsLeaveConfirmation: true,
    },
  );

  // error: beats saving; leave confirmation only when pendingCount >= 1; no >100 warning.
  assert.deepEqual(
    resolveSaveStatus({
      hasDirectoryHandle: true,
      hasWritePermission: true,
      hasWriteError: true,
      isWriting: true,
      pendingCount: 0,
    }),
    {
      status: SAVE_STATUSES.ERROR,
      readOnlyReason: null,
      unexportedCount: 0,
      isWarning: false,
      needsLeaveConfirmation: false,
    },
  );
  assert.deepEqual(
    resolveSaveStatus({
      hasDirectoryHandle: true,
      hasWritePermission: true,
      hasWriteError: true,
      isWriting: false,
      pendingCount: 120,
    }),
    {
      status: SAVE_STATUSES.ERROR,
      readOnlyReason: null,
      unexportedCount: 0,
      isWarning: false,
      needsLeaveConfirmation: true,
    },
  );

  // read-only always takes top priority over folder-handle states.
  assert.deepEqual(
    resolveSaveStatus({
      readOnlyReason: READ_ONLY_REASONS.OTHER_TAB,
      hasDirectoryHandle: true,
      hasWritePermission: false,
      hasWriteError: true,
      isWriting: true,
      pendingCount: 10,
    }),
    {
      status: SAVE_STATUSES.READ_ONLY,
      readOnlyReason: READ_ONLY_REASONS.OTHER_TAB,
      unexportedCount: 0,
      isWarning: false,
      needsLeaveConfirmation: false,
    },
  );
});

// ============================================================================
// core/session
// ============================================================================

test('session: applyPhotoUpdate follows empty omission, no-op preservation, and cleared rating retention', () => {
  const base = createEmptyRecord({
    albumId: 'album-edit',
    rootName: 'Trip',
    savedAt: '2026-12-23T01:00:00.000Z',
  });
  const photo = {
    relPath: 'day1/IMG_0001.JPG',
    size: 1200,
    lastModified: 1766400000000,
  };

  // Unrecorded photo with empty rating and note is not added.
  const emptyResult = applyPhotoUpdate(
    base,
    photo,
    { rating: null, note: '' },
    '2026-12-23T01:01:00.000Z',
  );
  assert.equal(emptyResult.changed, false);
  assert.equal(emptyResult.entry, null);
  assert.deepEqual(emptyResult.record.photos, {});
  assert.equal(emptyResult.record.savedAt, '2026-12-23T01:00:00.000Z');

  // Setting a rating creates the entry without mutating input.
  const rated = applyPhotoUpdate(
    base,
    photo,
    { rating: 4 },
    '2026-12-23T01:02:00.000Z',
  );
  assert.equal(rated.changed, true);
  assert.deepEqual(base.photos, {});
  assert.deepEqual(rated.record.photos['day1/IMG_0001.JPG'], {
    rating: 4,
    note: '',
    size: 1200,
    lastModified: 1766400000000,
    updatedAt: '2026-12-23T01:02:00.000Z',
  });
  assert.equal(rated.record.savedAt, '2026-12-23T01:00:00.000Z');

  // Re-applying the same rating does not touch updatedAt or savedAt.
  const sameRating = applyPhotoUpdate(
    rated.record,
    photo,
    { rating: 4 },
    '2026-12-23T01:03:00.000Z',
  );
  assert.equal(sameRating.changed, false);
  assert.equal(
    sameRating.record.photos['day1/IMG_0001.JPG'].updatedAt,
    '2026-12-23T01:02:00.000Z',
  );
  assert.equal(sameRating.record.savedAt, '2026-12-23T01:00:00.000Z');

  // Updating note keeps existing rating and updates timestamp without changing savedAt.
  const noted = applyPhotoUpdate(
    rated.record,
    photo,
    { note: 'good light' },
    '2026-12-23T01:04:00.000Z',
  );
  assert.equal(noted.changed, true);
  assert.equal(noted.record.photos['day1/IMG_0001.JPG'].rating, 4);
  assert.equal(noted.record.photos['day1/IMG_0001.JPG'].note, 'good light');
  assert.equal(
    noted.record.photos['day1/IMG_0001.JPG'].updatedAt,
    '2026-12-23T01:04:00.000Z',
  );
  assert.equal(noted.record.savedAt, '2026-12-23T01:00:00.000Z');

  // Clearing rating and note on a previously recorded photo retains the tombstone entry without changing savedAt.
  const cleared = applyPhotoUpdate(
    noted.record,
    photo,
    { rating: null, note: '' },
    '2026-12-23T01:05:00.000Z',
  );
  assert.equal(cleared.changed, true);
  assert.deepEqual(cleared.record.photos['day1/IMG_0001.JPG'], {
    rating: null,
    note: '',
    size: 1200,
    lastModified: 1766400000000,
    updatedAt: '2026-12-23T01:05:00.000Z',
  });
  assert.equal(cleared.record.savedAt, '2026-12-23T01:00:00.000Z');
});

test('session: resolves album identification in strict priority order', () => {
  const scannedPhotos = Array.from({ length: 10 }, (_, index) => ({
    relPath: `day1/IMG_${index}.JPG`,
    size: 1000 + index,
  }));

  const storedAuto = {
    albumId: 'album-auto',
    photoList: scannedPhotos.slice(0, 9),
    record: makeRecord({ albumId: 'album-auto', rootName: 'AutoFolder' }),
    updatedAt: '2026-12-23T02:00:00.000Z',
  };
  const storedCandidate = {
    albumId: 'album-candidate',
    photoList: scannedPhotos.slice(0, 4),
    record: makeRecord({
      albumId: 'album-candidate',
      rootName: 'CandidateFolder',
    }),
    updatedAt: '2026-12-23T03:00:00.000Z',
  };

  // 1. Sidecar wins over provisional map and stored albums.
  const fromSidecar = resolveAlbumIdentification({
    sidecarRecord: makeRecord({ albumId: 'album-sidecar' }),
    provisionalAlbumId: 'album-provisional',
    scannedPhotos,
    storedAlbums: [storedAuto, storedCandidate],
  });
  assert.equal(fromSidecar.decision, 'resolved');
  assert.equal(fromSidecar.source, 'sidecar');
  assert.equal(fromSidecar.albumId, 'album-sidecar');

  // 2. Provisional key mapping wins over stored album matching.
  const fromProvisional = resolveAlbumIdentification({
    sidecarRecord: null,
    provisionalAlbumId: 'album-provisional',
    scannedPhotos,
    storedAlbums: [storedAuto, storedCandidate],
  });
  assert.equal(fromProvisional.decision, 'resolved');
  assert.equal(fromProvisional.source, 'provisional-map');
  assert.equal(fromProvisional.albumId, 'album-provisional');

  // 3. Auto match (>= 80%) wins over candidate match.
  const fromAuto = resolveAlbumIdentification({
    sidecarRecord: null,
    provisionalAlbumId: null,
    scannedPhotos,
    storedAlbums: [storedCandidate, storedAuto],
  });
  assert.equal(fromAuto.decision, 'resolved');
  assert.equal(fromAuto.source, 'match-auto');
  assert.equal(fromAuto.albumId, 'album-auto');

  // 4. Candidate match (< 80%, >= 1) requests confirmation.
  const fromCandidate = resolveAlbumIdentification({
    sidecarRecord: null,
    provisionalAlbumId: null,
    scannedPhotos,
    storedAlbums: [storedCandidate],
  });
  assert.equal(fromCandidate.decision, 'confirm-candidate');
  assert.equal(fromCandidate.source, 'match-candidate');
  assert.equal(fromCandidate.album.albumId, 'album-candidate');
  assert.equal(fromCandidate.match.matchedCount, 4);

  // 5. No matches yields new album.
  const fromNew = resolveAlbumIdentification({
    sidecarRecord: null,
    provisionalAlbumId: null,
    scannedPhotos: [{ relPath: 'other/A.JPG', size: 999 }],
    storedAlbums: [storedAuto, storedCandidate],
  });
  assert.equal(fromNew.decision, 'new');
  assert.equal(fromNew.source, 'new');
  assert.equal(fromNew.albumId, null);

  // Best candidate tie-breaking prefers higher ratio then matchedCount then recency.
  const olderCandidate = {
    albumId: 'album-older',
    photoList: scannedPhotos.slice(0, 3),
    updatedAt: '2026-12-22T01:00:00.000Z',
  };
  const newerCandidate = {
    albumId: 'album-newer',
    photoList: scannedPhotos.slice(0, 3),
    updatedAt: '2026-12-23T01:00:00.000Z',
  };
  const bestTie = selectBestAlbumMatch(scannedPhotos, [
    olderCandidate,
    newerCandidate,
  ]);
  assert.equal(bestTie.album.albumId, 'album-newer');
});

test('session: selectBestAlbumMatch ranks auto over candidate, then ratio, matched count, and recency', () => {
  const scannedPhotos = Array.from({ length: 10 }, (_, index) => ({
    relPath: `day1/IMG_${index}.JPG`,
    size: 1000 + index,
  }));
  const makeExtras = (count, prefix) =>
    Array.from({ length: count }, (_, index) => ({
      relPath: `${prefix}/EXTRA_${index}.JPG`,
      size: 9000 + index,
    }));

  // 1. Auto beats candidate even when candidate has more matched photos and a newer timestamp.
  const autoMatch = {
    albumId: 'album-auto',
    photoList: scannedPhotos.slice(0, 8),
    updatedAt: '2026-12-20T00:00:00.000Z',
  };
  const candidateMoreMatches = {
    albumId: 'album-candidate-9-of-12',
    photoList: [...scannedPhotos.slice(0, 9), ...makeExtras(3, 'c1')],
    updatedAt: '2026-12-23T00:00:00.000Z',
  };
  assert.equal(
    selectBestAlbumMatch(scannedPhotos, [candidateMoreMatches, autoMatch]).album
      .albumId,
    'album-auto',
  );
  assert.equal(
    selectBestAlbumMatch(scannedPhotos, [autoMatch, candidateMoreMatches]).album
      .albumId,
    'album-auto',
  );

  // 2. Within the same tier, higher ratio beats higher matched count and newer timestamp.
  const higherRatio = {
    albumId: 'album-ratio-60',
    photoList: scannedPhotos.slice(0, 6),
    updatedAt: '2026-12-20T00:00:00.000Z',
  };
  const lowerRatioMoreMatches = {
    albumId: 'album-ratio-50-count-7',
    photoList: [...scannedPhotos.slice(0, 7), ...makeExtras(7, 'c2')],
    updatedAt: '2026-12-23T00:00:00.000Z',
  };
  assert.equal(
    selectBestAlbumMatch(scannedPhotos, [lowerRatioMoreMatches, higherRatio])
      .album.albumId,
    'album-ratio-60',
  );
  assert.equal(
    selectBestAlbumMatch(scannedPhotos, [higherRatio, lowerRatioMoreMatches])
      .album.albumId,
    'album-ratio-60',
  );

  // 3. On equal tier and ratio (5/10 === 6/12 === 0.5), higher matched count beats newer timestamp.
  const fewerMatchesNewer = {
    albumId: 'album-ratio-50-count-5',
    photoList: scannedPhotos.slice(0, 5),
    updatedAt: '2026-12-23T00:00:00.000Z',
  };
  const moreMatchesOlder = {
    albumId: 'album-ratio-50-count-6',
    photoList: [...scannedPhotos.slice(0, 6), ...makeExtras(6, 'c3')],
    updatedAt: '2026-12-20T00:00:00.000Z',
  };
  assert.equal(
    selectBestAlbumMatch(scannedPhotos, [fewerMatchesNewer, moreMatchesOlder])
      .album.albumId,
    'album-ratio-50-count-6',
  );
  assert.equal(
    selectBestAlbumMatch(scannedPhotos, [moreMatchesOlder, fewerMatchesNewer])
      .album.albumId,
    'album-ratio-50-count-6',
  );

  // 4. On equal tier, ratio, and matched count, more recent timestamp wins.
  const older = {
    albumId: 'album-older',
    photoList: scannedPhotos.slice(0, 4),
    updatedAt: '2026-12-21T00:00:00.000Z',
  };
  const newer = {
    albumId: 'album-newer',
    photoList: scannedPhotos.slice(0, 4),
    updatedAt: '2026-12-22T00:00:00.000Z',
  };
  assert.equal(
    selectBestAlbumMatch(scannedPhotos, [older, newer]).album.albumId,
    'album-newer',
  );
  assert.equal(
    selectBestAlbumMatch(scannedPhotos, [newer, older]).album.albumId,
    'album-newer',
  );
});

test('session: resolves baseline timestamps, initial position, counts, and export payload', () => {
  assert.equal(getLatestTimestamp(null, undefined), null);
  assert.equal(
    getLatestTimestamp('2026-12-23T01:00:00.000Z', '2026-12-23T02:00:00.000Z'),
    '2026-12-23T02:00:00.000Z',
  );
  assert.equal(
    getLatestTimestamp('2026-12-23T03:00:00.000Z', '2026-12-23T02:00:00.000Z'),
    '2026-12-23T03:00:00.000Z',
  );

  const photos = [
    { relPath: 'day1/IMG_1.JPG' },
    { relPath: 'day1/사진_2.JPG'.normalize('NFC') },
    { relPath: 'day1/IMG_3.JPG' },
  ];

  assert.deepEqual(
    resolveInitialPhotoIndex(photos, {
      browserLastPath: 'day1/사진_2.JPG'.normalize('NFD'),
      recordLastPath: 'day1/IMG_3.JPG',
    }),
    {
      index: 1,
      resumedFromLastPath: true,
      matchedPath: 'day1/사진_2.JPG'.normalize('NFC'),
    },
  );

  assert.deepEqual(
    resolveInitialPhotoIndex(photos, {
      browserLastPath: 'day1/MISSING.JPG',
      recordLastPath: 'day1/IMG_3.JPG',
    }),
    {
      index: 2,
      resumedFromLastPath: true,
      matchedPath: 'day1/IMG_3.JPG',
    },
  );

  assert.deepEqual(
    resolveInitialPhotoIndex(photos, {
      browserLastPath: 'day1/MISSING.JPG',
      recordLastPath: 'day1/ALSO_MISSING.JPG',
    }),
    {
      index: 0,
      resumedFromLastPath: false,
      matchedPath: 'day1/IMG_1.JPG',
    },
  );

  const rec = makeRecord({
    photos: {
      'day1/IMG_1.JPG': makePhotoEntry({ rating: 5 }),
      'day1/IMG_3.JPG': makePhotoEntry({ rating: null, note: 'cleared' }),
    },
    orphans: {
      'day0/OLD.JPG': makePhotoEntry({ rating: 2 }),
    },
  });
  assert.equal(countRatedEntries(rec), 1);
  assert.equal(countStoredEntries(rec), 3);
  assert.equal(findFirstUnratedIndex(photos, rec), 1);

  const exported = prepareExportRecord(rec, {
    currentPath: 'day1/IMG_3.JPG',
    nowIso: '2026-12-23T05:00:00.000Z',
  });
  assert.equal(exported.savedAt, '2026-12-23T05:00:00.000Z');
  assert.deepEqual(exported.session, { lastPath: 'day1/IMG_3.JPG' });
  assert.equal(rec.savedAt, '2026-12-23T03:00:00.000Z');

  const future = { ...rec, version: SCHEMA_VERSION + 1 };
  assert.equal(
    prepareExportRecord(future, {
      currentPath: 'day1/IMG_3.JPG',
      nowIso: '2026-12-23T05:00:00.000Z',
    }),
    future,
  );
});

test('session: computes folder write delay with 1.5s debounce and 10s max wait bounds', () => {
  assert.equal(SIDECAR_WRITE_DEBOUNCE_MS, 1500);
  assert.equal(SIDECAR_WRITE_MAX_WAIT_MS, 10000);

  assert.equal(computeSidecarWriteDelayMs(0), 1500);
  assert.equal(computeSidecarWriteDelayMs(-250), 1500);
  assert.equal(computeSidecarWriteDelayMs(4000), 1500);
  assert.equal(computeSidecarWriteDelayMs(8500), 1500);
  assert.equal(computeSidecarWriteDelayMs(9000), 1000);
  assert.equal(computeSidecarWriteDelayMs(9750), 250);
  assert.equal(computeSidecarWriteDelayMs(10000), 0);
  assert.equal(computeSidecarWriteDelayMs(12500), 0);
});

test('session: picks pending-only record entries and keeps entries modified again during write', () => {
  const nfcPath = '여행/사진_1.JPG'.normalize('NFC');
  const nfdPath = '여행/사진_1.JPG'.normalize('NFD');
  const fullRecord = makeRecord({
    photos: {
      [nfcPath]: makePhotoEntry({
        rating: 5,
        updatedAt: '2026-12-23T04:00:00.000Z',
      }),
      'day1/STAY.JPG': makePhotoEntry({
        rating: 3,
        updatedAt: '2026-12-23T04:01:00.000Z',
      }),
      'day1/CLEAN.JPG': makePhotoEntry({
        rating: 2,
        updatedAt: '2026-12-23T04:02:00.000Z',
      }),
    },
    orphans: {
      'day0/ORPHAN.JPG': makePhotoEntry({
        rating: 4,
        updatedAt: '2026-12-23T04:03:00.000Z',
      }),
    },
  });

  const snapshotBefore = JSON.stringify(fullRecord);
  const pendingSubset = pickPendingRecord(fullRecord, [
    nfdPath,
    'day1/STAY.JPG',
    'day0/ORPHAN.JPG',
    'day1/MISSING.JPG',
  ]);

  assert.equal(JSON.stringify(fullRecord), snapshotBefore);
  assert.equal(validateRecord(pendingSubset).valid, true);
  assert.deepEqual(Object.keys(pendingSubset.photos), [
    'day1/STAY.JPG',
    nfcPath,
  ]);
  assert.deepEqual(Object.keys(pendingSubset.orphans), ['day0/ORPHAN.JPG']);

  const emptyPending = pickPendingRecord(fullRecord, []);
  assert.equal(validateRecord(emptyPending).valid, true);
  assert.deepEqual(emptyPending.photos, {});
  assert.deepEqual(emptyPending.orphans, {});

  // Snapshot versions when write begins.
  const writtenVersions = capturePendingVersions(fullRecord, [
    nfdPath,
    'day1/STAY.JPG',
    'day0/ORPHAN.JPG',
  ]);
  assert.deepEqual(writtenVersions, {
    [nfcPath]: '2026-12-23T04:00:00.000Z',
    'day1/STAY.JPG': '2026-12-23T04:01:00.000Z',
    'day0/ORPHAN.JPG': '2026-12-23T04:03:00.000Z',
  });

  // While writing, user edits STAY.JPG again; only unchanged paths can be cleared.
  const modifiedDuringWrite = makeRecord({
    photos: {
      ...fullRecord.photos,
      'day1/STAY.JPG': makePhotoEntry({
        rating: 5,
        note: 'updated mid-write',
        updatedAt: '2026-12-23T04:05:00.000Z',
      }),
    },
    orphans: fullRecord.orphans,
  });

  const confirmed = selectConfirmedPendingPaths(
    writtenVersions,
    modifiedDuringWrite,
  );
  assert.deepEqual(confirmed, ['day0/ORPHAN.JPG', nfcPath]);
});

// ============================================================================
// Stage 5: core/keys (thumbnail cache key), core/thumbnails, core/viewport, core/keymap
// ============================================================================

test('keys: detects HEIC paths, extracts normalized folder paths, and builds D30 thumbnail cache keys and album key ranges', () => {
  assert.equal(isHeicPath('day1/IMG_0001.HEIC'), true);
  assert.equal(isHeicPath('day1/IMG_0002.heif'), true);
  assert.equal(isHeicPath('day1/IMG_0003.JPG'), false);
  assert.equal(isHeicPath('README'), false);

  const nfcPath = '여행/광장/IMG_1.JPG'.normalize('NFC');
  const nfdPath = '여행/광장/IMG_1.JPG'.normalize('NFD');
  assert.equal(getFolderPath('IMG_0001.JPG'), '');
  assert.equal(getFolderPath('day1\\sub\\IMG_0001.JPG'), 'day1/sub');
  assert.equal(getFolderPath(nfdPath), '여행/광장'.normalize('NFC'));

  const keyNfc = createThumbnailCacheKey({
    albumId: 'album-1',
    relPath: nfcPath,
    size: 12345,
    lastModified: 1766400000000,
  });
  const keyNfd = createThumbnailCacheKey({
    albumId: 'album-1',
    relPath: nfdPath,
    size: 12345,
    lastModified: 1766400000000,
  });
  assert.equal(keyNfc, keyNfd);

  // Changing any of the 4 D30 fields produces a distinct cache key.
  assert.notEqual(
    keyNfc,
    createThumbnailCacheKey({
      albumId: 'album-2',
      relPath: nfcPath,
      size: 12345,
      lastModified: 1766400000000,
    }),
  );
  assert.notEqual(
    keyNfc,
    createThumbnailCacheKey({
      albumId: 'album-1',
      relPath: '여행/광장/IMG_2.JPG',
      size: 12345,
      lastModified: 1766400000000,
    }),
  );
  assert.notEqual(
    keyNfc,
    createThumbnailCacheKey({
      albumId: 'album-1',
      relPath: nfcPath,
      size: 12346,
      lastModified: 1766400000000,
    }),
  );
  assert.notEqual(
    keyNfc,
    createThumbnailCacheKey({
      albumId: 'album-1',
      relPath: nfcPath,
      size: 12345,
      lastModified: 1766400000001,
    }),
  );

  // Album range bounds include all keys of the album and exclude prefix-similar album IDs.
  const range = getThumbnailAlbumKeyRange('album');
  const ownKey = createThumbnailCacheKey({
    albumId: 'album',
    relPath: 'day1/IMG_1.JPG',
    size: 100,
    lastModified: 1000,
  });
  const siblingPrefixKey = createThumbnailCacheKey({
    albumId: 'album-2',
    relPath: 'day1/IMG_1.JPG',
    size: 100,
    lastModified: 1000,
  });
  assert.equal(ownKey >= range.lower && ownKey < range.upper, true);
  assert.equal(
    siblingPrefixKey >= range.lower && siblingPrefixKey < range.upper,
    false,
  );

  assert.throws(() =>
    createThumbnailCacheKey({
      albumId: '',
      relPath: 'a.jpg',
      size: 100,
      lastModified: 1000,
    }),
  );
});

test('thumbnails: computes 320px long-edge dimensions without upscaling small photos', () => {
  assert.equal(THUMBNAIL_MAX_EDGE, 320);
  assert.equal(THUMBNAIL_JPEG_QUALITY, 0.7);

  assert.deepEqual(computeThumbnailDimensions(4000, 3000), {
    width: 320,
    height: 240,
    resized: true,
  });
  assert.deepEqual(computeThumbnailDimensions(3000, 4000), {
    width: 240,
    height: 320,
    resized: true,
  });
  assert.deepEqual(computeThumbnailDimensions(1000, 1000), {
    width: 320,
    height: 320,
    resized: true,
  });

  // Images with long edge <= 320 are never upscaled.
  assert.deepEqual(computeThumbnailDimensions(320, 200), {
    width: 320,
    height: 200,
    resized: false,
  });
  assert.deepEqual(computeThumbnailDimensions(180, 240), {
    width: 180,
    height: 240,
    resized: false,
  });
  assert.deepEqual(computeThumbnailDimensions(0, 240), {
    width: 0,
    height: 0,
    resized: false,
  });
});

test('thumbnails: evicts least-recently-used Object URLs over limit while preserving visible tiles', () => {
  const ordered = ['a', 'b', 'c', 'd', 'e'];

  // At or below limit -> nothing evicted.
  assert.deepEqual(
    selectObjectUrlsToEvict({
      orderedKeys: ordered,
      limit: 5,
      protectedKeys: new Set(['a']),
    }),
    [],
  );

  // Over limit by 2 -> skips visible keys 'a' and 'c', evicts 'b' and 'd'.
  assert.deepEqual(
    selectObjectUrlsToEvict({
      orderedKeys: ordered,
      limit: 3,
      protectedKeys: new Set(['a', 'c']),
    }),
    ['b', 'd'],
  );

  // When all keys are visible, nothing is evicted.
  assert.deepEqual(
    selectObjectUrlsToEvict({
      orderedKeys: ['a', 'b', 'c'],
      limit: 1,
      protectedKeys: new Set(['a', 'b', 'c']),
    }),
    [],
  );
});

test('thumbnails: summarizes progress as generated + cached + failed against total and hides when complete', () => {
  assert.deepEqual(
    summarizeThumbnailProgress({
      total: 2876,
      generated: 500,
      cached: 700,
      failed: 4,
    }),
    {
      total: 2876,
      generated: 500,
      cached: 700,
      failed: 4,
      completed: 1204,
      remaining: 1672,
      isComplete: false,
      shouldShow: true,
    },
  );

  assert.deepEqual(
    summarizeThumbnailProgress({
      total: 100,
      generated: 40,
      cached: 55,
      failed: 5,
    }),
    {
      total: 100,
      generated: 40,
      cached: 55,
      failed: 5,
      completed: 100,
      remaining: 0,
      isComplete: true,
      shouldShow: false,
    },
  );

  assert.deepEqual(
    summarizeThumbnailProgress({
      total: 0,
      generated: 0,
      cached: 0,
      failed: 0,
    }),
    {
      total: 0,
      generated: 0,
      cached: 0,
      failed: 0,
      completed: 0,
      remaining: 0,
      isComplete: true,
      shouldShow: false,
    },
  );
});

test('thumbnails: estimates remaining WASM work from recent completed samples and active concurrency without jitter', () => {
  assert.equal(
    estimateWasmRemainingSeconds({
      completedDurationsMs: [900],
      remaining: 20,
    }),
    null,
  );
  assert.equal(
    estimateWasmRemainingSeconds({
      completedDurationsMs: [900, 1100, 1000],
      remaining: 75,
      concurrency: 2,
    }),
    30,
  );
  assert.equal(
    estimateWasmRemainingSeconds({
      completedDurationsMs: [1000, 1000],
      remaining: 136,
      previousEstimateSeconds: 120,
    }),
    120,
  );
  assert.equal(
    estimateWasmRemainingSeconds({
      completedDurationsMs: [1000, 1000],
      remaining: 134,
      previousEstimateSeconds: 120,
    }),
    120,
  );
  assert.equal(
    estimateWasmRemainingSeconds({
      completedDurationsMs: [1000, 1000],
      remaining: 151,
      previousEstimateSeconds: 120,
    }),
    150,
  );
  assert.equal(
    estimateWasmRemainingSeconds({
      completedDurationsMs: [1000, 1000],
      remaining: 119,
      previousEstimateSeconds: 150,
    }),
    120,
  );
  assert.equal(
    estimateWasmRemainingSeconds({
      completedDurationsMs: [1000, 1000],
      remaining: 136,
    }),
    150,
  );
  assert.equal(
    estimateWasmRemainingSeconds({
      completedDurationsMs: [1000, 1000],
      remaining: 0,
    }),
    null,
  );
  assert.equal(
    estimateWasmRemainingSeconds({
      completedDurationsMs: [1500, 1500],
      remaining: 3000,
      concurrency: 2,
    }),
    2250,
  );
  assert.equal(
    estimateWasmRemainingSeconds({
      completedDurationsMs: [1500, 1500],
      remaining: 3000,
      concurrency: 2,
      decoderAvailable: false,
    }),
    null,
  );
});

test('viewport: navigates grid rows vertically staying in place out of bounds and selects first visible row folder', () => {
  // 10 photos in 4 columns: row 0 (0..3), row 1 (4..7), row 2 (8..9)
  assert.equal(
    getGridVerticalTargetIndex({
      currentIndex: 1,
      columns: 4,
      totalCount: 10,
      deltaRows: 1,
    }),
    5,
  );
  assert.equal(
    getGridVerticalTargetIndex({
      currentIndex: 5,
      columns: 4,
      totalCount: 10,
      deltaRows: 1,
    }),
    9,
  );
  // Out of bounds below partial last row -> stay in place.
  assert.equal(
    getGridVerticalTargetIndex({
      currentIndex: 6,
      columns: 4,
      totalCount: 10,
      deltaRows: 1,
    }),
    6,
  );
  // Out of bounds above first row -> stay in place.
  assert.equal(
    getGridVerticalTargetIndex({
      currentIndex: 2,
      columns: 4,
      totalCount: 10,
      deltaRows: -1,
    }),
    2,
  );
  assert.equal(
    getGridVerticalTargetIndex({
      currentIndex: 8,
      columns: 4,
      totalCount: 10,
      deltaRows: -1,
    }),
    4,
  );
  assert.equal(
    getGridVerticalTargetIndex({
      currentIndex: 0,
      columns: 4,
      totalCount: 0,
      deltaRows: 1,
    }),
    -1,
  );

  const photos = [
    { relPath: 'root_1.jpg' },
    { relPath: 'root_2.jpg' },
    { relPath: 'day1/IMG_1.JPG' },
    { relPath: 'day1/IMG_2.JPG' },
    { relPath: 'day2/sub/IMG_3.JPG' },
  ];

  assert.equal(
    getGridFirstVisibleFolder({ photos, visibleStartRow: 0, columns: 2 }),
    '',
  );
  assert.equal(
    getGridFirstVisibleFolder({ photos, visibleStartRow: 1, columns: 2 }),
    'day1',
  );
  assert.equal(
    getGridFirstVisibleFolder({ photos, visibleStartRow: 2, columns: 2 }),
    'day2/sub',
  );
  assert.equal(
    getGridFirstVisibleFolder({ photos: [], visibleStartRow: 0, columns: 2 }),
    null,
  );

  assert.equal(hasFolderBoundaryBefore(photos, 0), false);
  assert.equal(hasFolderBoundaryBefore(photos, 1), false);
  assert.equal(hasFolderBoundaryBefore(photos, 2), true);
  assert.equal(hasFolderBoundaryBefore(photos, 3), false);
  assert.equal(hasFolderBoundaryBefore(photos, 4), true);
});

test('keymap: maps ArrowUp and ArrowDown to grid row navigation only in grid view', () => {
  assert.equal(
    resolveKeyAction({ code: 'ArrowUp', key: 'ArrowUp' }, { view: VIEWS.GRID }),
    ACTIONS.GRID_PREV_ROW,
  );
  assert.equal(
    resolveKeyAction(
      { code: 'ArrowDown', key: 'ArrowDown' },
      { view: VIEWS.GRID },
    ),
    ACTIONS.GRID_NEXT_ROW,
  );
  assert.equal(
    resolveKeyAction(
      { code: 'ArrowDown', key: 'ArrowDown' },
      { view: VIEWS.GRID, singleKeyDisabled: true },
    ),
    ACTIONS.GRID_NEXT_ROW,
  );
  assert.equal(
    resolveKeyAction(
      { code: 'ArrowUp', key: 'ArrowUp' },
      { view: VIEWS.SINGLE },
    ),
    null,
  );
  assert.equal(
    resolveKeyAction(
      { code: 'ArrowUp', key: 'ArrowUp', shiftKey: true },
      { view: VIEWS.GRID },
    ),
    ACTIONS.PAN_UP,
  );
});

// ============================================================================
// Runner
// ============================================================================

let passed = 0;
let failed = 0;

for (const testCase of cases) {
  try {
    await testCase.fn();
    passed += 1;
  } catch (error) {
    failed += 1;
    console.error(`FAIL: ${testCase.name}`);
    console.error(error);
  }
}

if (failed > 0) {
  console.error(
    `Photo review core tests failed (${failed} failed, ${passed} passed).`,
  );
  process.exitCode = 1;
} else {
  console.log(`Photo review core tests passed (${passed} cases).`);
}
