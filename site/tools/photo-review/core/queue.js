import { normalizeRelativePath } from './keys.js';

export const PRIORITIES = Object.freeze({
  P0: 0,
  P1: 1,
  P2: 2,
  P3: 3,
});

export const TASK_KINDS = Object.freeze({
  FULL: 'full',
  THUMB: 'thumb',
});

export const HEIC_TASK_ROUTES = Object.freeze({
  NATIVE: 'native',
  WASM: 'wasm',
  REJECT: 'reject',
});

export const MIN_POOL_SIZE = 1;
export const MAX_POOL_SIZE = 4;
export const MAX_CONCURRENT_HEIC = 2;
export const NEARBY_SCREENS = 2;

export function calculatePoolSize(hardwareConcurrency) {
  if (!Number.isFinite(hardwareConcurrency)) return MIN_POOL_SIZE;
  const candidate = Math.floor(hardwareConcurrency) - 1;
  return Math.max(MIN_POOL_SIZE, Math.min(candidate, MAX_POOL_SIZE));
}

export function createTaskKey(path, kind) {
  return `${kind}:${normalizeRelativePath(path)}`;
}

export function createPathIndex(orderedPaths) {
  const indexByPath = new Map();
  if (!Array.isArray(orderedPaths)) return indexByPath;
  for (let index = 0; index < orderedPaths.length; index += 1) {
    indexByPath.set(normalizeRelativePath(orderedPaths[index]), index);
  }
  return indexByPath;
}

export function resolveHeicTaskRoute(
  task,
  { nativeHeicRejected = false, decoderUnavailable = false } = {},
) {
  if (!task?.isHeicFile) return HEIC_TASK_ROUTES.NATIVE;
  if (decoderUnavailable) return HEIC_TASK_ROUTES.REJECT;
  if (task.kind === TASK_KINDS.FULL || nativeHeicRejected) {
    return HEIC_TASK_ROUTES.WASM;
  }
  return HEIC_TASK_ROUTES.NATIVE;
}

export function routeHeicTasks(tasks, status = {}) {
  const accepted = [];
  const rejected = [];
  for (const task of tasks ?? []) {
    const route = resolveHeicTaskRoute(task, status);
    if (route === HEIC_TASK_ROUTES.REJECT) {
      rejected.push(task);
    } else {
      accepted.push({ ...task, usesWasm: route === HEIC_TASK_ROUTES.WASM });
    }
  }
  return { accepted, rejected };
}

function resolveIndexByPath(context) {
  return context?.indexByPath instanceof Map ? context.indexByPath : null;
}

function resolveContextBounds(context = {}) {
  const anchorIndex = Number.isInteger(context.anchorIndex)
    ? context.anchorIndex
    : 0;
  const direction = context.direction === -1 ? -1 : 1;
  const visibleStart = Number.isInteger(context.visibleStart)
    ? context.visibleStart
    : anchorIndex;
  const visibleEnd = Number.isInteger(context.visibleEnd)
    ? context.visibleEnd
    : visibleStart + 1;
  const screenSpan = Math.max(1, visibleEnd - visibleStart);
  const nearbyStart = Number.isInteger(context.nearbyStart)
    ? context.nearbyStart
    : Math.max(0, visibleStart - screenSpan * NEARBY_SCREENS);
  const nearbyEnd = Number.isInteger(context.nearbyEnd)
    ? context.nearbyEnd
    : visibleEnd + screenSpan * NEARBY_SCREENS;

  return {
    anchorIndex,
    direction,
    nextIndex: anchorIndex + direction,
    visibleStart,
    visibleEnd,
    nearbyStart,
    nearbyEnd,
  };
}

function resolveTaskIndex(task, indexByPath) {
  if (indexByPath) {
    return indexByPath.has(task.path) ? indexByPath.get(task.path) : undefined;
  }
  return Number.isInteger(task.index) ? task.index : undefined;
}

