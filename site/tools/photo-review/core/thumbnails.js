export const THUMBNAIL_MAX_EDGE = 320;
export const THUMBNAIL_JPEG_QUALITY = 0.7;

function toNonNegativeInt(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

export function computeThumbnailDimensions(
  width,
  height,
  maxEdge = THUMBNAIL_MAX_EDGE,
) {
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return { width: 0, height: 0, resized: false };
  }

  const limit = Math.max(1, Math.floor(maxEdge));
  const longEdge = Math.max(width, height);
  if (longEdge <= limit) {
    return {
      width: Math.max(1, Math.round(width)),
      height: Math.max(1, Math.round(height)),
      resized: false,
    };
  }

  if (width >= height) {
    return {
      width: limit,
      height: Math.max(1, Math.round((height * limit) / width)),
      resized: true,
    };
  }

  return {
    width: Math.max(1, Math.round((width * limit) / height)),
    height: limit,
    resized: true,
  };
}

export function selectObjectUrlsToEvict({
  orderedKeys = [],
  limit = 0,
  protectedKeys = null,
} = {}) {
  const keys = Array.isArray(orderedKeys)
    ? orderedKeys
    : Array.from(orderedKeys);
  const safeLimit = toNonNegativeInt(limit);
  const excess = keys.length - safeLimit;
  if (excess <= 0) return [];

  const protectedSet =
    protectedKeys instanceof Set ? protectedKeys : new Set(protectedKeys ?? []);
  const evicted = [];
  const evictedSet = new Set();

  for (let index = 0; index < keys.length; index += 1) {
    if (evicted.length >= excess) break;
    const key = keys[index];
    if (protectedSet.has(key) || evictedSet.has(key)) continue;
    evictedSet.add(key);
    evicted.push(key);
  }

  return evicted;
}

export function summarizeThumbnailProgress({
  total = 0,
  generated = 0,
  cached = 0,
  failed = 0,
} = {}) {
  const safeTotal = toNonNegativeInt(total);
  const safeGenerated = toNonNegativeInt(generated);
  const safeCached = toNonNegativeInt(cached);
  const safeFailed = toNonNegativeInt(failed);

  const completed = Math.min(
    safeTotal,
    safeGenerated + safeCached + safeFailed,
  );
  const remaining = Math.max(0, safeTotal - completed);
  const isComplete = safeTotal === 0 || completed >= safeTotal;

  return {
    total: safeTotal,
    generated: safeGenerated,
    cached: safeCached,
    failed: safeFailed,
    completed,
    remaining,
    isComplete,
    shouldShow: safeTotal > 0 && !isComplete,
  };
}

export function estimateWasmRemainingSeconds({
  completedDurationsMs = [],
  remaining = 0,
  concurrency = 1,
  decoderAvailable = true,
  previousEstimateSeconds = null,
} = {}) {
  const safeRemaining = toNonNegativeInt(remaining);
  const safeConcurrency = Math.max(1, toNonNegativeInt(concurrency));
  const samples = completedDurationsMs
    .filter((duration) => Number.isFinite(duration) && duration > 0)
    .slice(-6);

  if (!decoderAvailable || safeRemaining === 0 || samples.length < 2) {
    return null;
  }

  const averageMs =
    samples.reduce((sum, duration) => sum + duration, 0) / samples.length;
  const rawSeconds = (averageMs * safeRemaining) / (safeConcurrency * 1000);
  const roundedSeconds = Math.max(1, Math.round(rawSeconds / 30) * 30);

  if (Number.isFinite(previousEstimateSeconds)) {
    const hysteresisThresholdSeconds = 30;
    if (
      Math.abs(rawSeconds - previousEstimateSeconds) <=
      hysteresisThresholdSeconds
    ) {
      return previousEstimateSeconds;
    }
  }
  return roundedSeconds;
}
