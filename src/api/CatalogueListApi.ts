import type { CatalogueItem, CatalogueKind } from './CatalogueApi.js';

/**
 * The orders the server sorts a list in, `-` for descending. `title` is
 * `sort_title`, or the title where that is empty, without a leading article,
 * compared by ICU with numbers in numeric order. An item with no year is last both ways. Ties go by title,
 * then id.
 */
export type CatalogueSort = 'title' | '-title' | 'year' | '-year' | 'added' | '-added';

/** The server's own bounds. */
export const MAX_CATALOGUE_PAGE = 1000;
export const MAX_CATALOGUE_IDS = 100;
export const CATALOGUE_SHARD_COUNT = 64;

/** No node asked can sort, page or shard the catalogue: each is older than the routes. */
export const CATALOGUE_LISTS_UNSUPPORTED_CODE = 'catalogue_lists_unsupported';
/** `400`: the order has changed since the cursor was made (other articles, or another ICU version). Start the list again. */
export const STALE_CURSOR_CODE = 'stale_cursor';
/** `404`: the shard was superseded. Read the shard list again. */
export const STALE_SHARD_CODE = 'stale_shard';

export interface CataloguePageQuery {
  kind: CatalogueKind;
  /**
   * `number` is an item's place in its set: season, disc, episode and track,
   * or its index in the series. It needs `parent` or `series`.
   */
  sort: CatalogueSort | 'number';
  /** Only the children of this item. */
  parent?: string;
  /** Only the books naming this author. */
  author?: string;
  /** Only the books naming this series. */
  series?: string;
  /** Capped at `MAX_CATALOGUE_PAGE`. */
  limit: number;
  /** Only titles starting with this; at most 256 bytes. */
  titlePrefix?: string;
  /** Start at the first title at or after this (at or before, for `-title`). A title sort only. */
  titleFrom?: string;
  /** `nextCursor` of the page before, with the same query. */
  cursor?: string;
  /** Start at this position, from 0, in place of `cursor`. Past the end is a page of nothing. */
  offset?: number;
}

export interface CataloguePage {
  items: CatalogueItem[];
  /** How many items the whole list has. */
  total: number;
  /**
   * The position of the first item in the whole list, from 0, however the
   * page was asked for. Read one from `titleFrom` to find where a
   * `WindowedList` should jump.
   */
  offset: number;
  /** The state of the catalogue it was cut from, as `CatalogueShardList.root`. A node a sync has not reached answers an older one. */
  root: string;
  /** Absent on the last page. */
  nextCursor?: string;
}

export interface CatalogueShardRef {
  index: number;
  /** SHA-256 of the shard: the same id is always the same content. `null` when it holds nothing. */
  id: string | null;
}

export interface CatalogueShardList {
  /** Changes when any shard does. */
  root: string;
  /** All `CATALOGUE_SHARD_COUNT` of them. */
  shards: CatalogueShardRef[];
  /** The leading words titles are ordered without, as the administrator set them. */
  articles: string[];
}

/** An item as a shard holds it: catalogue data only. Read `itemsById` for availability and artwork URLs. */
export type CatalogueShardItem = Omit<
  CatalogueItem, 'availability' | 'availability_members' | 'effective_artwork' | 'ancestors' | 'references'
>;

/**
 * Catalogue lists the server sorts and pages, and the catalogue's content by
 * shard. Apart from `CatalogueApi` because a server before 0.98.0 has none of
 * it, and refuses with `CATALOGUE_LISTS_UNSUPPORTED_CODE`.
 */
export interface CatalogueListApi {
  page(query: CataloguePageQuery, signal?: AbortSignal): Promise<CataloguePage>;
  /** In the order asked. An id the catalogue does not have is left out. */
  itemsById(ids: readonly string[], signal?: AbortSignal): Promise<CatalogueItem[]>;
  shards(signal?: AbortSignal): Promise<CatalogueShardList>;
  shard(id: string, signal?: AbortSignal): Promise<CatalogueShardItem[]>;
}
