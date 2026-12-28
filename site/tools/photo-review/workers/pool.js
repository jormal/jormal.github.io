import {
  MAX_CONCURRENT_HEIC,
  calculatePoolSize,
  completeTask,
  createQueueState,
  dequeueNextTask,
  enqueueTasksWithResult,
  getPendingCount,
  listPendingTasks,
  reroutePendingHeicTasks,
  restoreTask,
  routeHeicTasks,
  reprioritizeQueue,
} from '../core/queue.js';

const WORKER_KINDS = Object.freeze({
  THUMBNAIL: 'thumbnail',
  HEIC: 'heic',
});

const WORKER_PATHS = Object.freeze({
  [WORKER_KINDS.THUMBNAIL]: './thumbnail.worker.js',
  [WORKER_KINDS.HEIC]: './heic.worker.js',
});

export function createPhotoWorkerPool({ resolveFile } = {}) {
  const poolSize = calculatePoolSize(
    typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 1,
  );
  const maxHeicWorkers = Math.min(poolSize, MAX_CONCURRENT_HEIC);
  let queueState = createQueueState({ maxConcurrency: poolSize });
  let thumbnailSlots = [];
  let heicSlots = [];
  let generation = 0;
  let nextRequestId = 1;
  let nativeHeicRejected = false;
  let decoderUnavailable = false;
  const listeners = new Set();

  const decoderStatus = () => ({ nativeHeicRejected, decoderUnavailable });
  const notify = (result) => listeners.forEach((listener) => listener(result));
  const notifyDecoderUnavailable = (tasks) => {
    for (const task of tasks) {
      notify({
        task,
        ok: false,
        code: 'decoder-load',
        reason: 'HEIC decoder could not be loaded.',
      });
    }
  };
  const reroutePending = () => {
    const result = reroutePendingHeicTasks(queueState, decoderStatus());
    queueState = result.state;
    notifyDecoderUnavailable(result.rejected);
  };

  const spawnWorkerForSlot = (slot, slotGeneration) => {
    const worker = new Worker(
      new URL(WORKER_PATHS[slot.kind], import.meta.url),
      {
        type: 'module',
      },
    );
    const crash = (reason) => {
      if (slotGeneration !== generation || slot.worker !== worker) return;
      const failedTask = slot.currentTask;
      slot.currentTask = null;
      slot.requestId = 0;
      slot.busy = false;
      try {
        worker.terminate();
      } catch {
        // Ignore termination failures on an already-dead worker.
      }
      slot.worker = null;
      if (failedTask) {
        queueState = completeTask(queueState, failedTask);
        notify({ task: failedTask, ok: false, code: 'worker-crash', reason });
      }
      pump();
    };

    worker.onmessage = (event) => {
      if (slotGeneration !== generation || slot.worker !== worker) return;
      const data = event?.data;
      if (!data || data.id !== slot.requestId || !slot.currentTask) return;
      const task = slot.currentTask;
      slot.currentTask = null;
      slot.requestId = 0;
      slot.busy = false;
      queueState = completeTask(queueState, task);

      if (data.fallback) {
        notify({ task, ok: false, fallback: true });
        nativeHeicRejected = true;
        reroutePending();
        const { accepted } = routeHeicTasks([task], decoderStatus());
        if (accepted[0]) queueState = restoreTask(queueState, accepted[0]);
      } else {
        const result = {
          task,
          ok: Boolean(data.ok),
          blob: data.ok ? (data.blob ?? null) : null,
          bitmap: data.ok ? (data.bitmap ?? null) : null,
          width: data.ok ? (data.width ?? null) : null,
          height: data.ok ? (data.height ?? null) : null,
          code: data.ok ? '' : (data.code ?? 'decode'),
          reason: data.ok ? '' : (data.reason ?? 'Photo decoding failed.'),
          usedWasm: Boolean(data.usedWasm),
          durationMs: data.durationMs ?? null,
        };
        if (result.code === 'decoder-load') {
          decoderUnavailable = true;
          reroutePending();
        }
        notify(result);
      }
      pump();
    };
    worker.onerror = (event) =>
      crash(event?.message || 'Photo worker crashed.');
    worker.onmessageerror = () => {
      crash('Photo worker message deserialization failed.');
    };
    return worker;
  };

  const getSlot = (usesWasm) => {
    const slots = usesWasm ? heicSlots : thumbnailSlots;
    const limit = usesWasm ? maxHeicWorkers : poolSize;
    const idle = slots.find((slot) => !slot.busy);
    if (idle) {
      if (idle.worker) return { slot: idle, error: null };
      try {
        idle.worker = spawnWorkerForSlot(idle, generation);
        return { slot: idle, error: null };
      } catch (error) {
        return { slot: null, error };
      }
    }
    if (slots.length >= limit) return null;
    const slot = {
      kind: usesWasm ? WORKER_KINDS.HEIC : WORKER_KINDS.THUMBNAIL,
      worker: null,
      busy: false,
      currentTask: null,
      requestId: 0,
    };
    try {
      slot.worker = spawnWorkerForSlot(slot, generation);
      slots.push(slot);
      return { slot, error: null };
    } catch (error) {
      return { slot: null, error };
    }
  };

  const dispatch = async (slot, task, taskGeneration) => {
    const requestId = nextRequestId++;
    slot.busy = true;
    slot.currentTask = task;
    slot.requestId = requestId;
    let file;
    try {
      file = await resolveFile?.(task.path);
    } catch (error) {
      if (taskGeneration !== generation || slot.requestId !== requestId) return;
      slot.busy = false;
      slot.currentTask = null;
      slot.requestId = 0;
      queueState = completeTask(queueState, task);
      notify({
        task,
        ok: false,
        code: 'file-read',
        reason:
          error instanceof Error ? error.message : 'Failed to read photo file.',
      });
      pump();
      return;
    }
    if (taskGeneration !== generation || slot.requestId !== requestId) return;
    if (!file) {
      slot.busy = false;
      slot.currentTask = null;
      slot.requestId = 0;
      queueState = completeTask(queueState, task);
      notify({
        task,
        ok: false,
        code: 'file-read',
        reason: 'Photo file is unavailable.',
      });
      pump();
      return;
    }
    try {
      slot.worker.postMessage({
        id: requestId,
        file,
        kind: task.kind,
        isHeicFile: task.isHeicFile,
      });
    } catch (error) {
      if (taskGeneration !== generation || slot.requestId !== requestId) return;
      slot.busy = false;
      slot.currentTask = null;
      slot.requestId = 0;
      queueState = completeTask(queueState, task);
      notify({
        task,
        ok: false,
        code: 'dispatch',
        reason:
          error instanceof Error
            ? error.message
            : 'Failed to dispatch task to worker.',
      });
      pump();
    }
  };

  function pump() {
    const taskGeneration = generation;
    while (true) {
      const step = dequeueNextTask(queueState);
      if (!step.task) return;
      const slotResult = getSlot(step.task.usesWasm);
      if (!slotResult) return;
      if (!slotResult.slot) {
        queueState = completeTask(step.state, step.task);
        notify({
          task: step.task,
          ok: false,
          code: 'worker-create',
          reason:
            slotResult.error instanceof Error
              ? slotResult.error.message
              : 'Failed to create photo worker.',
        });
        continue;
      }
      queueState = step.state;
      void dispatch(slotResult.slot, step.task, taskGeneration);
    }
  }

  const enqueue = (tasks, context) => {
    if (!Array.isArray(tasks) || tasks.length === 0) return;
    const { accepted, rejected } = routeHeicTasks(tasks, decoderStatus());
    notifyDecoderUnavailable(rejected);
    const result = enqueueTasksWithResult(queueState, accepted, context);
    queueState = result.state;
    for (const task of result.dropped) {
      notify({ task, ok: false, cancelled: true });
    }
    if (getPendingCount(queueState) > 0) pump();
  };
  const reprioritize = (context) => {
    if (getPendingCount(queueState) === 0) return;
    const before = new Map(
      listPendingTasks(queueState).map((task) => [task.key, task]),
    );
    queueState = reprioritizeQueue(queueState, context);
    const after = new Set(listPendingTasks(queueState).map((task) => task.key));
    for (const key of before.keys()) {
      if (!after.has(key)) {
        notify({ task: before.get(key), ok: false, cancelled: true });
      }
    }
    pump();
  };
  const reset = () => {
    generation += 1;
    for (const slot of [...thumbnailSlots, ...heicSlots]) {
      slot.busy = false;
      slot.currentTask = null;
      slot.requestId = 0;
      try {
        slot.worker?.terminate();
      } catch {
        // Ignore termination failures during teardown.
      }
    }
    thumbnailSlots = [];
    heicSlots = [];
    nativeHeicRejected = false;
    decoderUnavailable = false;
    queueState = createQueueState({ maxConcurrency: poolSize });
  };

  return {
    poolSize,
    enqueue,
    reprioritize,
    reset,
    subscribe(listener) {
      if (typeof listener !== 'function') return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
