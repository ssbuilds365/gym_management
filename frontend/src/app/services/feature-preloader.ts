type PreloadTask = () => Promise<unknown>;
type PreloadPriority = 'intent' | 'idle';

export interface IdlePreloadConditions {
  mobile: boolean;
  saveData?: boolean;
  effectiveType?: string;
  downlink?: number;
}

interface PreloadEntry {
  key: string;
  task: PreloadTask;
}

const ownerTaskQueue: PreloadEntry[] = [];
const trainerTaskQueue: PreloadEntry[] = [];
const ownerLoaded = new Set<string>();
const trainerLoaded = new Set<string>();
const ownerPending = new Set<string>();
const trainerPending = new Set<string>();

const queueOneAtATime = (
  queue: PreloadEntry[],
  loaded: Set<string>,
  pending: Set<string>,
  key: string,
  task: PreloadTask,
  priority: PreloadPriority
): void => {
  if (loaded.has(key)) return;
  if (pending.has(key)) {
    if (priority === 'intent') {
      const queuedIndex = queue.findIndex(entry => entry.key === key);
      if (queuedIndex > 0) queue.unshift(...queue.splice(queuedIndex, 1));
    }
    return;
  }
  pending.add(key);
  const entry = { key, task };
  if (priority === 'intent') queue.unshift(entry);
  else queue.push(entry);
};

let ownerQueueRunning = false;
let trainerQueueRunning = false;

const drainQueue = async (
  queue: PreloadEntry[],
  loaded: Set<string>,
  pending: Set<string>,
  setRunning: (value: boolean) => void
): Promise<void> => {
  setRunning(true);
  while (queue.length) {
    const entry = queue.shift();
    if (!entry) continue;
    try {
      await entry.task();
      loaded.add(entry.key);
    } catch (error) {
      console.warn('Feature preload failed; navigation can retry the feature.', error);
    } finally {
      pending.delete(entry.key);
    }
  }
  setRunning(false);
};

const scheduleIdle = (callback: () => void): void => {
  const browser = globalThis as typeof globalThis & {
    requestIdleCallback?: (cb: () => void) => number;
  };
  if (typeof browser.requestIdleCallback === 'function') {
    browser.requestIdleCallback(callback);
  } else {
    setTimeout(callback, 800);
  }
};

export const canPreloadOnIdle = (conditions: IdlePreloadConditions): boolean =>
  !conditions.mobile &&
  !conditions.saveData &&
  !['slow-2g', '2g'].includes(conditions.effectiveType || '') &&
  !(typeof conditions.downlink === 'number' && conditions.downlink < 1);

export const preloadOwnerFeature = (
  featureName: string,
  task: PreloadTask,
  priority: PreloadPriority = 'intent'
): void => {
  queueOneAtATime(ownerTaskQueue, ownerLoaded, ownerPending, `owner:${featureName}`, task, priority);
};

export const drainOwnerPreloads = (): void => {
  if (!ownerQueueRunning) {
    void drainQueue(ownerTaskQueue, ownerLoaded, ownerPending, value => { ownerQueueRunning = value; });
  }
};

export const preloadTrainerFeature = (
  featureName: string,
  task: PreloadTask,
  priority: PreloadPriority = 'intent'
): void => {
  queueOneAtATime(trainerTaskQueue, trainerLoaded, trainerPending, `trainer:${featureName}`, task, priority);
};

export const drainTrainerPreloads = (): void => {
  if (!trainerQueueRunning) {
    void drainQueue(trainerTaskQueue, trainerLoaded, trainerPending, value => { trainerQueueRunning = value; });
  }
};

export const scheduleIdlePreloads = (tasks: Array<() => void>): void => {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
  const connection = (navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string; downlink?: number };
  }).connection;
  const mobile = window.matchMedia?.('(max-width: 767px)').matches === true ||
    window.matchMedia?.('(pointer: coarse)').matches === true;
  if (!canPreloadOnIdle({ mobile, ...connection })) return;

  let index = 0;
  const runNext = () => {
    if (index >= tasks.length) return;
    tasks[index++]();
    scheduleIdle(runNext);
  };
  scheduleIdle(runNext);
};
