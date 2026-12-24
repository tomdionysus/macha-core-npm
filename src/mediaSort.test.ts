import { describe, expect, it } from 'vitest';
import {
  catalogueSortFor, DEFAULT_LIBRARY_SORT, DEFAULT_SEARCH_SORT, isMediaSortKey, LIBRARY_SORTS, newestYearFirst, orderMedia, orderMediaInSlices, SEARCH_SORTS,
} from './mediaSort.js';
import { TimeSlices } from './runtime/TimeSlices.js';
import { FakeCatalogueLists } from './testing/FakeCatalogueLists.js';
import type { MediaSummary } from './types.js';

const ENGLISH = ['the', 'an', 'a'];

function item(id: string, title: string, year?: number, catalogueUpdatedNs?: number): MediaSummary {
  return { id, kind: 'movie', title, year, catalogueUpdatedNs, mediaIds: [id] };
}

const ids = (items: MediaSummary[]) => items.map((entry) => entry.id);

describe('newestYearFirst', () => {
  it('puts the newest year first', () => {
    expect(ids(newestYearFirst([item('a', 'A', 1999), item('b', 'B', 2021), item('c', 'C', 2004)], ENGLISH))).toEqual(['b', 'c', 'a']);
  });

  it('breaks a tie on indexed title, so a leading article does not decide it', () => {
    // "The Alpha" indexes under A, so it comes before "Beta". Raw, it would sort under T.
    expect(ids(newestYearFirst([item('b', 'Beta', 2020), item('a', 'The Alpha', 2020)], ENGLISH))).toEqual(['a', 'b']);
  });

  it('breaks a tie on title by id, so two clients agree on two films of the same name', () => {
    expect(ids(newestYearFirst([item('m2', 'Solaris', 1972), item('m1', 'Solaris', 1972)], ENGLISH))).toEqual(['m1', 'm2']);
  });

  it('puts items without a year last, in title order', () => {
    const sorted = newestYearFirst([item('n2', 'Beta'), item('y', 'Zed', 1950), item('n1', 'Alpha'), item('z', 'Zero', 0)], ENGLISH);
    expect(ids(sorted)).toEqual(['y', 'n1', 'n2', 'z']);
  });

  it('leaves the input alone', () => {
    const input = [item('a', 'A', 1999), item('b', 'B', 2021)];
    newestYearFirst(input, ENGLISH);
    expect(ids(input)).toEqual(['a', 'b']);
  });
});

describe('the sort tables', () => {
  const items = [item('old', 'The Old One', 1970, 3), item('new', 'Brand New', 2024, 1), item('mid', 'Middle', 2000, 2)];

  it('offers relevance to search and not to a library, with each default among its own', () => {
    expect(SEARCH_SORTS.map((sort) => sort.key)).toEqual(['relevance', 'title', 'year', 'recent']);
    expect(LIBRARY_SORTS.map((sort) => sort.key)).toEqual(['title', 'year', 'recent']);
    expect(SEARCH_SORTS.some((sort) => sort.key === DEFAULT_SEARCH_SORT)).toBe(true);
    expect(LIBRARY_SORTS.some((sort) => sort.key === DEFAULT_LIBRARY_SORT)).toBe(true);
  });

  it('orders by each key', () => {
    expect(ids(orderMedia(items, 'relevance', SEARCH_SORTS, ENGLISH))).toEqual(['old', 'new', 'mid']);
    expect(ids(orderMedia(items, 'title', SEARCH_SORTS, ENGLISH))).toEqual(['new', 'mid', 'old']);
    expect(ids(orderMedia(items, 'year', SEARCH_SORTS, ENGLISH))).toEqual(['new', 'mid', 'old']);
    expect(ids(orderMedia(items, 'recent', SEARCH_SORTS, ENGLISH))).toEqual(['old', 'mid', 'new']);
  });

  it('orders by title, and breaks a tie of years, without the articles given and no others', () => {
    const films = [item('t', 'The Alpha', 2020), item('b', 'Beta', 2020)];
    for (const key of ['title', 'year'] as const) {
      expect(ids(orderMedia(films, key, LIBRARY_SORTS, ['the']))).toEqual(['t', 'b']);
      expect(ids(orderMedia(films, key, LIBRARY_SORTS, undefined))).toEqual(['b', 't']);
    }
  });

  it('orders by title, and breaks a tie of years, by the title an item is filed under', () => {
    const films = [item('m', 'Matrix', 2020), { ...item('z', 'Alien', 2020), sortTitle: 'Zeta' }];
    for (const key of ['title', 'year'] as const) expect(ids(orderMedia(films, key, LIBRARY_SORTS, ENGLISH))).toEqual(['m', 'z']);
  });

  it('returns a copy even for relevance, so a caller sorting it in place cannot reorder the source', () => {
    expect(orderMedia(items, 'relevance', SEARCH_SORTS, ENGLISH)).not.toBe(items);
  });

  it('leaves a list in its given order for a key the context does not offer', () => {
    expect(ids(orderMedia(items, 'relevance', LIBRARY_SORTS, ENGLISH))).toEqual(['old', 'new', 'mid']);
  });

  it('reads a saved choice back only if the context offers it', () => {
    expect(isMediaSortKey('year')).toBe(true);
    expect(isMediaSortKey('relevance', LIBRARY_SORTS)).toBe(false);
    expect(isMediaSortKey('popularity')).toBe(false);
    expect(isMediaSortKey(undefined)).toBe(false);
  });
});

