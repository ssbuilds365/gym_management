import {
  drainOwnerPreloads,
  drainTrainerPreloads,
  ownerPreloadProgress$,
  preloadOwnerFeature,
  preloadTrainerFeature,
  trainerPreloadProgress$
} from './feature-preloader';

describe('feature preloader', () => {
  it('starts queued authorized modules in parallel and waits for every import', async () => {
    const calls: string[] = [];
    let finishFirst!: () => void;
    let finishSecond!: () => void;
    const firstTask = new Promise<void>(resolve => finishFirst = resolve);
    const secondTask = new Promise<void>(resolve => finishSecond = resolve);

    preloadTrainerFeature('spec-parallel-first', () => {
      calls.push('first');
      return firstTask;
    }, 'idle');
    preloadTrainerFeature('spec-parallel-second', () => {
      calls.push('second');
      return secondTask;
    }, 'idle');

    const drain = drainTrainerPreloads();
    expect(calls).toEqual(['first', 'second']);
    let settled = false;
    void drain.then(() => settled = true);
    await Promise.resolve();
    expect(settled).toBe(false);

    finishFirst();
    finishSecond();
    await drain;
    expect(settled).toBe(true);

    let progress = { completedFeatures: [] as string[] };
    trainerPreloadProgress$.subscribe(state => progress = state).unsubscribe();
    expect(progress.completedFeatures).toEqual(expect.arrayContaining([
      'trainer:spec-parallel-first',
      'trainer:spec-parallel-second'
    ]));
  });

  it('does not queue the same feature twice while it is pending', async () => {
    const load = vi.fn(async () => undefined);
    preloadTrainerFeature('spec-deduplicated', load);
    preloadTrainerFeature('spec-deduplicated', load);

    await drainTrainerPreloads();
    expect(load).toHaveBeenCalledOnce();
  });

  it('reports failed imports and retries them when requested again', async () => {
    const load = vi.fn()
      .mockRejectedValueOnce(new Error('temporary import failure'))
      .mockResolvedValueOnce(undefined);
    const progress: Array<{ failed: string[]; completed: number; completedFeatures: string[] }> = [];
    const subscription = ownerPreloadProgress$.subscribe(state =>
      progress.push({
        failed: state.failed,
        completed: state.completed,
        completedFeatures: state.completedFeatures
      })
    );
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    preloadOwnerFeature('spec-retry', load);
    await expect(drainOwnerPreloads()).rejects.toThrow('Failed to preload 1 feature module.');
    expect(progress.at(-1)?.failed).toContain('owner:spec-retry');

    preloadOwnerFeature('spec-retry', load);
    await expect(drainOwnerPreloads()).resolves.toBeUndefined();
    expect(progress.at(-1)?.failed).toEqual([]);
    expect(progress.at(-1)?.completedFeatures).toContain('owner:spec-retry');
    expect(load).toHaveBeenCalledTimes(2);
    expect(warning).toHaveBeenCalledOnce();

    subscription.unsubscribe();
    warning.mockRestore();
  });

  it('keeps Owner and Personal Trainer import queues independent', async () => {
    const ownerLoad = vi.fn(async () => undefined);
    const trainerLoad = vi.fn(async () => undefined);
    preloadOwnerFeature('spec-owner-scope', ownerLoad, 'idle');
    preloadTrainerFeature('spec-trainer-scope', trainerLoad, 'idle');

    await Promise.all([drainOwnerPreloads(), drainTrainerPreloads()]);

    expect(ownerLoad).toHaveBeenCalledOnce();
    expect(trainerLoad).toHaveBeenCalledOnce();
  });
});
