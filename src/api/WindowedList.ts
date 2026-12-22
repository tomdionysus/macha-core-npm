import type { ListPage } from './PagedList.js';

/** A page that says which state of the catalogue it was cut from. */
export interface RootedPage<T> extends ListPage<T> {
  /** Pages with the same root fit together exactly; with another, positions may have moved. */
  root: string;
}

export interface WindowedListOptions {
  /** Items to a read. The server's cap is `MAX_CATALOGUE_PAGE`. */
  pageSize?: number;
  /** How many pages either side of the window stay held. */
  keepPages?: number;
  /** A page arrived: `total` and `item` may answer differently. */
  onChange?: () => void;
}

const DEFAULT_PAGE_SIZE = 100;
const DEFAULT_KEEP_PAGES = 5;
const MAX_READS = 4;
/** How often one window reads a page, when the catalogue changes as it reads. */
const MAX_READS_OF_A_PAGE = 2;

interface HeldPage<T> {
  items: readonly T[];
  root: string;
  /** The epoch it was asked for in. */
  epoch: number;
}

interface Waiter {
  resolve: () => void;
  reject: (error: unknown) => void;
}

/**
 * A long list looked at through a window, for a view that can be dragged
 * anywhere in it. Only the pages under the window are read, and only those
 * near it are held, so its size does not matter.
 *
 * It is handed the read, which carries the query and the deadline and must
 * heed the signal. When the catalogue changes, a page stays as it was until
 * its replacement arrives. Until then two pages may hold the same item, so
 * key a row by its position.
 */
export class WindowedList<T> {
  private readonly pageSize: number;
  private readonly keepPages: number;
  private readonly onChange?: () => void;

  private readonly pages = new Map<number, HeldPage<T>>();
  private readonly reads = new Map<number, AbortController>();
  /** Reads of each page for this window. */
  private readonly asked = new Map<number, number>();
  private wanted?: { start: number; count: number };
  private waiter?: Waiter;
  private failure?: { error: unknown };
  private closed = false;

  private size?: number;
  /**
   * The newest root answered. Nodes a sync has not reached answer an older
   * one for a while, so a root seen before does not make the others stale.
   */
  private root?: string;
  private readonly seen = new Set<string>();
  /** Moves on when what is held may be out of date. */
  private epoch = 0;

  constructor(
    private readonly fetchPage: (offset: number, limit: number, signal: AbortSignal) => Promise<RootedPage<T>>,
    options: WindowedListOptions = {},
  ) {
    this.pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
    this.keepPages = options.keepPages ?? DEFAULT_KEEP_PAGES;
    this.onChange = options.onChange;
  }

  /** How many items the whole list has; unknown before the first page. */
  get total(): number | undefined {
    return this.size;
  }

  /** The item at a position, or `undefined` while it is not held. */
  item(index: number): T | undefined {
    if (this.size !== undefined && index >= this.size) return undefined;
    return this.pages.get(Math.floor(index / this.pageSize))?.items[index % this.pageSize];
  }

  /**
   * Look at `count` items from `start`. Resolves when they are held, or when
   * another window or `close` takes over; reads only the old window wanted
   * are cancelled. Rejects if a read failed, once the others are in; the next
   * call asks for it again.
   */
  window(start: number, count: number): Promise<void> {
    this.waiter?.resolve();
    this.waiter = undefined;
    if (this.closed || count <= 0) return Promise.resolve();
    this.wanted = { start: Math.max(0, start), count };
    this.asked.clear();
    this.failure = undefined;

    const { first, last } = this.range(this.wanted);
    for (const [page, read] of this.reads) {
      if (page >= first && page <= last) continue;
      this.reads.delete(page);
      read.abort();
    }
    for (const page of this.pages.keys()) {
      if (page < first - this.keepPages || page > last + this.keepPages) this.pages.delete(page);
    }
    return new Promise((resolve, reject) => {
      this.waiter = { resolve, reject };
      this.advance();
    });
  }

  /** The catalogue may have changed: read the window again, and any other page when it is next looked at. */
  refresh(): Promise<void> {
    this.root = undefined;
    this.seen.clear();
    this.epoch += 1;
    return this.wanted ? this.window(this.wanted.start, this.wanted.count) : Promise.resolve();
  }

  /** The view is gone: cancel every read, and read nothing more. */
  close(): void {
    this.closed = true;
    for (const read of this.reads.values()) read.abort();
    this.reads.clear();
    this.waiter?.resolve();
    this.waiter = undefined;
  }

  private range({ start, count }: { start: number; count: number }): { first: number; last: number } {
    const end = this.size === undefined ? Infinity : Math.max(0, Math.ceil(this.size / this.pageSize) - 1);
    return {
      first: Math.min(Math.floor(start / this.pageSize), end),
      last: Math.min(Math.floor((start + count - 1) / this.pageSize), end),
    };
  }

  private current(page: number): boolean {
    const held = this.pages.get(page);
    return held !== undefined && (held.root === this.root || held.epoch === this.epoch);
  }

  private nextPage(): number | undefined {
    const { first, last } = this.range(this.wanted!);
    for (let page = first; page <= last; page += 1) {
      if (!this.current(page) && !this.reads.has(page) && (this.asked.get(page) ?? 0) < MAX_READS_OF_A_PAGE) return page;
    }
    return undefined;
  }

  /** Start what reads there is room for, and end the wait when none is left. */
  private advance(): void {
    while (this.reads.size < MAX_READS) {
      const page = this.nextPage();
      if (page === undefined) break;
      this.asked.set(page, (this.asked.get(page) ?? 0) + 1);
      void this.read(page);
    }
    if (this.reads.size > 0) return;
    const { waiter, failure } = this;
    this.waiter = undefined;
    if (failure) waiter?.reject(failure.error);
    else waiter?.resolve();
  }

  private async read(page: number): Promise<void> {
    const read = new AbortController();
    this.reads.set(page, read);
    const epoch = this.epoch;
    let answer: RootedPage<T> | undefined;
    try {
      answer = await this.fetchPage(page * this.pageSize, this.pageSize, read.signal);
    } catch (error) {
      if (this.reads.get(page) !== read) return;
      this.failure ??= { error };
      // Not again for this window: the caller is told, and decides.
      this.asked.set(page, MAX_READS_OF_A_PAGE);
    }
    if (this.reads.get(page) !== read) return;
    this.reads.delete(page);
    if (answer) this.hold(page, answer, epoch);
    this.advance();
  }

  private hold(page: number, { items, total, root }: RootedPage<T>, epoch: number): void {
    if (!this.seen.has(root)) {
      this.seen.add(root);
      this.root = root;
      this.epoch += 1;
    }
    if (root === this.root) this.size = total;
    this.pages.set(page, { items, root, epoch });
    this.onChange?.();
  }
}
