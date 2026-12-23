import {
  cancelTrainerPreloads,
  drainOwnerPreloads,
  drainTrainerPreloads,
  ownerPreloadProgress$,
  preloadOwnerFeature,
  preloadTrainerFeature
} from './feature-preloader';

describe('feature preloader', () => {
  it('runs queued tasks one at a time and prioritizes user intent', async () => {
    const calls: string[] = [];
    let finishFirst!: () => void;
    const firstTask = new Promise<void>(resolve => finishFirst = resolve);

    preloadTrainerFeature('spec-idle-first', () => {
      calls.push('idle-first');
      return firstTask;
    }, 'idle');
    preloadTrainerFeature('spec-idle-second', async () => {
      calls.push('idle-second');
    }, 'idle');
    drainTrainerPreloads();

    preloadTrainerFeature('spec-intent', async () => {
      calls.push('intent');
    }, 'intent');
    drainTrainerPreloads();
    expect(calls).toEqual(['idle-first']);

    finishFirst();
    await vi.waitFor(() => expect(calls).toEqual(['idle-first', 'intent', 'idle-second']));
  });

  it('does not queue the same feature twice while it is pending', async () => {
    const load = vi.fn(async () => undefined);
    preloadTrainerFeature('spec-deduplicated', load);
    preloadTrainerFeature('spec-deduplicated', load);
    drainTrainerPreloads();

    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
  });

  it('records failed imports and retries them when requested again', async () => {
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
    drainOwnerPreloads();
    await vi.waitFor(() => expect(progress.at(-1)?.failed).toContain('owner:spec-retry'));

    preloadOwnerFeature('spec-retry', load);
    drainOwnerPreloads();
    await vi.waitFor(() => {
      expect(progress.at(-1)?.failed).toEqual([]);
      expect(progress.at(-1)?.completedFeatures).toContain('owner:spec-retry');
    });

    expect(load).toHaveBeenCalledTimes(2);
    expect(warning).toHaveBeenCalledTimes(1);
    subscription.unsubscribe();
    warning.mockRestore();
  });

  it('cancels queued imports on logout without mixing role queues', async () => {
    const calls: string[] = [];
    let finishFirst!: () => void;
    const firstTask = new Promise<void>(resolve => finishFirst = resolve);
    const firstLoad = vi.fn(() => {
      calls.push('first');
      return firstTask;
    });
    const queuedLoad = vi.fn(() => {
      calls.push('queued');
      return Promise.resolve();
    });
    const ownerLoad = vi.fn(async () => calls.push('owner'));

    preloadTrainerFeature('spec-cancel-first', firstLoad, 'idle');
    preloadTrainerFeature('spec-cancel-queued', queuedLoad, 'idle');
    drainTrainerPreloads();
    preloadOwnerFeature('spec-owner-scope', ownerLoad, 'idle');
    drainOwnerPreloads();
    await vi.waitFor(() => expect(ownerLoad).toHaveBeenCalledOnce());

    cancelTrainerPreloads();
    finishFirst();
    await vi.waitFor(() => expect(calls).toContain('first'));

    expect(queuedLoad).not.toHaveBeenCalled();
    expect(calls).toContain('owner');
  });
});
