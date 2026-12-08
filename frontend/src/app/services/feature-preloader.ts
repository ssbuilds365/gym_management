type PreloadTask = () => Promise<unknown>;

const ownerTaskQueue: PreloadTask[] = [];
const trainerTaskQueue: PreloadTask[] = [];
const ownerLoaded = new Set<string>();
const trainerLoaded = new Set<string>();

const queueOneAtATime = (
  queue: PreloadTask[],
  loaded: Set<string>,
  key: string,
  task: PreloadTask
): void => {
  if (loaded.has(key) || queue.length >= 2) return;
  queue.push(async () => {
    loaded.add(key);
    await task();
  });
};

let ownerQueueRunning = false;
let trainerQueueRunning = false;

const drainQueue = async (
  queue: PreloadTask[],
  setRunning: (value: boolean) => void
): Promise<void> => {
  setRunning(true);
  while (queue.length) {
    const task = queue.shift();
    if (!task) continue;
    try {
      await task();
    } catch {
      // Navigation will surface its normal route/module error state.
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

export const preloadOwnerFeature = (featureName: string, task: PreloadTask): void => {
  queueOneAtATime(ownerTaskQueue, ownerLoaded, `owner:${featureName}`, task);
};

export const drainOwnerPreloads = (): void => {
  if (!ownerQueueRunning) {
    void drainQueue(ownerTaskQueue, value => { ownerQueueRunning = value; });
  }
};

export const preloadTrainerFeature = (featureName: string, task: PreloadTask): void => {
  queueOneAtATime(trainerTaskQueue, trainerLoaded, `trainer:${featureName}`, task);
};

export const drainTrainerPreloads = (): void => {
  if (!trainerQueueRunning) {
    void drainQueue(trainerTaskQueue, value => { trainerQueueRunning = value; });
  }
};

export const scheduleIdlePreloads = (tasks: Array<() => void>): void => {
  let index = 0;
  const runNext = () => {
    if (index >= tasks.length) return;
    tasks[index++]();
    scheduleIdle(runNext);
  };
  scheduleIdle(runNext);
};
