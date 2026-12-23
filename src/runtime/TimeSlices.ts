import { endIfAborted } from '../errors.js';

/** Short enough to leave most of a 60 Hz frame to the view. */
const DEFAULT_BUDGET_MS = 4;
/** Mapped, sorted or merged without looking at the clock. A comparison can be a slow native call. */
const RUN = 8;

/**
 * Long work done a few milliseconds at a time, so the thread that draws is
 * never held. Ask `due` after each small step, and `pause` when it is. Work
 * that shares one of these shares its budget, side by side too: all of it
 * waits for the same pause.
 */
export class TimeSlices {
  private since: number;
  private pausing?: Promise<void>;

  constructor(
    private readonly now: () => number,
    /** Lets the host do everything that is waiting. A resolved promise does not: it must be a new task. */
    private readonly yieldToHost: () => Promise<void>,
    private readonly budgetMs = DEFAULT_BUDGET_MS,
  ) {
    this.since = now();
  }

  due(): boolean {
    return this.now() - this.since >= this.budgetMs;
  }

  /** Rejects if the work was cancelled meanwhile. */
  async pause(signal?: AbortSignal): Promise<void> {
    this.pausing ??= this.yielded();
    await this.pausing;
    endIfAborted(signal);
  }

  private async yielded(): Promise<void> {
    try {
      await this.yieldToHost();
    } finally {
      this.since = this.now();
      this.pausing = undefined;
    }
  }

  /** `items.map(make)`. */
  async map<T, U>(items: readonly T[], make: (item: T) => U, signal?: AbortSignal): Promise<U[]> {
    endIfAborted(signal);
    const made: U[] = [];
    for (const item of items) {
      made.push(make(item));
      if (made.length % RUN === 0 && this.due()) await this.pause(signal);
    }
    return made;
  }

  /** A sorted copy. Ties keep their order. */
  async sort<T>(items: readonly T[], compare: (a: T, b: T) => number, signal?: AbortSignal): Promise<T[]> {
    let from: T[] = [];
    for (let start = 0; start < items.length; start += RUN) {
      for (const item of items.slice(start, start + RUN).sort(compare)) from.push(item);
      if (this.due()) await this.pause(signal);
    }
    for (let width = RUN; width < from.length; width *= 2) {
      const merged: T[] = [];
      for (let start = 0; start < from.length; start += 2 * width) {
        const middle = Math.min(start + width, from.length);
        const end = Math.min(middle + width, from.length);
        let [left, right] = [start, middle];
        while (left < middle || right < end) {
          const takeLeft = right >= end || (left < middle && compare(from[left]!, from[right]!) <= 0);
          merged.push(takeLeft ? from[left++]! : from[right++]!);
          if (merged.length % RUN === 0 && this.due()) await this.pause(signal);
        }
      }
      from = merged;
    }
    return from;
  }
}
