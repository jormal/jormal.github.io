import { createThumbnailCacheKey, isHeicPath } from './core/keys.js';
import {
  MAX_CONCURRENT_HEIC,
  TASK_KINDS,
  createPathIndex,
} from './core/queue.js';
import {
  selectObjectUrlsToEvict,
  summarizeThumbnailProgress,
  estimateWasmRemainingSeconds,
} from './core/thumbnails.js';
import {
  MIN_OBJECT_URL_LIMIT,
  calculateObjectUrlLimit,
} from './core/viewport.js';
import {
  getCachedThumbnailKeys,
  getThumbnailRecord,
  putThumbnailBlob,
} from './io/store.js';

const REPRIORITIZE_DEBOUNCE_MS = 100;

const DEFAULT_PRIORITY_CONTEXT = Object.freeze({
  anchorIndex: 0,
  direction: 1,
  visibleStart: 0,
  visibleEnd: 1,
});

function createThumbnailTask(path) {
  return {
    path,
    kind: TASK_KINDS.THUMB,
    isHeicFile: isHeicPath(path),
    usesWasm: false,
  };
}

function createPriorityContext(
  { anchorIndex, direction, visibleStart, visibleEnd } = {},
  indexByPath = new Map(),
  fallback = DEFAULT_PRIORITY_CONTEXT,
) {
  return {
    anchorIndex: Number.isInteger(anchorIndex)
      ? anchorIndex
      : fallback.anchorIndex,
    direction:
      direction === -1 || direction === 1 ? direction : fallback.direction,
    visibleStart: Number.isInteger(visibleStart)
      ? visibleStart
      : fallback.visibleStart,
    visibleEnd: Number.isInteger(visibleEnd) ? visibleEnd : fallback.visibleEnd,
    indexByPath,
  };
}

