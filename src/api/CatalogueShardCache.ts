import type { CatalogueKind } from './CatalogueApi.js';
import {
  STALE_SHARD_CODE, type CatalogueListApi, type CatalogueShardItem, type CatalogueShardRef, type CatalogueSort,
} from './CatalogueListApi.js';
import { MachaApiError } from './MachaCatalogueApi.js';
import { compareIndexedTitles, type TitleArticles } from '../titleIndex.js';

const MAX_SHARD_READS = 4;
/** How many shard lists one refresh reads, when shards are superseded as it reads them. */
const MAX_LIST_READS = 3;

const COMBINING_MARKS = /\p{M}/gu;

function folded(text: string): string {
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

/** Shards still to be read, and shards in all: all of them the first time, a few after a change. */
export type ShardProgress = (left: number, total: number) => void;

function isShardItem(value: unknown): value is CatalogueShardItem {
  const item = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  return typeof item.id === 'string' && typeof item.kind === 'string' && typeof item.title === 'string';
}

/** The server's rules: an unknown value last both ways, and ties by title, then id. */
function comparison(sort: CatalogueSort, articles: TitleArticles): (a: CatalogueShardItem, b: CatalogueShardItem) => number {
  const direction = sort.startsWith('-') ? -1 : 1;
  const byTitle = (a: CatalogueShardItem, b: CatalogueShardItem) => compareIndexedTitles(a.title, b.title, articles) || (a.id < b.id ? -1 : 1);
  if (sort === 'title' || sort === '-title') return (a, b) => direction * byTitle(a, b);
  const value = (item: CatalogueShardItem) => (sort.endsWith('year') ? item.year : item.added_ns) ?? undefined;
  return (a, b) => {
    const [first, second] = [value(a), value(b)];
    if (first === second) return byTitle(a, b);
    if (first === undefined) return 1;
    if (second === undefined) return -1;
    return direction * (first - second);
  };
}

interface HeldShard {
  id: string;
  items: readonly { item: CatalogueShardItem; title: string }[];
}

/**
 * The catalogue's content, held in memory by shard, for what the server does
 * not answer: a filter that matches anywhere in a title. Nothing is read
 * until `refresh`, and after the first only the shards that changed are.
 *
 * What it holds has no availability and no artwork URLs. Read the items on
 * screen with `itemsById`.
 */
export class CatalogueShardCache {
  private readonly held = new Map<number, HeldShard>();
  private words: TitleArticles;
  private refreshing?: Promise<void>;
  private readonly listeners = new Set<ShardProgress>();

  constructor(
    private readonly source: Pick<CatalogueListApi, 'shards' | 'shard'>,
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
   * a store that fails is worked without.
   */
  refresh(onProgress?: ShardProgress): Promise<void> {
    if (onProgress) this.listeners.add(onProgress);
    this.refreshing ??= this.update().finally(() => {
      this.refreshing = undefined;
      this.listeners.clear();
    });
    return this.refreshing;
  }

  /** The items of `kind` with `text` anywhere in the title, ignoring case and accents. */
  find(kind: CatalogueKind, text: string, sort: CatalogueSort = 'title'): CatalogueShardItem[] {
    const wanted = folded(text.trim());
    const found: CatalogueShardItem[] = [];
    for (const { items } of this.held.values()) {
      for (const { item, title } of items) if (item.kind === kind && title.includes(wanted)) found.push(item);
    }
    return found.sort(comparison(sort, this.words));
  }

  private async update(): Promise<void> {
    for (let lists = 1; ; lists += 1) {
      const { shards, articles } = await this.source.shards();
      this.words = articles;
      const changed = shards.filter(({ index, id }) => this.held.get(index)?.id !== id);
      const superseded = await this.read(changed, shards.length);
      if (!superseded) {
        if (changed.length > 0) await this.store?.keep(shards.map(({ id }) => id)).catch(() => undefined);
        return;
      }
      if (lists >= MAX_LIST_READS) throw superseded;
    }
  }

  /** Read these shards, a few at once. Answers the refusal if one had been superseded. */
  private async read(changed: readonly CatalogueShardRef[], total: number): Promise<MachaApiError | undefined> {
    const queue = [...changed];
    let superseded: MachaApiError | undefined;
    let left = changed.length;
    const report = () => this.listeners.forEach((listener) => listener(left, total));
    report();
    const reader = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { index, id } = next;
        try {
          const items = await this.shard(id);
          this.held.set(index, { id, items: items.map((item) => ({ item, title: folded(item.title) })) });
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

  private async shard(id: string): Promise<readonly CatalogueShardItem[]> {
    const stored: unknown = await this.store?.read(id).catch(() => undefined);
    if (Array.isArray(stored) && stored.every(isShardItem)) return stored;
    const items = await this.source.shard(id);
    await this.store?.write(id, items).catch(() => undefined);
    return items;
  }
}