function evaluateTask(task, bounds, indexByPath) {
  const index = resolveTaskIndex(task, indexByPath);

  if (task.kind === TASK_KINDS.FULL) {
    if (index === undefined) return null;
    if (index === bounds.anchorIndex) {
      return { priority: PRIORITIES.P0, index, distance: 0, isForward: true };
    }
    if (index === bounds.nextIndex && index >= 0) {
      return { priority: PRIORITIES.P2, index, distance: 1, isForward: true };
    }
    return null;
  }

  if (index === undefined) {
    return {
      priority: PRIORITIES.P3,
      index: undefined,
      sortIndex: Number.MAX_SAFE_INTEGER,
      distance: Number.MAX_SAFE_INTEGER,
      isForward: false,
    };
  }

  const delta = index - bounds.anchorIndex;
  const distance = Math.abs(delta);
  const isForward = delta === 0 || delta * bounds.direction > 0;

  if (
    index === bounds.anchorIndex ||
    (index >= bounds.visibleStart && index < bounds.visibleEnd)
  ) {
    return {
      priority: PRIORITIES.P1,
      index,
      sortIndex: index,
      distance,
      isForward,
    };
  }

  if (index >= bounds.nearbyStart && index < bounds.nearbyEnd) {
    return {
      priority: PRIORITIES.P2,
      index,
      sortIndex: index,
      distance,
      isForward,
    };
  }

  return {
    priority: PRIORITIES.P3,
    index,
    sortIndex: index,
    distance,
    isForward,
  };
}

export function classifyTaskPriority(task, context = {}) {
  const normalizedTask = {
    ...task,
    path: normalizeRelativePath(task.path),
  };
  const bounds = resolveContextBounds(context);
  const indexByPath = resolveIndexByPath(context);
  const evaluation = evaluateTask(normalizedTask, bounds, indexByPath);
  return evaluation ? evaluation.priority : null;
}

function compareByPriority(priority, a, b) {
  if (priority === PRIORITIES.P0) return 0;

  if (priority === PRIORITIES.P2) {
    const aIsFull = a.kind === TASK_KINDS.FULL ? 0 : 1;
    const bIsFull = b.kind === TASK_KINDS.FULL ? 0 : 1;
    if (aIsFull !== bIsFull) return aIsFull - bIsFull;

    // For P2 thumbnails, preload ahead in the travel direction before behind.
    if (a._isForward !== b._isForward) return a._isForward ? -1 : 1;
    if (a._distance !== b._distance) return a._distance - b._distance;
    return a._index - b._index;
  }

  // P1 and P3: closest from anchor first, with travel-direction side preferred on ties.
  if (a._distance !== b._distance) return a._distance - b._distance;
  if (a._isForward !== b._isForward) return a._isForward ? -1 : 1;
  return a._index - b._index;
}

function createQueueEntry(
  task,
  {
    priority,
    index = task.index,
    sortIndex = index,
    distance = 0,
    isForward = true,
  },
) {
  return {
    key: task.key,
    path: normalizeRelativePath(task.path),
    kind: task.kind,
    isHeicFile: task.isHeicFile,
    usesWasm: task.usesWasm,
    index,
    priority,
    _index: sortIndex ?? Number.MAX_SAFE_INTEGER,
    _distance: distance,
    _isForward: isForward,
  };
}

function attachOrderFields(task, evaluation) {
  return createQueueEntry(task, {
    priority: evaluation.priority,
    index: evaluation.index,
    sortIndex: evaluation.sortIndex ?? evaluation.index,
    distance: evaluation.distance,
    isForward: evaluation.isForward,
  });
}

function stripInternalFields(entry) {
  return {
    key: entry.key,
    path: entry.path,
    kind: entry.kind,
    isHeicFile: entry.isHeicFile,
    usesWasm: entry.usesWasm,
    index: entry.index,
    priority: entry.priority,
  };
}

export function createQueueState({
  maxConcurrency = MAX_POOL_SIZE,
  maxHeicConcurrency = MAX_CONCURRENT_HEIC,
} = {}) {
  return {
    maxConcurrency,
    maxHeicConcurrency,
    buckets: [[], [], [], []],
    pendingKeys: new Set(),
    running: new Map(),
    runningHeicCount: 0,
  };
}

