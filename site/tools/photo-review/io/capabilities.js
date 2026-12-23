import {
  supportsDirectoryPicker,
  supportsWebkitDirectoryInput,
} from './directory.js';

function supportsModuleWorker() {
  if (typeof Worker !== 'function') return false;
  let readTypeOption = false;
  const options = {
    get type() {
      readTypeOption = true;
      return 'module';
    },
  };
  let url = null;
  try {
    url = URL.createObjectURL(new Blob([''], { type: 'text/javascript' }));
    const worker = new Worker(url, options);
    worker.terminate();
    return readTypeOption;
  } catch {
    return false;
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
}

export function detectMissingCapabilities() {
  const missing = [];

  if (!supportsModuleWorker()) {
    missing.push('모듈 Worker (new Worker(..., { type: "module" }))');
  }
  if (typeof OffscreenCanvas !== 'function') {
    missing.push('OffscreenCanvas');
  }
  if (typeof createImageBitmap !== 'function') {
    missing.push('createImageBitmap');
  }
  if (
    typeof indexedDB === 'undefined' ||
    typeof indexedDB.open !== 'function'
  ) {
    missing.push('IndexedDB');
  }
  if (
    typeof navigator === 'undefined' ||
    !navigator.locks ||
    typeof navigator.locks.request !== 'function'
  ) {
    missing.push('Web Locks (navigator.locks)');
  }
  if (!supportsDirectoryPicker() && !supportsWebkitDirectoryInput()) {
    missing.push('폴더 열기 API (showDirectoryPicker 또는 webkitdirectory)');
  }

  return missing;
}
