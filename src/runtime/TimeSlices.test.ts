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
    expect(longest).toBeLessThan(4.5);
  });

  it('maps in order, and pauses as it goes', async () => {
    const { clock, pause, slices: work } = slices();
    let since = clock.now;
    let longest = 0;
    pause.mockImplementation(async () => { longest = Math.max(longest, clock.now - since); since = clock.now; });
    const input = Array.from({ length: 1000 }, (_, index) => index);
    await expect(work.map(input, (value) => { clock.now += 0.02; return value * 2; })).resolves.toEqual(input.map((value) => value * 2));
    expect(pause.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(longest).toBeLessThan(4.5);
    await expect(work.map([], () => 1)).resolves.toEqual([]);
  });

  it('stops a map that is cancelled, at its next pause', async () => {
    const { clock, pause, slices: work } = slices();
    const cancelled = new AbortController();
    pause.mockImplementation(async () => { cancelled.abort(new Error('left')); });
    const make = vi.fn(() => { clock.now += 1; });
    await expect(work.map(Array.from({ length: 1000 }), make, cancelled.signal)).rejects.toThrow('left');
    expect(make.mock.calls.length).toBeLessThan(20);
    const already = vi.fn();
    await expect(work.map([1], already, cancelled.signal)).rejects.toThrow('left');
    expect(already).not.toHaveBeenCalled();
  });

  it('gives work done side by side one budget between them, not one each', async () => {
    // A host may run everything that waits back to back, before it draws again.
    const waiting: Array<() => void> = [];
    let now = 0;
    const work = new TimeSlices(() => now, () => new Promise((resolve) => { waiting.push(resolve); }), 4);
    let left = 4;
    const worker = async () => {
      for (let step = 0; step < 100; step += 1) {
        now += 0.1;
        if (work.due()) await work.pause();
      }
      left -= 1;
    };
    const done = Promise.all([worker(), worker(), worker(), worker()]);
    let longest = 0;
    while (left > 0) {
      const before = now;
      for (const release of waiting.splice(0)) {
        release();
        await new Promise((resolve) => { setTimeout(resolve, 0); });
      }
      longest = Math.max(longest, now - before);
    }
    await done;
    expect(now).toBeCloseTo(40);
    expect(longest).toBeLessThan(5);
  });

  it('can pause again after the host failed to', async () => {
    let fails = true;
    const work = new TimeSlices(() => 0, async () => { if (fails) throw new Error('host'); });
    await expect(work.pause()).rejects.toThrow('host');
    fails = false;
    await expect(work.pause()).resolves.toBeUndefined();
  });
});
