import type { CatalogueKind } from './CatalogueApi.js';
import { STALE_SHARD_CODE, type CatalogueListApi, type CatalogueShardItem, type CatalogueShardRef } from './CatalogueListApi.js';
import { MachaApiError } from './MachaCatalogueApi.js';
import { compareIndexedTitles } from '../titleIndex.js';

const MAX_SHARD_READS = 4;
/** How many shard lists one refresh reads, when shards are superseded as it reads them. */
const MAX_LIST_READS = 3;

const COMBINING_MARKS = /\p{M}/gu;

function folded(text: string): string {
  return text.normalize('NFKD').replace(COMBINING_MARKS, '').toLowerCase();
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
  private words?: readonly string[];
  private refreshing?: Promise<void>;

  constructor(private readonly source: Pick<CatalogueListApi, 'shards' | 'shard'>) {}

  /** The leading words titles are ordered without; unknown before a refresh. */
  get articles(): readonly string[] | undefined {
    return this.words;
  }

  /**
   * Bring what is held up to date. Callers share one refresh. If a read fails
   * it rejects and keeps every shard that did arrive, so the next refresh
   * reads only the rest.
   */
  refresh(): Promise<void> {
    this.refreshing ??= this.update().finally(() => { this.refreshing = undefined; });
    return this.refreshing;
  }

  /** The items of `kind` with `text` anywhere in the title, ignoring case and accents, by title. */
  find(kind: CatalogueKind, text: string): CatalogueShardItem[] {
    const wanted = folded(text.trim());
    const found: CatalogueShardItem[] = [];
    for (const { items } of this.held.values()) {
      for (const { item, title } of items) if (item.kind === kind && title.includes(wanted)) found.push(item);
    }
    return found.sort((a, b) => compareIndexedTitles(a.title, b.title));
  }

  private async update(): Promise<void> {
    for (let lists = 1; ; lists += 1) {
      const { shards, articles } = await this.source.shards();
      this.words = articles;
      const superseded = await this.read(shards.filter(({ index, id }) => this.held.get(index)?.id !== id));
      if (!superseded) return;
      if (lists >= MAX_LIST_READS) throw superseded;
    }
  }

  /** Read these shards, a few at once. Answers the refusal if one had been superseded. */
  private async read(changed: readonly CatalogueShardRef[]): Promise<MachaApiError | undefined> {
    const queue = [...changed];
    let superseded: MachaApiError | undefined;
    const reader = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { index, id } = next;
        try {
          const items = await this.source.shard(id);
          this.held.set(index, { id, items: items.map((item) => ({ item, title: folded(item.title) })) });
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
}
