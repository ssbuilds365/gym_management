import {
  canPreloadOnIdle,
  drainTrainerPreloads,
  preloadTrainerFeature
} from './feature-preloader';

describe('feature preloader', () => {
  it('skips idle downloads on mobile or constrained networks', () => {
    expect(canPreloadOnIdle({ mobile: true })).toBe(false);
    expect(canPreloadOnIdle({ mobile: false, saveData: true })).toBe(false);
    expect(canPreloadOnIdle({ mobile: false, effectiveType: '2g' })).toBe(false);
    expect(canPreloadOnIdle({ mobile: false, downlink: 0.5 })).toBe(false);
    expect(canPreloadOnIdle({ mobile: false, effectiveType: '4g', downlink: 10 })).toBe(true);
  });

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
});
