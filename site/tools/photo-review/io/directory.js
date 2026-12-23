import { isSupportedPhotoPath, normalizeRelativePath } from '../core/keys.js';

export const SCAN_PROGRESS_BATCH_SIZE = 500;
export const GET_FILE_CONCURRENCY_LIMIT = 16;

function createAbortError() {
  if (typeof DOMException === 'function') {
    return new DOMException('Directory scan aborted.', 'AbortError');
  }
  const error = new Error('Directory scan aborted.');
  error.name = 'AbortError';
  return error;
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

function getBasename(normalizedPath) {
  const slashIndex = normalizedPath.lastIndexOf('/');
  return slashIndex >= 0
    ? normalizedPath.slice(slashIndex + 1)
    : normalizedPath;
}

function createFileEntry(rawRelPath, file, getFile) {
  const relPath = normalizeRelativePath(rawRelPath);
  if (!relPath) return null;

  const name = getBasename(relPath) || file.name.normalize('NFC');
  return {
    relPath,
    name,
    size: file.size,
    lastModified: file.lastModified,
    getFile,
  };
}

async function scanDirectoryTree(
  rootNode,
  { signal, onProgress, listChildren, isDirectory, isFile, getFile },
) {
  throwIfAborted(signal);

  const rootName = String(rootNode.name ?? '').normalize('NFC');
  const entries = [];
  let totalFiles = 0;
  let photoCount = 0;
  let firstError = null;
  const inFlight = new Set();

  const readOneFile = async (fileNode, rawRelPath) => {
    try {
      throwIfAborted(signal);
      const file = await getFile(fileNode);
      throwIfAborted(signal);

      const entry = createFileEntry(rawRelPath, file, () => getFile(fileNode));
      if (!entry) return;

      entries.push(entry);

      totalFiles += 1;
      if (isSupportedPhotoPath(entry.relPath)) {
        photoCount += 1;
      }

      if (totalFiles % SCAN_PROGRESS_BATCH_SIZE === 0) {
        onProgress?.({ totalFiles, photoCount });
      }
    } catch (error) {
      if (!firstError) {
        firstError = error;
      }
    }
  };

  const walk = async (dirNode, prefix) => {
    throwIfAborted(signal);
    if (firstError) throw firstError;

    for await (const child of listChildren(dirNode, signal)) {
      throwIfAborted(signal);
      if (firstError) throw firstError;

      const rawRelPath = prefix ? `${prefix}/${child.name}` : child.name;

      if (isDirectory(child)) {
        await walk(child, rawRelPath);
      } else if (isFile(child)) {
        while (inFlight.size >= GET_FILE_CONCURRENCY_LIMIT) {
          await Promise.race(inFlight);
          throwIfAborted(signal);
          if (firstError) throw firstError;
        }
        const promise = readOneFile(child, rawRelPath);
        const tracked = promise.finally(() => {
          inFlight.delete(tracked);
        });
        inFlight.add(tracked);
      }
    }
  };

  await walk(rootNode, '');
  await Promise.all(inFlight);
  throwIfAborted(signal);
  if (firstError) throw firstError;

  onProgress?.({ totalFiles, photoCount });

  return {
    rootName,
    entries,
    rootHandle: null,
    canWriteSidecar: false,
  };
}

async function* listHandleChildren(dirHandle) {
  for await (const [, childHandle] of dirHandle.entries()) {
    yield childHandle;
  }
}

export function isAbortError(error) {
  return Boolean(error && error.name === 'AbortError');
}

export function isNotAllowedError(error) {
  return Boolean(error && error.name === 'NotAllowedError');
}

export function isNotFoundError(error) {
  return Boolean(error && error.name === 'NotFoundError');
}

async function queryDirectoryPermission(handle, mode = 'readwrite') {
  if (!handle || typeof handle.queryPermission !== 'function') {
    return 'denied';
  }
  try {
    return await handle.queryPermission({ mode });
  } catch {
    return 'denied';
  }
}

export async function requestDirectoryPermission(handle, mode = 'readwrite') {
  if (!handle || typeof handle.requestPermission !== 'function') {
    return 'denied';
  }
  return handle.requestPermission({ mode });
}

export function canReopenDirectoryHandle(handle) {
  return Boolean(handle && typeof handle.requestPermission === 'function');
}

export async function requestReopenDirectoryPermission(handle) {
  if (!canReopenDirectoryHandle(handle)) {
    return 'denied';
  }

  // Request write permission first inside the click gesture, then fall back to read.
  const writePerm = await requestDirectoryPermission(handle, 'readwrite');
  if (writePerm === 'granted') {
    return 'readwrite';
  }

  let readPerm = await queryDirectoryPermission(handle, 'read');
  if (readPerm === 'prompt') {
    readPerm = await requestDirectoryPermission(handle, 'read');
  }

  return readPerm === 'granted' ? 'read' : 'denied';
}

export function supportsDirectoryPicker() {
  return (
    typeof globalThis !== 'undefined' &&
    typeof globalThis.showDirectoryPicker === 'function'
  );
}

export function supportsWebkitDirectoryInput() {
  if (typeof document === 'undefined') return false;
  const input = document.createElement('input');
  return 'webkitdirectory' in input;
}

export function supportsFileInputCancelEvent() {
  if (typeof HTMLInputElement === 'undefined') return false;
  return 'oncancel' in HTMLInputElement.prototype;
}

export async function pickDirectoryHandle() {
  if (!supportsDirectoryPicker()) {
    throw new Error('이 브라우저는 폴더 선택 API를 지원하지 않습니다.');
  }

  try {
    const handle = await globalThis.showDirectoryPicker({ mode: 'readwrite' });
    return { cancelled: false, handle };
  } catch (error) {
    if (isAbortError(error)) {
      return { cancelled: true, handle: null };
    }
    throw error;
  }
}

export async function scanDirectoryHandle(
  rootHandle,
  { signal, onProgress } = {},
) {
  if (!rootHandle || rootHandle.kind !== 'directory') {
    throw new TypeError('A FileSystemDirectoryHandle is required.');
  }

  const scanResult = await scanDirectoryTree(rootHandle, {
    signal,
    onProgress,
    listChildren: listHandleChildren,
    isDirectory: (node) => node.kind === 'directory',
    isFile: (node) => node.kind === 'file',
    getFile: (node) => node.getFile(),
  });

  // Never prompt during scanning; reflect only currently granted write permission.
  const writePermission = await queryDirectoryPermission(
    rootHandle,
    'readwrite',
  );

  return {
    ...scanResult,
    rootHandle,
    canWriteSidecar: writePermission === 'granted',
  };
}

export function readDirectoryFileList(fileList) {
  const files = Array.from(fileList ?? []);
  let rootName = '';
  const entries = [];

  for (const file of files) {
    const rawRelative = String(file.webkitRelativePath || '')
      .replace(/\\/g, '/')
      .replace(/^\/+/, '');

    let rawRelPath = '';
    const firstSlash = rawRelative.indexOf('/');
    if (firstSlash > 0) {
      if (!rootName) {
        rootName = rawRelative.slice(0, firstSlash).normalize('NFC');
      }
      rawRelPath = rawRelative.slice(firstSlash + 1);
    } else {
      rawRelPath = rawRelative || file.name;
    }

    const entry = createFileEntry(rawRelPath, file, () =>
      Promise.resolve(file),
    );
    if (entry) {
      entries.push(entry);
    }
  }

  return {
    rootName: rootName || '선택한 폴더',
    entries,
    rootHandle: null,
    canWriteSidecar: false,
  };
}

// DataTransferItemList is cleared once the drop handler yields, so handles/entries
// must be extracted synchronously inside the drop event listener.
export function extractDropSource(dataTransfer) {
  const items = Array.from(dataTransfer?.items ?? []).filter(
    (item) => item.kind === 'file',
  );

  if (items.length === 0) {
    return { mode: 'empty' };
  }

  if (typeof items[0].getAsFileSystemHandle === 'function') {
    const handlePromises = items.map((item) => item.getAsFileSystemHandle());
    return { mode: 'handle', handlePromises };
  }

  if (typeof items[0].webkitGetAsEntry === 'function') {
    const fsEntries = items.map((item) => item.webkitGetAsEntry());
    return { mode: 'entry', fsEntries };
  }

  return { mode: 'unsupported' };
}

async function readAllDirectoryEntries(dirEntry, signal) {
  const reader = dirEntry.createReader();
  const collected = [];

  // FileSystemDirectoryReader.readEntries returns entries in batches and signals
  // completion only when it resolves with an empty array.
  while (true) {
    throwIfAborted(signal);
    const batch = await new Promise((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (!batch || batch.length === 0) break;
    collected.push(...batch);
  }

  return collected;
}

async function* listEntryChildren(dirEntry, signal) {
  const children = await readAllDirectoryEntries(dirEntry, signal);
  yield* children;
}

function getFileFromEntry(fileEntry) {
  return new Promise((resolve, reject) => {
    fileEntry.file(resolve, reject);
  });
}

function scanDirectoryEntry(rootEntry, { signal, onProgress } = {}) {
  return scanDirectoryTree(rootEntry, {
    signal,
    onProgress,
    listChildren: listEntryChildren,
    isDirectory: (node) => node.isDirectory,
    isFile: (node) => node.isFile,
    getFile: getFileFromEntry,
  });
}

export async function scanDropSource(dropSource, { signal, onProgress } = {}) {
  throwIfAborted(signal);

  if (!dropSource || dropSource.mode === 'empty') {
    throw new Error('폴더를 끌어다 놓아 주세요.');
  }

  if (dropSource.mode === 'unsupported') {
    throw new Error('이 브라우저는 끌어다 놓기로 폴더를 읽을 수 없습니다.');
  }

  if (dropSource.mode === 'handle') {
    const handles = (await Promise.all(dropSource.handlePromises)).filter(
      Boolean,
    );
    throwIfAborted(signal);

    if (handles.length !== 1 || handles[0].kind !== 'directory') {
      throw new Error('개별 파일이 아니라 폴더 하나를 끌어다 놓아 주세요.');
    }

    return scanDirectoryHandle(handles[0], { signal, onProgress });
  }

  if (dropSource.mode === 'entry') {
    const fsEntries = dropSource.fsEntries.filter(Boolean);
    if (fsEntries.length !== 1 || !fsEntries[0].isDirectory) {
      throw new Error('개별 파일이 아니라 폴더 하나를 끌어다 놓아 주세요.');
    }

    return scanDirectoryEntry(fsEntries[0], { signal, onProgress });
  }

  throw new Error('알 수 없는 끌어다 놓기 형식입니다.');
}