function mergeSortedBucket(priority, existing, incoming) {
  if (incoming.length === 0) return existing;
  if (incoming.length > 1) {
    incoming.sort((a, b) => compareByPriority(priority, a, b));
  }
  if (existing.length === 0) return incoming;

  const merged = new Array(existing.length + incoming.length);
  let i = 0;
  let j = 0;
  let out = 0;

  while (i < existing.length && j < incoming.length) {
    if (compareByPriority(priority, existing[i], incoming[j]) <= 0) {
      merged[out] = existing[i];
      i += 1;
    } else {
      merged[out] = incoming[j];
      j += 1;
    }
    out += 1;
  }

  while (i < existing.length) {
    merged[out] = existing[i];
    i += 1;
    out += 1;
  }

  while (j < incoming.length) {
    merged[out] = incoming[j];
    j += 1;
    out += 1;
  }

  return merged;
}

export function enqueueTasksWithResult(state, tasks, context = {}) {
  if (!Array.isArray(tasks) || tasks.length === 0) {
    return { state, dropped: [] };
  }

  const bounds = resolveContextBounds(context);
  const indexByPath = resolveIndexByPath(context);
  const incomingByPriority = [[], [], [], []];
  const nextPendingKeys = new Set(state.pendingKeys);
  const dropped = [];
  let addedAny = false;

  for (const rawTask of tasks) {
    const path = normalizeRelativePath(rawTask.path);
    const kind = rawTask.kind;
    if (kind !== TASK_KINDS.FULL && kind !== TASK_KINDS.THUMB) {
      throw new TypeError(`Unsupported task kind: ${String(kind)}.`);
    }

    const key = createTaskKey(path, kind);
    if (nextPendingKeys.has(key) || state.running.has(key)) {
      continue;
    }

    const baseTask = {
      key,
      path,
      kind,
      isHeicFile: Boolean(rawTask.isHeicFile),
      usesWasm: Boolean(rawTask.usesWasm),
      index: rawTask.index,
    };

    const evaluation = evaluateTask(baseTask, bounds, indexByPath);
    if (!evaluation) {
      dropped.push(baseTask);
      continue;
    }

    incomingByPriority[evaluation.priority].push(
      attachOrderFields(baseTask, evaluation),
    );
    nextPendingKeys.add(key);
    addedAny = true;
  }

  if (!addedAny) return { state, dropped };

  const nextBuckets = [
    mergeSortedBucket(0, state.buckets[0], incomingByPriority[0]),
    mergeSortedBucket(1, state.buckets[1], incomingByPriority[1]),
    mergeSortedBucket(2, state.buckets[2], incomingByPriority[2]),
    mergeSortedBucket(3, state.buckets[3], incomingByPriority[3]),
  ];

  return {
    state: {
      ...state,
      buckets: nextBuckets,
      pendingKeys: nextPendingKeys,
    },
    dropped,
  };
}

export function enqueueTasks(state, tasks, context = {}) {
  return enqueueTasksWithResult(state, tasks, context).state;
}

export function enqueueTask(state, task, context = {}) {
  return enqueueTasks(state, [task], context);
}

export function restoreTask(state, task) {
  const priority = Number.isInteger(task?.priority)
    ? task.priority
    : PRIORITIES.P3;
  if (priority < PRIORITIES.P0 || priority > PRIORITIES.P3) return state;
  if (state.pendingKeys.has(task.key) || state.running.has(task.key))
    return state;

  const entry = createQueueEntry(
    {
      ...task,
      isHeicFile: Boolean(task.isHeicFile),
      usesWasm: Boolean(task.usesWasm),
    },
    {
      priority,
      sortIndex: task.index ?? Number.MAX_SAFE_INTEGER,
    },
  );

  const buckets = state.buckets.slice();
  buckets[priority] = mergeSortedBucket(priority, buckets[priority], [entry]);
  const pendingKeys = new Set(state.pendingKeys);
  pendingKeys.add(entry.key);
  return { ...state, buckets, pendingKeys };
}

