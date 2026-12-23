import { BehaviorSubject } from 'rxjs';

type PreloadTask = () => Promise<unknown>;
type PreloadPriority = 'intent' | 'idle';

export interface FeaturePreloadProgress {
  total: number;
  completed: number;
  completedFeatures: string[];
  loading: string | null;
  failed: string[];
  queued: string[];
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
const ownerFailed = new Set<string>();
const trainerFailed = new Set<string>();
let ownerLoading: string | null = null;
let trainerLoading: string | null = null;

const createProgress = (
  queue: PreloadEntry[],
  loaded: Set<string>,
  pending: Set<string>,
  failed: Set<string>,
  loading: string | null
): FeaturePreloadProgress => ({
  total: loaded.size + pending.size + failed.size,
  completed: loaded.size,
  completedFeatures: [...loaded],
  loading,
  failed: [...failed],
  queued: queue.map(entry => entry.key)
});

const ownerProgress = new BehaviorSubject<FeaturePreloadProgress>({
  total: 0, completed: 0, completedFeatures: [], loading: null, failed: [], queued: []
});
const trainerProgress = new BehaviorSubject<FeaturePreloadProgress>({
  total: 0, completed: 0, completedFeatures: [], loading: null, failed: [], queued: []
});

export const ownerPreloadProgress$ = ownerProgress.asObservable();
export const trainerPreloadProgress$ = trainerProgress.asObservable();

const queueOneAtATime = (
  queue: PreloadEntry[],
  loaded: Set<string>,
  pending: Set<string>,
  failed: Set<string>,
  key: string,
  task: PreloadTask,
  priority: PreloadPriority,
  publish: (loading: string | null) => void,
  loading: string | null
): void => {
  if (loaded.has(key)) return;
  if (pending.has(key)) {
    if (priority === 'intent') {
      const queuedIndex = queue.findIndex(entry => entry.key === key);
      if (queuedIndex > 0) {
        queue.unshift(...queue.splice(queuedIndex, 1));
        publish(loading);
      }
    }
    return;
  }
  failed.delete(key);
  pending.add(key);
  const entry = { key, task };
  if (priority === 'intent') queue.unshift(entry);
  else queue.push(entry);
  publish(loading);
};

let ownerQueueRunning = false;
let trainerQueueRunning = false;

const drainQueue = async (
  queue: PreloadEntry[],
  loaded: Set<string>,
  pending: Set<string>,
  failed: Set<string>,
  setRunning: (value: boolean) => void,
  publish: (loading: string | null) => void
): Promise<void> => {
  setRunning(true);
  while (queue.length) {
    const entry = queue.shift();
    if (!entry) continue;
    publish(entry.key);
    try {
      await entry.task();
      loaded.add(entry.key);
      failed.delete(entry.key);
    } catch (error) {
      failed.add(entry.key);
      console.warn('Feature preload failed; navigation can retry the feature.', error);
    } finally {
      pending.delete(entry.key);
      publish(null);
    }
  }
  setRunning(false);
  publish(null);
};

const publishOwnerProgress = (loading: string | null): void => {
  ownerLoading = loading;
  ownerProgress.next(createProgress(ownerTaskQueue, ownerLoaded, ownerPending, ownerFailed, ownerLoading));
};

const publishTrainerProgress = (loading: string | null): void => {
  trainerLoading = loading;
  trainerProgress.next(createProgress(trainerTaskQueue, trainerLoaded, trainerPending, trainerFailed, trainerLoading));
};

export const preloadOwnerFeature = (
  featureName: string,
  task: PreloadTask,
  priority: PreloadPriority = 'intent'
): void => {
  queueOneAtATime(
    ownerTaskQueue, ownerLoaded, ownerPending, ownerFailed,
    `owner:${featureName}`, task, priority, publishOwnerProgress, ownerLoading
  );
};

export const drainOwnerPreloads = (): void => {
  if (!ownerQueueRunning) {
    void drainQueue(
      ownerTaskQueue, ownerLoaded, ownerPending, ownerFailed,
      value => { ownerQueueRunning = value; }, publishOwnerProgress
    );
  }
};

export const preloadTrainerFeature = (
  featureName: string,
  task: PreloadTask,
  priority: PreloadPriority = 'intent'
): void => {
  queueOneAtATime(
    trainerTaskQueue, trainerLoaded, trainerPending, trainerFailed,
    `trainer:${featureName}`, task, priority, publishTrainerProgress, trainerLoading
  );
};

export const drainTrainerPreloads = (): void => {
  if (!trainerQueueRunning) {
    void drainQueue(
      trainerTaskQueue, trainerLoaded, trainerPending, trainerFailed,
      value => { trainerQueueRunning = value; }, publishTrainerProgress
    );
  }
};

const cancelQueuedPreloads = (
  queue: PreloadEntry[],
  pending: Set<string>,
  publish: (loading: string | null) => void,
  loading: string | null
): void => {
  for (const entry of queue.splice(0)) pending.delete(entry.key);
  publish(loading);
};

export const cancelOwnerPreloads = (): void =>
  cancelQueuedPreloads(ownerTaskQueue, ownerPending, publishOwnerProgress, ownerLoading);

export const cancelTrainerPreloads = (): void =>
  cancelQueuedPreloads(trainerTaskQueue, trainerPending, publishTrainerProgress, trainerLoading);
