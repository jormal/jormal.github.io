import { createPhotoWorkerPool } from './workers/pool.js';

export function createPhotoWorkerSession(getEntries) {
  let indexedEntries = null;
  let entryByPath = new Map();
  let controllers = null;
  const resolveFile = async (relPath) => {
    const entries = getEntries();
    if (entries !== indexedEntries) {
      indexedEntries = entries;
      entryByPath = new Map(
        (entries ?? [])
          .filter((entry) => entry?.relPath)
          .map((entry) => [entry.relPath, entry]),
      );
    }
    return entryByPath.get(relPath)?.getFile?.() ?? null;
  };
  const workerPool = createPhotoWorkerPool({
    resolveFile,
  });
  return {
    workerPool,
    setControllers(nextControllers) {
      controllers = nextControllers;
    },
    reset() {
      workerPool.reset();
      controllers?.thumbnails?.reset();
      controllers?.originals?.reset();
    },
  };
}
