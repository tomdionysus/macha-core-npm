import type { CatalogueSort } from './api/CatalogueListApi.js';
import { newestCatalogueFirst } from './recentMedia.js';
import { compareIndexedTitles, sortMediaByIndexedTitle, type TitleArticles } from './titleIndex.js';
import type { MediaSummary } from './types.js';

/**
 * The orderings a viewer can choose for a list of media, in one place.
 *
 * Every client with a search or library screen needs the same table, and the
 * web client had begun writing its own. Written per client, the keys,
 * defaults and tie-breaks drift apart, and a viewer moving between the
 * television and the phone finds "Recently added" meaning two things. Asked
 * for by the web client on Tom's instruction, 2026-09-24.
 */
export type MediaSortKey = 'relevance' | 'title' | 'year' | 'recent';

export interface MediaSort {
  /** What a client keys its own wording on. Core names no sort for a viewer. */
  key: MediaSortKey;
  /** A new array in this order. Never the one passed in. */
  order(items: readonly MediaSummary[], articles: TitleArticles): MediaSummary[];
}

/**
 * Newest release year first. Equal years, and all items without a year, fall
 * back to indexed title and then id, so the order is the same on every client.
 * Items without a year come last: a missing year is unknown, and putting it
 * first would read as newer than everything.
 */
export function newestYearFirst(items: readonly MediaSummary[], articles: TitleArticles): MediaSummary[] {
  return [...items].sort((left, right) => {
    const leftYear = knownYear(left);
    const rightYear = knownYear(right);
    if (leftYear !== rightYear) {
      if (leftYear === undefined) return 1;
      if (rightYear === undefined) return -1;
      return rightYear - leftYear;
    }
    return compareIndexedTitles(left.title, right.title, articles) || compareIds(left.id, right.id);
  });
}

// Relevance is the server's own order. Only a search has one worth keeping.
const RELEVANCE: MediaSort = { key: 'relevance', order: (items) => [...items] };
const TITLE: MediaSort = { key: 'title', order: (items, articles) => sortMediaByIndexedTitle([...items], articles) };
const YEAR: MediaSort = { key: 'year', order: newestYearFirst };
const RECENT: MediaSort = { key: 'recent', order: newestCatalogueFirst };

/** For search results, in the order a control should list them. */
export const SEARCH_SORTS: readonly MediaSort[] = [RELEVANCE, TITLE, YEAR, RECENT];
export const DEFAULT_SEARCH_SORT: MediaSortKey = 'relevance';

/**
 * For a library list. No relevance here: a library has no query, so the
 * server's order is only an accident of how it was listed.
 */
export const LIBRARY_SORTS: readonly MediaSort[] = [TITLE, YEAR, RECENT];
export const DEFAULT_LIBRARY_SORT: MediaSortKey = 'title';

/**
 * `items` in the order `key` names, or unchanged apart from being copied if
 * the key is not one of `sorts`, which is how a saved choice from another
 * context or an older build fails safe.
 */
export function orderMedia(
  items: readonly MediaSummary[],
  key: MediaSortKey,
  sorts: readonly MediaSort[],
  articles: TitleArticles,
): MediaSummary[] {
  const sort = sorts.find((candidate) => candidate.key === key);
  return sort ? sort.order(items, articles) : [...items];
}

/**
 * The order to ask `CatalogueListApi` for, to page a list as `key` sorts it.
 * None for relevance, which only a search has.
 *
 * `recent` differs in one way: the server orders by when a title was first
 * added, and `newestCatalogueFirst` by when its entry last changed.
 */
export function catalogueSortFor(key: MediaSortKey): CatalogueSort | undefined {
  switch (key) {
    case 'title': return 'title';
    case 'year': return '-year';
    case 'recent': return '-added';
    case 'relevance': return undefined;
  }
}

/** Whether a stored or received value is a sort `sorts` offers, for reading a saved choice back. */
export function isMediaSortKey(value: unknown, sorts: readonly MediaSort[] = SEARCH_SORTS): value is MediaSortKey {
  return typeof value === 'string' && sorts.some((sort) => sort.key === value);
}

function knownYear(item: MediaSummary): number | undefined {
  return typeof item.year === 'number' && Number.isFinite(item.year) && item.year > 0 ? item.year : undefined;
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