describe('catalogueSortFor', () => {
  it.each(LIBRARY_SORTS.map((sort) => sort.key))('pages a list by %s in the order the whole list has', async (key) => {
    // More titles than years, so the ties are compared too.
    const lists = new FakeCatalogueLists(200);
    const { articles } = await lists.shards();
    const { items } = await lists.page({ kind: 'movie', sort: catalogueSortFor(key)!, limit: 1000 });
    const paged = items.map((entry) => item(entry.id, entry.title, entry.year ?? undefined, entry.updated_ns));
    expect(paged).toHaveLength(200);

    const whole = orderMedia([...paged].sort((a, b) => (a.id < b.id ? -1 : 1)), key, LIBRARY_SORTS, articles);

    expect(ids(paged)).toEqual(ids(whole));
  });

  it('has no order for relevance, which only a search has', () => {
    expect(catalogueSortFor('relevance')).toBeUndefined();
  });
});

describe('orderMediaInSlices', () => {
  // Ties of every sort: years and times repeat, some are missing, and so do titles.
  const films = Array.from({ length: 600 }, (_, index) => item(
    `movie-${(index * 7) % 600}`, `${index % 3 ? '' : 'The '}Film ${index % 50}`, index % 5 ? 1990 + (index % 9) : undefined, index % 4 ? index % 11 : undefined,
  ));

  it.each(SEARCH_SORTS.map((sort) => sort.key))('orders by %s as orderMedia does, in many slices', async (key) => {
    let now = 0;
    let pauses = 0;
    // A look at the clock stands for the few titles handled before it.
    const slices = new TimeSlices(() => { now += 0.5; return now; }, async () => { pauses += 1; }, 4);
    const before = ids(films);

    const sorted = await orderMediaInSlices(films, key, SEARCH_SORTS, ENGLISH, slices);

    expect(ids(sorted)).toEqual(ids(orderMedia(films, key, SEARCH_SORTS, ENGLISH)));
    expect(sorted).not.toBe(films);
    expect(ids(films)).toEqual(before);
    if (key !== 'relevance') expect(pauses).toBeGreaterThan(20);
  });

  it('leaves the order alone for a key the context does not offer, and stops when cancelled', async () => {
    const slices = new TimeSlices(() => 0, async () => undefined);
    expect(ids(await orderMediaInSlices(films, 'relevance', LIBRARY_SORTS, ENGLISH, slices))).toEqual(ids(films));
    const cancelled = new AbortController();
    cancelled.abort(new Error('left'));
    await expect(orderMediaInSlices(films, 'title', LIBRARY_SORTS, ENGLISH, slices, cancelled.signal)).rejects.toThrow('left');
  });
});
