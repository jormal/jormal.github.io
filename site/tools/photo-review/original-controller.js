import { selectOriginalPaths } from './core/originals.js';

export function createOriginalController({ onReady, onFailed } = {}) {
  let generation = 0;
  let context = { photos: [], currentIndex: -1, direction: 1 };
  const records = new Map();
  const pending = new Map();

  const dimensionsByPath = () =>
    new Map(
      [...records].map(([path, record]) => [
        path,
        { width: record.width, height: record.height },
      ]),
    );

  const releaseUnused = () => {
    const { retainedPaths } = selectOriginalPaths({
      ...context,
      dimensionsByPath: dimensionsByPath(),
    });
    const retained = new Set(retainedPaths);
    for (const [path, record] of records) {
      if (retained.has(path)) continue;
      URL.revokeObjectURL(record.url);
      records.delete(path);
    }
  };

  const get = (relPath) => records.get(relPath) ?? null;

  const request = async (entry, { notify = true } = {}) => {
    if (!entry?.relPath) return null;
    const existing = records.get(entry.relPath);
    if (existing) return existing;
    if (pending.has(entry.relPath)) return pending.get(entry.relPath);

    const requestGeneration = generation;
    const task = (async () => {
      let url = null;
      try {
        const file = await entry.getFile();
        if (requestGeneration !== generation) return null;
        url = URL.createObjectURL(file);
        const image = new Image();
        image.src = url;
        await image.decode();
        if (requestGeneration !== generation) {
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
        if (notify) onReady?.(entry.relPath, record);
        return record;
      } catch (error) {
        if (url) URL.revokeObjectURL(url);
        if (requestGeneration === generation && notify) {
          onFailed?.(entry.relPath);
        }
        return null;
      } finally {
        if (requestGeneration === generation) pending.delete(entry.relPath);
      }
    })();
    pending.set(entry.relPath, task);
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
    for (const record of records.values()) URL.revokeObjectURL(record.url);
    records.clear();
    pending.clear();
    context = { photos: [], currentIndex: -1, direction: 1 };
  };

  return { get, updateContext, reset };
}
