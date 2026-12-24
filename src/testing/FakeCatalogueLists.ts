import type { CatalogueItem, CatalogueKind } from '../api/CatalogueApi.js';
import {
  CATALOGUE_SHARD_COUNT, MAX_CATALOGUE_PAGE, STALE_SHARD_CODE, type CatalogueListApi, type CataloguePage, type CataloguePageQuery,
  type CatalogueShardItem, type CatalogueShardList, type CatalogueSort,
} from '../api/CatalogueListApi.js';
import { MachaApiError } from '../api/MachaCatalogueApi.js';
import { endIfAborted } from '../errors.js';
import { compareIndexedTitles } from '../titleIndex.js';

const WORDS = [
  'Alder', 'Basalt', 'Cinder', 'Dune', 'Ember', 'Fjord', 'Granite', 'Harbour', 'Island', 'Juniper', 'Kestrel', 'Lantern', 'Meadow',
  'Nettle', 'Orchard', 'Pebble', 'Quarry', 'River', 'Summit', 'Thicket', 'Umber', 'Valley', 'Willow', 'Xenon', 'Yarrow', 'Zephyr',
];
const ARTICLES = ['the', "l'"];
const FIRST_YEAR = 1950;
const YEARS = 75;
/** Prime, so a step of it visits every title once, in no order a title sort would give. */
const STRIDE = 7919;

/** What times `value` is 1 modulo `modulus`, by Euclid; the two must share no factor. */
function inverse(value: number, modulus: number): number {
  let [low, high, a, b] = [value, modulus, 1, 0];
  while (high !== 0) {
    const times = Math.floor(low / high);
    [low, high, a, b] = [high, low - times * high, b, a - times * b];
  }
  return a < 0 ? a + modulus : a;
}

/**
 * A catalogue of `count` titles of each of `kinds`, films unless told, answered as a node with the list routes
 * does, for measuring a view on a very large library. It answers from
 * arithmetic, not by sorting, so what a measurement shows is the view's work
 * and core's. No network and no `JSON.parse`: measure those apart.
 *
 * It models the design, and has not been checked against a node.
 */
export class FakeCatalogueLists implements CatalogueListApi {
  private revision = 1;
  /** A step of it by title position is one title by when it was added: `STRIDE` undone. */
  private readonly unstride: number;

  constructor(private readonly count: number, private readonly kinds: readonly CatalogueKind[] = ['movie']) {
    if (count % STRIDE === 0 && count > 0) throw new RangeError(`count must not be a multiple of ${STRIDE}.`);
    this.unstride = inverse(STRIDE, count);
  }

  /** As if one title was edited: a new root, and one new shard. */
  change(): void {
    this.revision += 1;
  }

  async page(query: CataloguePageQuery, signal?: AbortSignal): Promise<CataloguePage> {
    endIfAborted(signal);
    if (query.offset !== undefined && query.cursor !== undefined) throw new MachaApiError('offset with cursor', 400, 'bad_query');
    if (query.titleFrom !== undefined && !query.sort.endsWith('title')) throw new MachaApiError('title_from needs a title sort', 400, 'bad_query');
    if (query.titlePrefix !== undefined) throw new Error('FakeCatalogueLists has no title_prefix.');
    if (query.sort === 'number' || query.parent !== undefined || query.author !== undefined || query.series !== undefined) {
      throw new Error('FakeCatalogueLists has no sets.');
    }
    const { kind } = query;
    const total = this.kinds.includes(kind) ? this.count : 0;
    const from = query.titleFrom === undefined || total === 0 ? 0 : this.rankFrom(query.sort, query.titleFrom);
    const start = query.offset ?? Number(query.cursor ?? from);
    const end = Math.min(total, start + Math.min(query.limit, MAX_CATALOGUE_PAGE));
    const items: CatalogueItem[] = [];
    for (let rank = start; rank < end; rank += 1) items.push(this.item(kind, this.position(query.sort, rank)));
    return { items, total, offset: start, root: this.root(), ...(end < total ? { nextCursor: String(end) } : {}) };
  }

  async itemsById(ids: readonly string[], signal?: AbortSignal): Promise<CatalogueItem[]> {
    endIfAborted(signal);
    return ids.flatMap((id) => {
      const kind = this.kinds.find((one) => id.startsWith(`${one}-`));
      const position = kind === undefined ? NaN : Number(id.slice(kind.length + 1));
      return kind !== undefined && position >= 0 && position < this.count ? [this.item(kind, position)] : [];
    });
  }

  async shards(signal?: AbortSignal): Promise<CatalogueShardList> {
    endIfAborted(signal);
    return {
      root: this.root(),
      shards: Array.from({ length: CATALOGUE_SHARD_COUNT }, (_, index) => ({ index, id: this.shardId(index) })),
      articles: ARTICLES,
    };
  }

  async shard(id: string, signal?: AbortSignal): Promise<CatalogueShardItem[]> {
    endIfAborted(signal);
    const index = Number(id.split('-')[1]);
    if (id !== this.shardId(index)) throw new MachaApiError('superseded', 404, STALE_SHARD_CODE);
    const items: CatalogueShardItem[] = [];
    for (const kind of this.kinds) {
      for (let position = index; position < this.count; position += CATALOGUE_SHARD_COUNT) items.push(this.item(kind, position));
    }
    return items;
  }

  /** The title position of what was added at `rank`, first to last. */
  private byAdded(rank: number): number {
    return (rank * STRIDE) % this.count;
  }

  private root(): string {
    return `root-${this.revision}`;
  }

  private shardId(index: number): string {
    return `shard-${index}-${index === 0 ? this.revision : 1}`;
  }

  private year(position: number): number {
    return FIRST_YEAR + Math.floor((position * YEARS) / this.count);
  }

  /** The title position of what a sort has at `rank`. */
  private position(sort: CatalogueSort, rank: number): number {
    const last = this.count - 1;
    switch (sort) {
      case 'title': case 'year': return rank;
      case '-title': return last - rank;
      case 'added': return this.byAdded(rank);
      case '-added': return this.byAdded(last - rank);
      case '-year': {
        // Years run with the titles, so a year is a block: the blocks are
        // taken last to first, each in title order.
        const block = Math.floor(((last - rank) * YEARS) / this.count);
        const first = Math.ceil((block * this.count) / YEARS);
        const next = Math.ceil(((block + 1) * this.count) / YEARS);
        return first + (rank - (this.count - next));
      }
    }
  }

  /** Where a title sort first reaches `title`. */
  private rankFrom(sort: CatalogueSort, title: string): number {
    const direction = sort === '-title' ? -1 : 1;
    let low = 0;
    let high = this.count;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (direction * compareIndexedTitles(this.title(this.position(sort, middle)), title, ARTICLES) < 0) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  private title(position: number): string {
    const word = WORDS[Math.floor((position * WORDS.length) / this.count)]!;
    const article = position % 7 === 0 ? 'The ' : position % 11 === 0 ? "L'" : '';
    return `${article}${word} ${position}`;
  }

  private item(kind: CatalogueKind, position: number): CatalogueItem {
    const title = this.title(position);
    const added = ((position * this.unstride) % this.count) + 1;
    return {
      id: `${kind}-${position}`, kind, title, sort_title: title, synopsis: '', parent_id: null, year: this.year(position),
      season_number: null, episode_number: null, disc_number: null, track_number: null, aliases: [], external_ids: {}, media_ids: [],
      artwork: [], revision: 1, updated_ns: added, added_ns: added,
    };
  }
}
