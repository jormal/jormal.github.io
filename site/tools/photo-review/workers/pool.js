import {
  calculatePoolSize,
  completeTask,
  createQueueState,
  dequeueNextTask,
  enqueueTask,
  enqueueTasks,
  getPendingCount,
  reprioritizeQueue,
} from '../core/queue.js';

export function createThumbnailWorkerPool({ resolveFile, onTaskResult } = {}) {
  const poolSize = calculatePoolSize(
    typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 1,
  );

  let queueState = createQueueState({ maxConcurrency: poolSize });
  let slots = [];
  let generation = 0;
  let nextRequestId = 1;

  const spawnWorkerForSlot = (slot, slotGeneration) => {
    const worker = new Worker(
      new URL('./thumbnail.worker.js', import.meta.url),
      { type: 'module' },
    );

    const handleWorkerCrash = (reason) => {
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

      slot.worker = spawnWorkerForSlot(slot, slotGeneration);

      if (failedTask) {
        queueState = completeTask(queueState, failedTask);
        onTaskResult?.({
          task: failedTask,
          ok: false,
          blob: null,
          reason,
        });
      }

      pump();
    };

    worker.onmessage = (event) => {
      if (slotGeneration !== generation || slot.worker !== worker) return;
      const data = event?.data;
      if (!data || data.id !== slot.requestId || !slot.currentTask) return;

      const finishedTask = slot.currentTask;
      slot.currentTask = null;
      slot.requestId = 0;
      slot.busy = false;

      queueState = completeTask(queueState, finishedTask);
      onTaskResult?.({
        task: finishedTask,
        ok: Boolean(data.ok && data.blob),
        blob: data.ok ? (data.blob ?? null) : null,
        width: data.ok ? (data.width ?? null) : null,
        height: data.ok ? (data.height ?? null) : null,
        reason: data.ok ? '' : (data.reason ?? 'Thumbnail generation failed.'),
      });

      pump();
    };

    worker.onerror = (event) => {
      const reason =
        event && typeof event.message === 'string' && event.message
          ? event.message
          : 'Thumbnail worker crashed.';
      handleWorkerCrash(reason);
    };

    worker.onmessageerror = () => {
      handleWorkerCrash('Thumbnail worker message deserialization failed.');
    };

    return worker;
  };

  const ensureWorkers = () => {
    if (slots.length > 0) return;
    const currentGeneration = generation;
    for (let index = 0; index < poolSize; index += 1) {
      const slot = {
        worker: null,
        busy: false,
        currentTask: null,
        requestId: 0,
      };
      slot.worker = spawnWorkerForSlot(slot, currentGeneration);
      slots.push(slot);
    }
  };

  const dispatchToSlot = async (slot, task, taskGeneration) => {
    const requestId = nextRequestId;
    nextRequestId += 1;

    slot.busy = true;
    slot.currentTask = task;
    slot.requestId = requestId;

    let file = null;
    try {
      file = await resolveFile?.(task.path);
    } catch (error) {
      if (taskGeneration !== generation || slot.requestId !== requestId) return;
      slot.busy = false;
      slot.currentTask = null;
      slot.requestId = 0;
      queueState = completeTask(queueState, task);
      onTaskResult?.({
        task,
        ok: false,
        blob: null,
        reason:
          error instanceof Error && error.message
            ? error.message
            : 'Failed to read photo file.',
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
      onTaskResult?.({
        task,
        ok: false,
        blob: null,
        reason: 'Photo file is unavailable.',
      });
      pump();
      return;
    }

    try {
      slot.worker.postMessage({ id: requestId, file });
    } catch (error) {
      if (taskGeneration !== generation || slot.requestId !== requestId) return;
      slot.busy = false;
      slot.currentTask = null;
      slot.requestId = 0;
      queueState = completeTask(queueState, task);
      onTaskResult?.({
        task,
        ok: false,
        blob: null,
        reason:
          error instanceof Error && error.message
            ? error.message
            : 'Failed to dispatch task to worker.',
      });
      pump();
    }
  };

  const pump = () => {
    if (slots.length === 0) return;

    const currentGeneration = generation;
    for (const slot of slots) {
      if (slot.busy) continue;
      const step = dequeueNextTask(queueState);
      if (!step.task) break;
      queueState = step.state;
      void dispatchToSlot(slot, step.task, currentGeneration);
    }
  };

  const enqueue = (tasks, context) => {
    if (!Array.isArray(tasks) || tasks.length === 0) return;
    queueState = enqueueTasks(queueState, tasks, context);
    if (getPendingCount(queueState) > 0) {
      ensureWorkers();
      pump();
    }
  };

  const enqueueOne = (task, context) => {
    if (!task) return;
    queueState = enqueueTask(queueState, task, context);
    if (getPendingCount(queueState) > 0) {
      ensureWorkers();
      pump();
    }
  };

  const reprioritize = (context) => {
    if (getPendingCount(queueState) === 0) return;
    queueState = reprioritizeQueue(queueState, context);
    pump();
  };

  const reset = () => {
    generation += 1;
    for (const slot of slots) {
      slot.busy = false;
      slot.currentTask = null;
      slot.requestId = 0;
      try {
        slot.worker?.terminate();
      } catch {
        // Ignore termination failures during teardown.
      }
    }
    slots = [];
    queueState = createQueueState({ maxConcurrency: poolSize });
  };

  return {
    poolSize,
    enqueue,
    enqueueOne,
    reprioritize,
    reset,
  };
}
