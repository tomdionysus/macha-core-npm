import type { CatalogueKind } from './CatalogueApi.js';
import {
  STALE_SHARD_CODE, type CatalogueListApi, type CatalogueShardItem, type CatalogueSort,
} from './CatalogueListApi.js';
import { MachaApiError } from './MachaCatalogueApi.js';
import { abortError, endIfAborted } from '../errors.js';
import type { TimeSlices } from '../runtime/TimeSlices.js';
import { compareTitleOrderKeys, titleOrderKey, type TitleArticles, type TitleOrderKey } from '../titleIndex.js';

const MAX_SHARD_READS = 4;
/** How many shard lists one refresh reads, when shards are superseded as it reads them. */
const MAX_LIST_READS = 3;

/** Titles looked at between looks at the clock, which costs more than looking at a title. */
const TITLES_A_LOOK = 16;

const COMBINING_MARKS = /\p{M}/gu;

const ASCII = /^[ -~]*$/;

function folded(text: string): string {
  // Most titles, and `normalize` is a slow native call on a phone.
  if (ASCII.test(text)) return text.toLowerCase();
  return text.normalize('NFKD').replace(COMBINING_MARKS, '').toLowerCase();
}

/**
 * Shards kept between runs, by id. An id names its content, so what is stored
 * is never out of date, only no longer wanted. Keep one per cluster.
 */
export interface CatalogueShardStore {
  read(id: string): Promise<readonly CatalogueShardItem[] | undefined>;
  write(id: string, items: readonly CatalogueShardItem[]): Promise<void>;
  /** Delete every shard but these. */
  keep(ids: readonly string[]): Promise<void>;
}

/** Shards still to be read, and shards that hold anything: all of them the first time, a few after a change. */
export type ShardProgress = (left: number, total: number) => void;

function isShardItem(value: unknown): value is CatalogueShardItem {
  const item = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  return typeof item.id === 'string' && typeof item.kind === 'string' && typeof item.title === 'string';
}

interface Hit {
  item: CatalogueShardItem;
  key: TitleOrderKey;
}

/** The server's rules: an unknown value last both ways, and ties by title, then id. */
function comparison(sort: CatalogueSort): (a: Hit, b: Hit) => number {
  const direction = sort.startsWith('-') ? -1 : 1;
  const byTitle = (a: Hit, b: Hit) => compareTitleOrderKeys(a.key, b.key) || (a.item.id < b.item.id ? -1 : 1);
  if (sort === 'title' || sort === '-title') return (a, b) => direction * byTitle(a, b);
  const value = ({ item }: Hit) => (sort.endsWith('year') ? item.year : item.added_ns) ?? undefined;
  return (a, b) => {
    const [first, second] = [value(a), value(b)];
    if (first === second) return byTitle(a, b);
    if (first === undefined) return 1;
    if (second === undefined) return -1;
    return direction * (first - second);
  };
}

type FoldedItems = readonly { item: CatalogueShardItem; title: string }[];

/** A shard that holds something. */
interface FilledShard {
  index: number;
  id: string;
}

interface HeldShard {
  id: string;
  items: FoldedItems;
}

/** One refresh, and those waiting for it. */
interface Refresh {
  done: Promise<void>;
  control: AbortController;
  callers: number;
  listeners: Set<ShardProgress>;
}

/**
 * The catalogue's content, held in memory by shard, for what the server does
 * not answer: a filter that matches anywhere in a title. Nothing is read
 * until `refresh`, and after the first only the shards that changed are.
 *
 * Its work on titles is done in slices. Parsing one shard's JSON is not, and
 * cannot be.
 *
 * What it holds has no availability and no artwork URLs. Read the items on
 * screen with `itemsById`.
 */
export class CatalogueShardCache {
  private readonly held = new Map<number, HeldShard>();
  private words: TitleArticles;
  private refreshing?: Refresh;

  constructor(
    private readonly source: Pick<CatalogueListApi, 'shards' | 'shard'>,
    private readonly slices: TimeSlices,
    private readonly store?: CatalogueShardStore,
  ) {}

  /** The leading words titles are ordered without; unknown until a refresh or `readArticles`. */
  get articles(): TitleArticles {
    return this.words;
  }

  /** Read the articles alone, in one request, for a client that does not filter. */
  async readArticles(): Promise<readonly string[]> {
    const { articles } = await this.source.shards();
    this.words = articles;
    return articles;
  }

