import { STALE_CURSOR_CODE } from './CatalogueListApi.js';
import { MachaApiError } from './MachaCatalogueApi.js';

export interface ListPage<T> {
  items: readonly T[];
  /** How many items the whole list has. */
  total: number;
  /** Absent on the last page. */
  nextCursor?: string;
}

/** How often a list starts again on a stale cursor without getting any further. */
const MAX_RESTARTS = 3;
/** How many pages in a row may bring nothing new. */
const MAX_IDLE_PAGES = 3;

/** One reading of the list, from its first page. */
interface Reading<T> {
  items: readonly T[];
  ids: Set<string>;
  total?: number;
  cursor?: string;
  complete: boolean;
}

function newReading<T>(): Reading<T> {
  return { items: [], ids: new Set(), complete: false };
}

/**
 * A long list read a page at a time, as far as it is looked at.
 *
 * It is handed the read, which carries the query, the deadline and any abort
 * signal. An item that moved between pages is kept once. When the server no
 * longer takes the cursor the list is read again from the start, and what is
 * held stays until the new reading is as long, so a view never shrinks.
 */
export class PagedList<T extends { id: string }> {
  private shown: Reading<T> = newReading();
  /** The reading that will replace `shown`, after a stale cursor. */
  private replacement?: Reading<T>;
  private pending?: Promise<void>;
  private restarts = 0;
  private idlePages = 0;

  constructor(private readonly fetchPage: (cursor?: string) => Promise<ListPage<T>>) {}

  /** What has been read, in order. A new array whenever it changes. */
  get items(): readonly T[] {
    return this.shown.items;
  }

  /** How many items the whole list has; unknown before the first page. */
  get total(): number | undefined {
    return this.shown.total;
  }

  get complete(): boolean {
    return this.shown.complete;
  }

  /**
   * Read on until `count` items are held, or the list ends. Callers share
   * each page. A failed read rejects and loses nothing: the next call goes on
   * from there.
   */
  async loadTo(count: number): Promise<void> {
    while (!this.shown.complete && this.shown.items.length < count) {
      this.pending ??= this.readPage().finally(() => { this.pending = undefined; });
      await this.pending;
    }
  }

  private async readPage(): Promise<void> {
    const reading = this.replacement ?? this.shown;
    let page: ListPage<T>;
    try {
      page = await this.fetchPage(reading.cursor);
    } catch (error) {
      if (!(error instanceof MachaApiError) || error.code !== STALE_CURSOR_CODE) throw error;
      this.replacement = newReading();
      if (this.restarts >= MAX_RESTARTS) {
        this.restarts = 0;
        throw error;
      }
      this.restarts += 1;
      return;
    }

    const fresh = page.items.filter(({ id }) => !reading.ids.has(id) && reading.ids.add(id));
    reading.items = [...reading.items, ...fresh];
    reading.total = page.total;
    reading.cursor = page.nextCursor;
    reading.complete = page.nextCursor === undefined;

    const longest = this.shown.items.length;
    if (reading === this.shown) {
      if (fresh.length > 0) this.restarts = 0;
    } else if (reading.complete || reading.items.length >= longest) {
      if (reading.complete || reading.items.length > longest) this.restarts = 0;
      this.shown = reading;
      this.replacement = undefined;
    }

    this.idlePages = fresh.length > 0 || reading.complete ? 0 : this.idlePages + 1;
    if (this.idlePages >= MAX_IDLE_PAGES) {
      this.idlePages = 0;
      throw new Error(`The list stopped at ${reading.items.length} of ${page.total}: its pages repeat.`);
    }
  }
}
