import { describe, expect, it, vi } from 'vitest';
import { TimeSlices } from './TimeSlices.js';

function slices() {
  const clock = { now: 100 };
  const pause = vi.fn(async () => { clock.now += 50; });
  return { clock, pause, slices: new TimeSlices(() => clock.now, pause, 4) };
}

describe('TimeSlices', () => {
  it('is due once the budget is spent, and starts it again after a pause', async () => {
    const { clock, pause, slices: work } = slices();
    await work.pause();
    expect(work.due()).toBe(false);
    clock.now += 3;
    expect(work.due()).toBe(false);
    clock.now += 1;
    expect(work.due()).toBe(true);
    await work.pause();
    expect(pause).toHaveBeenCalledTimes(2);
    expect(work.due()).toBe(false);
  });

  it('ends work cancelled while it paused, with the reason or an AbortError', async () => {
    const { slices: work } = slices();
    const cancelled = new AbortController();
    const paused = work.pause(cancelled.signal);
    cancelled.abort(new Error('left'));
    await expect(paused).rejects.toThrow('left');
    await expect(work.pause({ aborted: true } as AbortSignal)).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('sorts as Array.sort does, keeping ties in order, and pauses as it goes', async () => {
    const { clock, pause, slices: work } = slices();
    let since = clock.now;
    let longest = 0;
    pause.mockImplementation(async () => { longest = Math.max(longest, clock.now - since); since = clock.now; });
    const input = Array.from({ length: 1000 }, (_, index) => ({ key: (index * 7919) % 100, index }));
    const compare = (a: { key: number }, b: { key: number }) => { clock.now += 0.01; return a.key - b.key; };
    for (const count of [0, 1, 2, 31, 32, 33, 97, 1000]) {
      const some = input.slice(0, count);
      await expect(work.sort(some, compare)).resolves.toEqual([...some].sort((a, b) => a.key - b.key));
      expect(some).toEqual(input.slice(0, count));
    }
    expect(pause.mock.calls.length).toBeGreaterThan(10);
    // The budget, and at most one run or stretch of merging over it.
    expect(longest).toBeLessThan(7);
  });
});