  /**
   * Bring what is held up to date. Callers share one refresh. If a read fails
   * it rejects and keeps every shard that did arrive, so the next refresh
   * reads only the rest. A shard the store holds is not asked of a node, and
   * a store that fails is worked without. A caller whose signal aborts stops
   * waiting at once, and the refresh ends when none is left.
   */
  refresh(onProgress?: ShardProgress, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(signal.reason ?? abortError());
    const refresh = this.refreshing ??= this.begin();
    refresh.callers += 1;
    if (onProgress) refresh.listeners.add(onProgress);
    if (!signal) return refresh.done;

    return new Promise((resolve, reject) => {
      const leave = () => {
        if (onProgress) refresh.listeners.delete(onProgress);
        refresh.callers -= 1;
        if (refresh.callers === 0) {
          if (this.refreshing === refresh) this.refreshing = undefined;
          refresh.control.abort();
        }
        reject(signal.reason ?? abortError());
      };
      signal.addEventListener('abort', leave, { once: true });
      const end = () => signal.removeEventListener('abort', leave);
      refresh.done.then(() => { end(); resolve(); }, (error: unknown) => { end(); reject(error); });
    });
  }

  /**
   * The items of `kind` with `text` anywhere in the title, ignoring case and
   * accents, from what is held when it is called. Abort it when the text
   * changes.
   */
  async find(kind: CatalogueKind, text: string, sort: CatalogueSort = 'title', signal?: AbortSignal): Promise<CatalogueShardItem[]> {
    endIfAborted(signal);
    const wanted = folded(text.trim());
    const articles = this.words;
    const hits: Hit[] = [];
    for (const { items } of [...this.held.values()]) {
      for (let index = 0; index < items.length; index += 1) {
        const { item, title } = items[index]!;
        if (item.kind === kind && title.includes(wanted)) hits.push({ item, key: titleOrderKey(item.sort_title || item.title, articles) });
        if (index % TITLES_A_LOOK === 0 && this.slices.due()) await this.slices.pause(signal);
      }
    }
    return (await this.slices.sort(hits, comparison(sort), signal)).map(({ item }) => item);
  }

  private begin(): Refresh {
    const control = new AbortController();
    const listeners = new Set<ShardProgress>();
    const done = this.update(control.signal, listeners).finally(() => {
      if (this.refreshing?.control === control) this.refreshing = undefined;
    });
    return { done, control, callers: 0, listeners };
  }

  private async update(signal: AbortSignal, listeners: ReadonlySet<ShardProgress>): Promise<void> {
    for (let lists = 1; ; lists += 1) {
      const { shards, articles } = await this.source.shards(signal);
      endIfAborted(signal);
      this.words = articles;
      const filled = shards.flatMap(({ index, id }): FilledShard[] => (id === null ? [] : [{ index, id }]));
      let emptied = false;
      for (const { index, id } of shards) if (id === null && this.held.delete(index)) emptied = true;
      const changed = filled.filter(({ index, id }) => this.held.get(index)?.id !== id);
      const superseded = await this.read(changed, filled.length, signal, listeners);
      if (!superseded) {
        if (changed.length > 0 || emptied) await this.store?.keep(filled.map(({ id }) => id)).catch(() => undefined);
        return;
      }
      if (lists >= MAX_LIST_READS) throw superseded;
    }
  }

  /** Read these shards, a few at once. Answers the refusal if one had been superseded. */
  private async read(
    changed: readonly FilledShard[],
    total: number,
    signal: AbortSignal,
    listeners: ReadonlySet<ShardProgress>,
  ): Promise<MachaApiError | undefined> {
    const queue = [...changed];
    let superseded: MachaApiError | undefined;
    let left = changed.length;
    const report = () => listeners.forEach((listener) => listener(left, total));
    report();
    const reader = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { index, id } = next;
        try {
          const items = await this.shard(id, signal);
          endIfAborted(signal);
          this.held.set(index, { id, items });
          left -= 1;
          report();
        } catch (error) {
          if (!(error instanceof MachaApiError) || error.code !== STALE_SHARD_CODE) throw error;
          superseded = error;
        }
      }
    };
    // Settled, not raced: a shard still arriving when another fails is kept,
    // and none is still being read when the refresh ends.
    const readers = await Promise.allSettled(Array.from({ length: MAX_SHARD_READS }, reader));
    const failed = readers.find((result) => result.status === 'rejected');
    if (failed) throw failed.reason;
    return superseded;
  }

  private async shard(id: string, signal: AbortSignal): Promise<FoldedItems> {
    const stored = await this.fold(await this.store?.read(id).catch(() => undefined), signal);
    if (stored) return stored;
    const items = await this.source.shard(id, signal);
    const read = await this.fold(items, signal);
    if (!read) throw new MachaApiError('Macha catalogue returned an invalid shard.', 502, 'invalid_response');
    await this.store?.write(id, items).catch(() => undefined);
    return read;
  }

  /** `undefined` if they are not shard items. */
  private async fold(items: unknown, signal: AbortSignal): Promise<FoldedItems | undefined> {
    if (!Array.isArray(items)) return undefined;
    const read: { item: CatalogueShardItem; title: string }[] = [];
    for (const item of items as readonly unknown[]) {
      if (!isShardItem(item)) return undefined;
      read.push({ item, title: folded(item.title) });
      if (read.length % TITLES_A_LOOK === 0 && this.slices.due()) await this.slices.pause(signal);
    }
    return read;
  }
}