export function createThumbnailController({
  onThumbnailUpdated,
  onProgressChange,
  workerPool: pool,
} = {}) {
  let sessionToken = 0;
  let albumId = null;
  let totalPhotos = 0;
  let photoByPath = new Map();
  let cacheKeyByPath = new Map();
  let pathIndex = new Map();

  let cachedPaths = new Set();
  let generatedPaths = new Set();
  let failedPaths = new Set();

  // Map preserves insertion order so touching a key maintains LRU order.
  let objectUrls = new Map();
  let inFlightWrites = new Map();
  let sourceDimensions = new Map();
  let loadingFromCache = new Set();

  let visiblePaths = new Set();
  let renderedPaths = new Set();
  let objectUrlLimit = MIN_OBJECT_URL_LIMIT;

  let priorityContext = createPriorityContext({}, pathIndex);
  let reprioritizeTimerId = null;
  let wasmPendingPaths = new Set();
  let wasmDurationsMs = [];
  let wasmEstimateSeconds = null;
  let wasmMode = false;
  let wasmDecoderUnavailable = false;

  const cancelReprioritizeTimer = () => {
    if (reprioritizeTimerId !== null) {
      clearTimeout(reprioritizeTimerId);
      reprioritizeTimerId = null;
    }
  };

  const trackPendingWasmThumbnails = () => {
    wasmMode = true;
    wasmPendingPaths = new Set(
      [...photoByPath.keys()].filter(
        (path) =>
          isHeicPath(path) &&
          !cachedPaths.has(path) &&
          !generatedPaths.has(path) &&
          !failedPaths.has(path),
      ),
    );
  };

  const emitProgress = () => {
    const progress = summarizeThumbnailProgress({
      total: totalPhotos,
      generated: generatedPaths.size,
      cached: cachedPaths.size,
      failed: failedPaths.size,
    });
    wasmEstimateSeconds = estimateWasmRemainingSeconds({
      completedDurationsMs: wasmDurationsMs,
      remaining: wasmPendingPaths.size,
      concurrency: Math.min(pool.poolSize, MAX_CONCURRENT_HEIC),
      decoderAvailable: !wasmDecoderUnavailable,
      previousEstimateSeconds: wasmEstimateSeconds,
    });
    onProgressChange?.({ ...progress, wasmEstimateSeconds });
  };

  const revokeAllObjectUrls = () => {
    for (const url of objectUrls.values()) {
      URL.revokeObjectURL(url);
    }
    objectUrls.clear();
  };

  const evictExcessObjectUrls = () => {
    const keysToEvict = selectObjectUrlsToEvict({
      orderedKeys: objectUrls.keys(),
      limit: objectUrlLimit,
      protectedKeys: visiblePaths,
    });
    for (const key of keysToEvict) {
      const url = objectUrls.get(key);
      if (url) {
        URL.revokeObjectURL(url);
      }
      objectUrls.delete(key);
    }
  };

  const storeObjectUrl = (relPath, blob) => {
    const previousUrl = objectUrls.get(relPath);
    if (previousUrl) {
      objectUrls.delete(relPath);
      URL.revokeObjectURL(previousUrl);
    }
    const url = URL.createObjectURL(blob);
    objectUrls.set(relPath, url);
    evictExcessObjectUrls();
    return url;
  };

  const loadTileFromCacheOrRegenerate = (relPath, activeToken) => {
    if (
      loadingFromCache.has(relPath) ||
      objectUrls.has(relPath) ||
      failedPaths.has(relPath)
    ) {
      return;
    }

    const inFlightRecord = inFlightWrites.get(relPath);
    if (inFlightRecord) {
      storeObjectUrl(relPath, inFlightRecord.blob);
      sourceDimensions.set(relPath, {
        width: inFlightRecord.width,
        height: inFlightRecord.height,
      });
      onThumbnailUpdated?.(relPath);
      return;
    }

    const cacheKey = cacheKeyByPath.get(relPath);
    if (!albumId || !cacheKey) {
      if (generatedPaths.has(relPath)) {
        generatedPaths.delete(relPath);
        pool?.enqueue([createThumbnailTask(relPath)], priorityContext);
      }
      return;
    }

    loadingFromCache.add(relPath);
    void getThumbnailRecord(cacheKey).then((record) => {
      if (activeToken !== sessionToken) return;
      loadingFromCache.delete(relPath);

      if (record) {
        sourceDimensions.set(relPath, {
          width: record.width,
          height: record.height,
        });
        if (renderedPaths.has(relPath)) {
          storeObjectUrl(relPath, record.blob);
          onThumbnailUpdated?.(relPath);
        }
        return;
      }

      // Cache entry was evicted or never persisted; regenerate on demand.
      cachedPaths.delete(relPath);
      generatedPaths.delete(relPath);
      emitProgress();
      pool?.enqueue([createThumbnailTask(relPath)], priorityContext);
    });
  };

  const hydrateRenderedTiles = () => {
    const activeToken = sessionToken;
    for (const relPath of renderedPaths) {
      if (
        !objectUrls.has(relPath) &&
        !failedPaths.has(relPath) &&
        (cachedPaths.has(relPath) ||
          generatedPaths.has(relPath) ||
          inFlightWrites.has(relPath))
      ) {
        loadTileFromCacheOrRegenerate(relPath, activeToken);
      }
    }
  };

  const removeResultListener = pool?.subscribe(
    ({
      task,
      ok,
      blob,
      width,
      height,
      fallback,
      usedWasm,
      code,
      durationMs,
    }) => {
      if (task.kind !== TASK_KINDS.THUMB) return;
      const relPath = task.path;
      const activeToken = sessionToken;

      if (fallback) {
        trackPendingWasmThumbnails();
        emitProgress();
        return;
      }

      if (!wasmMode && task.usesWasm) {
        trackPendingWasmThumbnails();
      }

      if (wasmPendingPaths.has(relPath)) {
        wasmPendingPaths.delete(relPath);
        if (code === 'decoder-load') {
          wasmDecoderUnavailable = true;
          wasmPendingPaths.clear();
        }
        if (usedWasm && Number.isFinite(durationMs) && durationMs > 0) {
          wasmDurationsMs = [...wasmDurationsMs, durationMs].slice(-6);
        }
      }

      if (ok && blob) {
        failedPaths.delete(relPath);
        sourceDimensions.set(relPath, { width, height });
        if (!cachedPaths.has(relPath)) {
          generatedPaths.add(relPath);
        }

        const cacheKey = cacheKeyByPath.get(relPath);
        if (albumId && cacheKey) {
          const record = { blob, width, height };
          inFlightWrites.set(relPath, record);
          void putThumbnailBlob(cacheKey, blob, { width, height }).finally(
            () => {
              if (activeToken === sessionToken) {
                inFlightWrites.delete(relPath);
              }
            },
          );
        }

        if (
          renderedPaths.has(relPath) ||
          (!albumId && objectUrls.size < objectUrlLimit)
        ) {
          storeObjectUrl(relPath, blob);
          if (renderedPaths.has(relPath)) {
            onThumbnailUpdated?.(relPath);
          }
        }
      } else {
        cachedPaths.delete(relPath);
        generatedPaths.delete(relPath);
        failedPaths.add(relPath);
        if (renderedPaths.has(relPath)) {
          onThumbnailUpdated?.(relPath);
        }
      }

      emitProgress();
    },
  );

  const reset = () => {
    sessionToken += 1;
    cancelReprioritizeTimer();
    revokeAllObjectUrls();

    albumId = null;
    totalPhotos = 0;
    photoByPath.clear();
    cacheKeyByPath.clear();
    pathIndex = new Map();
    cachedPaths.clear();
    generatedPaths.clear();
    failedPaths.clear();
    inFlightWrites.clear();
    sourceDimensions.clear();
    loadingFromCache.clear();
    visiblePaths.clear();
    renderedPaths.clear();
    objectUrlLimit = MIN_OBJECT_URL_LIMIT;
    priorityContext = createPriorityContext({}, pathIndex);
    wasmPendingPaths.clear();
    wasmDurationsMs = [];
    wasmEstimateSeconds = null;
    wasmMode = false;
    wasmDecoderUnavailable = false;

    emitProgress();
  };

  const updateContext = (nextContext = {}) => {
    priorityContext = createPriorityContext(
      nextContext,
      pathIndex,
      priorityContext,
    );

    cancelReprioritizeTimer();
    reprioritizeTimerId = setTimeout(() => {
      reprioritizeTimerId = null;
      pool?.reprioritize(priorityContext);
    }, REPRIORITIZE_DEBOUNCE_MS);
  };

  const setPriorityOrder = (photos = []) => {
    const orderedPaths = Array.isArray(photos)
      ? photos.map((photo) => photo.relPath)
      : [];
    const included = new Set(orderedPaths);
    for (const relPath of photoByPath.keys()) {
      if (!included.has(relPath)) orderedPaths.push(relPath);
    }
    pathIndex = createPathIndex(orderedPaths);
    priorityContext = createPriorityContext(priorityContext, pathIndex);
    pool?.reprioritize(priorityContext);
  };

  const syncViewport = ({
    renderedPaths: nextRenderedPaths = [],
    visiblePaths: nextVisiblePaths = [],
    itemsPerScreen = 0,
  } = {}) => {
    renderedPaths = new Set(nextRenderedPaths);
    visiblePaths = new Set(nextVisiblePaths);
    objectUrlLimit = calculateObjectUrlLimit(itemsPerScreen);

    evictExcessObjectUrls();
    hydrateRenderedTiles();
  };

  const startSession = ({
    albumId: nextAlbumId = null,
    photos = [],
    context = {},
  } = {}) => {
    reset();
    const activeToken = sessionToken;

    albumId =
      typeof nextAlbumId === 'string' && nextAlbumId.length > 0
        ? nextAlbumId
        : null;
    totalPhotos = photos.length;

    const orderedPaths = [];
    for (const photo of photos) {
      photoByPath.set(photo.relPath, photo);
      orderedPaths.push(photo.relPath);
      if (albumId) {
        cacheKeyByPath.set(
          photo.relPath,
          createThumbnailCacheKey({
            albumId,
            relPath: photo.relPath,
            size: photo.size,
            lastModified: photo.lastModified,
          }),
        );
      }
    }

    pathIndex = createPathIndex(orderedPaths);
    priorityContext = createPriorityContext(context, pathIndex);

    emitProgress();
    if (photos.length === 0) return;

    void (async () => {
      const cachedKeySet = albumId
        ? await getCachedThumbnailKeys(albumId)
        : new Set();
      if (activeToken !== sessionToken) return;

      const missingTasks = [];
      for (const photo of photos) {
        const cacheKey = cacheKeyByPath.get(photo.relPath);
        if (albumId && cacheKey && cachedKeySet.has(cacheKey)) {
          cachedPaths.add(photo.relPath);
        } else {
          missingTasks.push(createThumbnailTask(photo.relPath));
        }
      }

      emitProgress();
      hydrateRenderedTiles();

      if (missingTasks.length > 0) {
        pool?.enqueue(missingTasks, priorityContext);
      }
    })();
  };

  const getThumbnailState = (relPath) => {
    if (failedPaths.has(relPath)) {
      return { status: 'failed', url: null, width: null, height: null };
    }
    const url = objectUrls.get(relPath);
    if (url) {
      const dimensions = sourceDimensions.get(relPath) ?? {};
      return {
        status: 'ready',
        url,
        width: dimensions.width ?? null,
        height: dimensions.height ?? null,
      };
    }
    return { status: 'pending', url: null, width: null, height: null };
  };

  const markThumbnailUsed = (relPath) => {
    const url = objectUrls.get(relPath);
    if (!url) return;
    // Re-insert at the end so recently displayed tiles stay at the hot end of LRU.
    objectUrls.delete(relPath);
    objectUrls.set(relPath, url);
  };

  return {
    startSession,
    updateContext,
    setPriorityOrder,
    getPriorityContext: () => priorityContext,
    syncViewport,
    getThumbnailState,
    markThumbnailUsed,
    reset,
    destroy: () => removeResultListener?.(),
  };
}
