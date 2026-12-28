import { isHeicPath } from './core/keys.js';
import { selectOriginalPaths } from './core/originals.js';
import { TASK_KINDS } from './core/queue.js';

function releaseRecord(record) {
  if (record?.bitmap) record.bitmap.close();
  if (record?.url) URL.revokeObjectURL(record.url);
}

export function createOriginalController({
  onReady,
  onFailed,
  workerPool,
  getPriorityContext,
} = {}) {
  let generation = 0;
  let context = { photos: [], currentIndex: -1, direction: 1 };
  const records = new Map();
  const pending = new Map();
  const wasmRequests = new Map();

  const dimensionsByPath = () =>
    new Map(
      [...records].map(([path, record]) => [
        path,
        { width: record.width, height: record.height },
      ]),
    );
  const isRetained = (relPath) =>
    selectOriginalPaths({
      ...context,
      dimensionsByPath: dimensionsByPath(),
    }).retainedPaths.includes(relPath);
  const releaseUnused = () => {
    const { retainedPaths } = selectOriginalPaths({
      ...context,
      dimensionsByPath: dimensionsByPath(),
    });
    const retained = new Set(retainedPaths);
    for (const [path, record] of records) {
      if (retained.has(path)) continue;
      releaseRecord(record);
      records.delete(path);
    }
  };
  const get = (relPath) => records.get(relPath) ?? null;

  const finishWasmRequest = (result) => {
    if (result.task?.kind !== TASK_KINDS.FULL) return;
    const request = wasmRequests.get(result.task.path);
    if (!request) {
      result.bitmap?.close();
      return;
    }
    wasmRequests.delete(result.task.path);
    if (
      result.cancelled ||
      request.generation !== generation ||
      !isRetained(result.task.path)
    ) {
      result.bitmap?.close();
      request.resolve(null);
      return;
    }
    if (!result.ok || !result.bitmap) {
      if (request.requestInfo.notify) onFailed?.(result.task.path, result.code);
      request.resolve(null);
      return;
    }
    const record = {
      bitmap: result.bitmap,
      width: result.width,
      height: result.height,
    };
    records.set(result.task.path, record);
    releaseUnused();
    if (request.requestInfo.notify) onReady?.(result.task.path, record);
    request.resolve(record);
  };
  const removeResultListener = workerPool?.subscribe(finishWasmRequest);

  const requestWasm = (entry, requestGeneration, requestInfo) =>
    new Promise((resolve) => {
      wasmRequests.set(entry.relPath, {
        generation: requestGeneration,
        requestInfo,
        resolve,
      });
      workerPool?.enqueue(
        [
          {
            path: entry.relPath,
            kind: TASK_KINDS.FULL,
            isHeicFile: true,
            usesWasm: true,
          },
        ],
        getPriorityContext?.(),
      );
    });

  const request = async (entry, { notify = true } = {}) => {
    if (!entry?.relPath) return null;
    const existing = records.get(entry.relPath);
    if (existing) return existing;
    const pendingRequest = pending.get(entry.relPath);
    if (pendingRequest) {
      pendingRequest.notify ||= notify;
      return pendingRequest.promise;
    }
    const requestGeneration = generation;
    const requestInfo = { notify, promise: null };
    const task = (async () => {
      let url = null;
      try {
        const file = await entry.getFile();
        if (requestGeneration !== generation) return null;
        url = URL.createObjectURL(file);
        const image = new Image();
        image.src = url;
        await image.decode();
        if (requestGeneration !== generation || !isRetained(entry.relPath)) {
          URL.revokeObjectURL(url);
          return null;
        }
        const record = {
          url,
          width: image.naturalWidth,
          height: image.naturalHeight,
        };
        records.set(entry.relPath, record);
        releaseUnused();
        if (requestInfo.notify) onReady?.(entry.relPath, record);
        return record;
      } catch {
        if (url) URL.revokeObjectURL(url);
        if (requestGeneration !== generation || !isRetained(entry.relPath)) {
          return null;
        }
        if (!isHeicPath(entry.relPath) || !workerPool) {
          if (requestGeneration === generation && requestInfo.notify)
            onFailed?.(entry.relPath, 'decode');
          return null;
        }
        return await requestWasm(entry, requestGeneration, requestInfo);
      } finally {
        if (requestGeneration === generation) pending.delete(entry.relPath);
      }
    })();
    requestInfo.promise = task;
    pending.set(entry.relPath, requestInfo);
    return task;
  };

  const updateContext = (nextContext) => {
    context = {
      photos: Array.isArray(nextContext?.photos) ? nextContext.photos : [],
      currentIndex: nextContext?.currentIndex ?? -1,
      direction: nextContext?.direction === -1 ? -1 : 1,
    };
    releaseUnused();
    const { predecodePath } = selectOriginalPaths({
      ...context,
      dimensionsByPath: dimensionsByPath(),
    });
    const current = context.photos[context.currentIndex];
    if (!current) return;
    void request(current).then(() => {
      const next = context.photos.find(
        (photo) => photo.relPath === predecodePath,
      );
      if (next) void request(next, { notify: false });
    });
  };

  const reset = () => {
    generation += 1;
    for (const record of records.values()) releaseRecord(record);
    for (const requestInfo of wasmRequests.values()) requestInfo.resolve(null);
    records.clear();
    pending.clear();
    wasmRequests.clear();
    context = { photos: [], currentIndex: -1, direction: 1 };
  };

  return { get, updateContext, reset, destroy: () => removeResultListener?.() };
}