export function reroutePendingHeicTasks(state, status = {}) {
  const buckets = [[], [], [], []];
  const rejected = [];
  for (let priority = 0; priority < state.buckets.length; priority += 1) {
    for (const task of state.buckets[priority]) {
      const route = resolveHeicTaskRoute(task, status);
      if (route === HEIC_TASK_ROUTES.REJECT) {
        rejected.push(stripInternalFields(task));
        continue;
      }
      buckets[priority].push({
        ...task,
        usesWasm: route === HEIC_TASK_ROUTES.WASM,
      });
    }
  }
  const pendingKeys = new Set(
    buckets.flatMap((bucket) => bucket.map((task) => task.key)),
  );
  return { state: { ...state, buckets, pendingKeys }, rejected };
}

export function reprioritizeQueue(state, context = {}) {
  const bounds = resolveContextBounds(context);
  const indexByPath = resolveIndexByPath(context);
  const nextBuckets = [[], [], [], []];
  const nextPendingKeys = new Set();

  for (let priority = 0; priority < 4; priority += 1) {
    const bucket = state.buckets[priority];
    for (let index = 0; index < bucket.length; index += 1) {
      const task = bucket[index];
      const evaluation = evaluateTask(task, bounds, indexByPath);
      if (!evaluation) continue;
      nextBuckets[evaluation.priority].push(
        attachOrderFields(task, evaluation),
      );
      nextPendingKeys.add(task.key);
    }
  }

  for (let priority = 0; priority < 4; priority += 1) {
    if (nextBuckets[priority].length > 1) {
      nextBuckets[priority].sort((a, b) => compareByPriority(priority, a, b));
    }
  }

  return {
    ...state,
    buckets: nextBuckets,
    pendingKeys: nextPendingKeys,
  };
}

export function dequeueNextTask(state) {
  if (state.running.size >= state.maxConcurrency) {
    return { state, task: null };
  }

  const canRunHeic = state.runningHeicCount < state.maxHeicConcurrency;

  for (let priority = 0; priority < 4; priority += 1) {
    const bucket = state.buckets[priority];
    const selectedIndex = bucket.findIndex(
      (entry) => canRunHeic || !entry.usesWasm,
    );
    if (selectedIndex === -1) continue;

    const selected = bucket[selectedIndex];
    const nextBuckets = state.buckets.slice();
    nextBuckets[priority] = [
      ...bucket.slice(0, selectedIndex),
      ...bucket.slice(selectedIndex + 1),
    ];

    const nextPendingKeys = new Set(state.pendingKeys);
    nextPendingKeys.delete(selected.key);

    const task = stripInternalFields(selected);
    const nextRunning = new Map(state.running);
    nextRunning.set(task.key, task);

    return {
      state: {
        ...state,
        buckets: nextBuckets,
        pendingKeys: nextPendingKeys,
        running: nextRunning,
        runningHeicCount: state.runningHeicCount + (task.usesWasm ? 1 : 0),
      },
      task,
    };
  }

  return { state, task: null };
}

export function completeTask(state, taskOrKey) {
  const key =
    typeof taskOrKey === 'string'
      ? taskOrKey
      : (taskOrKey.key ?? createTaskKey(taskOrKey.path, taskOrKey.kind));

  const runningTask = state.running.get(key);
  if (!runningTask) return state;

  const nextRunning = new Map(state.running);
  nextRunning.delete(key);

  return {
    ...state,
    running: nextRunning,
    runningHeicCount: Math.max(
      0,
      state.runningHeicCount - (runningTask.usesWasm ? 1 : 0),
    ),
  };
}

export function getPendingCount(state) {
  return (
    state.buckets[0].length +
    state.buckets[1].length +
    state.buckets[2].length +
    state.buckets[3].length
  );
}

export function listPendingTasks(state) {
  const result = [];
  for (let priority = 0; priority < 4; priority += 1) {
    for (const entry of state.buckets[priority]) {
      result.push(stripInternalFields(entry));
    }
  }
  return result;
}
