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
let ownerDrainPromise: Promise<void> | null = null;
let trainerDrainPromise: Promise<void> | null = null;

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

const queueFeature = (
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

const drainQueue = async (
  queue: PreloadEntry[],
  loaded: Set<string>,
  pending: Set<string>,
  failed: Set<string>,
  publish: (loading: string | null) => void
): Promise<void> => {
  const errors: unknown[] = [];
  const active = new Set<string>();

  while (queue.length) {
    const batch = queue.splice(0);
    for (const entry of batch) active.add(entry.key);
    publish(active.values().next().value || null);

    await Promise.all(batch.map(async entry => {
      try {
        await entry.task();
        loaded.add(entry.key);
        failed.delete(entry.key);
      } catch (error) {
        failed.add(entry.key);
        errors.push(error);
        console.warn('Feature preload failed; retry the affected feature.', error);
      } finally {
        active.delete(entry.key);
        pending.delete(entry.key);
        publish(active.values().next().value || null);
      }
    }));
  }

  publish(null);
  if (errors.length) {
    throw new Error(`Failed to preload ${errors.length} feature module${errors.length === 1 ? '' : 's'}.`);
  }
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
  queueFeature(
    ownerTaskQueue, ownerLoaded, ownerPending, ownerFailed,
    `owner:${featureName}`, task, priority, publishOwnerProgress, ownerLoading
  );
};

export const drainOwnerPreloads = (): Promise<void> => {
  if (ownerDrainPromise) return ownerDrainPromise;
  if (!ownerTaskQueue.length) return Promise.resolve();

  const drain = drainQueue(
    ownerTaskQueue, ownerLoaded, ownerPending, ownerFailed, publishOwnerProgress
  );
  ownerDrainPromise = drain;
  void drain.then(
    () => { if (ownerDrainPromise === drain) ownerDrainPromise = null; },
    () => { if (ownerDrainPromise === drain) ownerDrainPromise = null; }
  );
  return drain;
};

export const preloadTrainerFeature = (
  featureName: string,
  task: PreloadTask,
  priority: PreloadPriority = 'intent'
): void => {
  queueFeature(
    trainerTaskQueue, trainerLoaded, trainerPending, trainerFailed,
    `trainer:${featureName}`, task, priority, publishTrainerProgress, trainerLoading
  );
};

export const drainTrainerPreloads = (): Promise<void> => {
  if (trainerDrainPromise) return trainerDrainPromise;
  if (!trainerTaskQueue.length) return Promise.resolve();

  const drain = drainQueue(
    trainerTaskQueue, trainerLoaded, trainerPending, trainerFailed, publishTrainerProgress
  );
  trainerDrainPromise = drain;
  void drain.then(
    () => { if (trainerDrainPromise === drain) trainerDrainPromise = null; },
    () => { if (trainerDrainPromise === drain) trainerDrainPromise = null; }
  );
  return drain;
};
