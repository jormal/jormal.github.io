import {
  SCHEMA_VERSION,
  SIDECAR_FILENAME,
  parseRecord,
  serializeRecord,
} from '../core/schema.js';
import { isNotFoundError } from './directory.js';

const PROVISIONAL_LOCK_PREFIX = 'photo-review:provisional:';
const SESSION_LOCK_PREFIX = 'photo-review:session:';

function padTwoDigits(value) {
  return String(value).padStart(2, '0');
}

function formatUnreadableBackupFilename(date = new Date()) {
  const year = date.getFullYear();
  const month = padTwoDigits(date.getMonth() + 1);
  const day = padTwoDigits(date.getDate());
  const hours = padTwoDigits(date.getHours());
  const minutes = padTwoDigits(date.getMinutes());
  const seconds = padTwoDigits(date.getSeconds());
  return `photo-review.unreadable-${year}${month}${day}-${hours}${minutes}${seconds}.json`;
}

function describeParseFailure(reason) {
  switch (reason) {
    case 'invalid-json':
      return 'JSON 문법이 올바르지 않습니다.';
    case 'invalid-schema':
      return '기록 파일 형식이 올바르지 않습니다.';
    case 'migration-failed':
      return '이전 버전 기록 파일을 변환할 수 없습니다.';
    default:
      return '기록 파일을 해석할 수 없습니다.';
  }
}

function classifyParsedText(text) {
  const parsed = parseRecord(text);
  if (!parsed.ok) {
    return {
      status: 'unreadable',
      message: describeParseFailure(parsed.reason),
    };
  }

  if (parsed.readOnly) {
    return {
      status: 'future-version',
      record: parsed.record,
      rawText: text,
    };
  }

  return {
    status: 'ok',
    record: parsed.record,
  };
}

export async function readSidecarFromEntries(entries) {
  if (!Array.isArray(entries)) {
    return { status: 'missing' };
  }

  const sidecarEntry = entries.find(
    (entry) => entry && entry.relPath === SIDECAR_FILENAME,
  );
  if (!sidecarEntry) {
    return { status: 'missing' };
  }

  let text;
  try {
    const file = await sidecarEntry.getFile();
    text = await file.text();
  } catch {
    return {
      status: 'unreadable',
      message: '파일을 읽을 수 없습니다.',
    };
  }

  return classifyParsedText(text);
}

function extractFileMetadata(file, fileHandle) {
  return {
    size:
      typeof file.size === 'number' && Number.isFinite(file.size)
        ? file.size
        : 0,
    lastModified:
      typeof file.lastModified === 'number' &&
      Number.isFinite(file.lastModified)
        ? file.lastModified
        : 0,
    getFile: () => fileHandle.getFile(),
  };
}

async function readSidecarTextFromHandle(
  rootHandle,
  filename = SIDECAR_FILENAME,
) {
  let fileHandle;
  try {
    fileHandle = await rootHandle.getFileHandle(filename);
  } catch (error) {
    if (isNotFoundError(error)) {
      return { status: 'missing' };
    }
    throw error;
  }

  const file = await fileHandle.getFile();
  const text = await file.text();
  return {
    status: 'ok',
    text,
    ...extractFileMetadata(file, fileHandle),
  };
}

export async function readSidecarFromHandle(rootHandle) {
  const readResult = await readSidecarTextFromHandle(
    rootHandle,
    SIDECAR_FILENAME,
  );
  if (readResult.status === 'missing') {
    return { status: 'missing' };
  }

  const classified = classifyParsedText(readResult.text);
  return {
    ...classified,
    size: readResult.size,
    lastModified: readResult.lastModified,
    getFile: readResult.getFile,
  };
}

async function writeDataToFileHandle(fileHandle, data) {
  const writable = await fileHandle.createWritable();
  try {
    await writable.write(data);
    await writable.close();
  } catch (error) {
    try {
      await writable.abort();
    } catch {
      // Ignore secondary abort failures so the original error propagates intact.
    }
    throw error;
  }
}

export async function writeSidecarToHandle(rootHandle, record) {
  const content = serializeRecord(record);
  const fileHandle = await rootHandle.getFileHandle(SIDECAR_FILENAME, {
    create: true,
  });

  await writeDataToFileHandle(fileHandle, content);

  const rereadFile = await fileHandle.getFile();
  const rereadText = await rereadFile.text();
  return {
    content,
    rereadText,
    ...extractFileMetadata(rereadFile, fileHandle),
  };
}

export async function backupUnreadableSidecar(rootHandle, date = new Date()) {
  const sourceHandle = await rootHandle.getFileHandle(SIDECAR_FILENAME);
  const sourceFile = await sourceHandle.getFile();
  const sourceBytes = new Uint8Array(await sourceFile.arrayBuffer());

  const backupFilename = formatUnreadableBackupFilename(date);
  const backupHandle = await rootHandle.getFileHandle(backupFilename, {
    create: true,
  });

  await writeDataToFileHandle(backupHandle, sourceBytes);

  const verifyFile = await backupHandle.getFile();
  const verifyBytes = new Uint8Array(await verifyFile.arrayBuffer());
  if (verifyBytes.byteLength !== sourceBytes.byteLength) {
    throw new Error('보존 사본의 크기가 원본 파일과 일치하지 않습니다.');
  }

  return {
    filename: backupFilename,
    ...extractFileMetadata(verifyFile, backupHandle),
  };
}

export async function importRecordFromFile(file) {
  if (!file || typeof file.text !== 'function') {
    return {
      status: 'unreadable',
      message: '선택한 파일을 읽을 수 없습니다.',
    };
  }

  let text;
  try {
    text = await file.text();
  } catch {
    return {
      status: 'unreadable',
      message: '선택한 파일을 읽을 수 없습니다.',
    };
  }

  return classifyParsedText(text);
}

export async function withProvisionalLock(provisionalKey, callback) {
  const lockName = `${PROVISIONAL_LOCK_PREFIX}${provisionalKey}`;
  return navigator.locks.request(lockName, async () => callback());
}

export function acquireSessionLock(albumId) {
  const lockName = `${SESSION_LOCK_PREFIX}${albumId}`;
  return new Promise((resolve, reject) => {
    let settled = false;

    const lockPromise = navigator.locks.request(
      lockName,
      { ifAvailable: true },
      (lock) => {
        if (!lock) {
          settled = true;
          resolve({
            acquired: false,
            release: () => {},
          });
          return;
        }

        let releaseLock = () => {};
        let released = false;
        const holdPromise = new Promise((done) => {
          releaseLock = () => {
            if (released) return;
            released = true;
            done();
          };
        });

        settled = true;
        resolve({
          acquired: true,
          release: releaseLock,
        });

        return holdPromise;
      },
    );

    lockPromise.catch((error) => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    });
  });
}

export function exportRecordToFile(record, { rawText = null } = {}) {
  let content;
  if (Number.isInteger(record?.version) && record.version > SCHEMA_VERSION) {
    content =
      typeof rawText === 'string'
        ? rawText
        : `${JSON.stringify(record, null, 2)}\n`;
  } else {
    content = serializeRecord(record);
  }

  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = SIDECAR_FILENAME;
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  link.remove();

  // Revoke asynchronously so browsers finish initiating the download stream.
  setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 1000);
}
