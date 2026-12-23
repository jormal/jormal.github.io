import { FILE_TREE_ROW_KINDS } from '../core/filter.js';
import { getFileExtension } from '../core/keys.js';

const LOCALE = 'ko-KR';

const VIDEO_EXTENSIONS = new Set(['mov', 'mp4', 'm4v', 'avi', 'mkv', 'webm']);
const RAW_EXTENSIONS = new Set([
  'dng',
  'cr2',
  'cr3',
  'nef',
  'arw',
  'raf',
  'orf',
  'rw2',
]);
const METADATA_EXTENSIONS = new Set(['xmp', 'aae']);

const dateTimeFormatter = new Intl.DateTimeFormat(LOCALE, {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const timeHourMinuteFormatter = new Intl.DateTimeFormat(LOCALE, {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const dateOnlyFormatter = new Intl.DateTimeFormat(LOCALE, {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function toValidDate(value) {
  if (value === null || value === undefined || value === '') return null;
  const date =
    typeof value === 'number'
      ? Number.isFinite(value) && value > 0
        ? new Date(value)
        : null
      : typeof value === 'string'
        ? new Date(value)
        : value instanceof Date
          ? value
          : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  return date;
}

export function formatNumber(value, options) {
  return value.toLocaleString(LOCALE, options);
}

export function formatDateTime(value, fallback = '—') {
  const date = toValidDate(value);
  return date ? dateTimeFormatter.format(date) : fallback;
}

export function formatTimeHourMinute(value, fallback = '') {
  const date = toValidDate(value);
  return date ? timeHourMinuteFormatter.format(date) : fallback;
}

export function formatDateOnly(value, fallback = '—') {
  const date = toValidDate(value);
  return date ? dateOnlyFormatter.format(date) : fallback;
}

export function formatByteSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${formatNumber(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${formatNumber(kb, { maximumFractionDigits: 1 })} KB`;
  }
  const mb = kb / 1024;
  if (mb < 1024) {
    return `${formatNumber(mb, { maximumFractionDigits: 1 })} MB`;
  }
  const gb = mb / 1024;
  return `${formatNumber(gb, { maximumFractionDigits: 2 })} GB`;
}

export function formatFolderCounts(photoCount, otherCount) {
  return `사진 ${formatNumber(photoCount)} · 기타 ${formatNumber(otherCount)}`;
}

export function getPhotoKindLabel(pathOrName, fallback = '사진 파일') {
  const ext = getFileExtension(pathOrName);
  return ext ? `${ext.toUpperCase()} 사진` : fallback;
}

export function getFileKindLabel(row) {
  if (row.isSidecar) return '리뷰 기록';

  const pathOrName = row.relPath || row.name;
  if (row.kind === FILE_TREE_ROW_KINDS.PHOTO) {
    return getPhotoKindLabel(pathOrName, '사진');
  }

  const ext = getFileExtension(pathOrName);
  if (!ext) return '기타 파일';
  if (VIDEO_EXTENSIONS.has(ext)) return `동영상 (${ext.toUpperCase()})`;
  if (RAW_EXTENSIONS.has(ext)) return `RAW (${ext.toUpperCase()})`;
  if (METADATA_EXTENSIONS.has(ext)) return `메타데이터 (${ext.toUpperCase()})`;
  return `기타 (${ext.toUpperCase()})`;
}
