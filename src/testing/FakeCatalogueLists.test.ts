import { describe, expect, it } from 'vitest';
import type { CatalogueSort } from '../api/CatalogueListApi.js';
import { WindowedList } from '../api/WindowedList.js';
import { compareIndexedTitles } from '../titleIndex.js';
import { FakeCatalogueLists } from './FakeCatalogueLists.js';

const SORTS: CatalogueSort[] = ['title', '-title', 'year', '-year', 'added', '-added'];

describe('FakeCatalogueLists', () => {
  it.each(SORTS)('pages by %s in the order the server states', async (sort) => {
    const lists = new FakeCatalogueLists(500);
    const { items, total } = await lists.page({ kind: 'movie', sort, limit: 1000 });
    const { articles } = await lists.shards();
    const direction = sort.startsWith('-') ? -1 : 1;
    const byTitle = (a: { title: string }, b: { title: string }) => compareIndexedTitles(a.title, b.title, articles);
    const expected = [...items].sort((a, b) => {
      if (sort.endsWith('title')) return direction * byTitle(a, b);
      const value = (item: typeof a) => (sort.endsWith('year') ? item.year : item.added_ns) ?? 0;
      return direction * (value(a) - value(b)) || byTitle(a, b);
    });
    expect(total).toBe(500);
    expect(new Set(items.map(({ id }) => id)).size).toBe(500);
    expect(items.map(({ id }) => id)).toEqual(expected.map(({ id }) => id));
  });

  it.each([1, 2, 25, 499, 500, 8000])('adds each of %i titles once, in the order it was added', async (count) => {
    const { items } = await new FakeCatalogueLists(count).page({ kind: 'movie', sort: 'added', limit: 1000 });
    expect(items.map(({ added_ns }) => added_ns)).toEqual(items.map((_, rank) => rank + 1));
  });

  it('answers a window by offset, reads on by cursor, and has nothing past the end', async () => {
    const lists = new FakeCatalogueLists(25);
    const query = { kind: 'movie', sort: 'title', limit: 10 } as const;
    const first = await lists.page({ ...query, offset: 10 });
    const next = await lists.page({ ...query, cursor: first.nextCursor });
    const direct = await lists.page({ ...query, offset: 20 });
    expect(next).toEqual(direct);
    expect(next.offset).toBe(20);
    expect(next.items).toHaveLength(5);
    expect(next.nextCursor).toBeUndefined();
    await expect(lists.page({ ...query, offset: 25 })).resolves.toEqual({ items: [], total: 25, offset: 25, root: first.root });
    await expect(lists.page({ ...query, offset: 0, cursor: '0' })).rejects.toMatchObject({ status: 400, code: 'bad_query' });
  });

  it.each(['title', '-title'] as const)('says where a letter starts by %s, for a list read by position to jump there', async (sort) => {
    const lists = new FakeCatalogueLists(500);
    const all = (await lists.page({ kind: 'movie', sort, limit: 1000 })).items;
    const { articles } = await lists.shards();
    const reached = ({ title }: { title: string }) => (sort === 'title' ? 1 : -1) * compareIndexedTitles(title, 'M', articles) >= 0;
    const jump = await lists.page({ kind: 'movie', sort, titleFrom: 'M', limit: 1 });
    expect(jump).toMatchObject({ offset: all.findIndex(reached), total: 500 });

    const list = new WindowedList((offset, limit, signal) => lists.page({ kind: 'movie', sort, offset, limit }, signal), { pageSize: 10 });
    await list.window(jump.offset, 5);
    expect(list.item(jump.offset)).toEqual(jump.items[0]);
    expect(list.item(0)).toBeUndefined();

    const exact = await lists.page({ kind: 'movie', sort, titleFrom: all[300]!.title, limit: 1 });
    expect(exact).toMatchObject({ offset: 300, items: [{ id: all[300]!.id }] });
  });

  it('is past the end from a title after them all, and refuses one in another sort', async () => {
    const lists = new FakeCatalogueLists(500);
    await expect(lists.page({ kind: 'movie', sort: 'title', titleFrom: 'Zz', limit: 1 })).resolves.toMatchObject({ items: [], offset: 500, total: 500 });
    await expect(lists.page({ kind: 'movie', sort: 'added', titleFrom: 'M', limit: 1 })).rejects.toMatchObject({ status: 400, code: 'bad_query' });
  });

  it('answers each kind it is given with as many titles, and any other with none', async () => {
    const lists = new FakeCatalogueLists(500, ['show', 'album', 'artist']);
    for (const kind of ['show', 'album', 'artist'] as const) {
      const page = await lists.page({ kind, sort: 'title', offset: 100, limit: 20 });
      expect(page).toMatchObject({ total: 500, offset: 100 });
      expect(new Set(page.items.map((item) => item.kind))).toEqual(new Set([kind]));
      await expect(lists.itemsById(page.items.map(({ id }) => id))).resolves.toEqual(page.items);
      await expect(lists.page({ kind, sort: 'title', titleFrom: page.items[0]!.title, limit: 1 })).resolves.toMatchObject({ offset: 100 });
    }
    await expect(lists.page({ kind: 'movie', sort: 'title', limit: 20 })).resolves.toMatchObject({ items: [], total: 0 });
    await expect(lists.itemsById(['movie-1', 'show-500', 'show-x', 'other'])).resolves.toEqual([]);
    const { shards } = await lists.shards();
    const held = (await Promise.all(shards.map(({ id }) => lists.shard(id!)))).flat();
    expect(held).toHaveLength(1500);
    expect(new Set(held.map(({ id }) => id)).size).toBe(1500);
  });

  it('holds every title in one of 64 shards, and names a new root when it changes', async () => {
    const lists = new FakeCatalogueLists(200);
    const before = await lists.shards();
    expect(before.shards).toHaveLength(64);
    const held = await Promise.all(before.shards.map(({ id }) => lists.shard(id!)));
    expect(new Set(held.flat().map(({ id }) => id)).size).toBe(200);
    lists.change();
    const after = await lists.shards();
    expect(after.root).not.toBe(before.root);
    expect((await lists.page({ kind: 'movie', sort: 'title', limit: 1 })).root).toBe(after.root);
    expect(after.shards.filter(({ id }, index) => id !== before.shards[index]!.id)).toHaveLength(1);
    await expect(lists.shard(before.shards[0]!.id!)).rejects.toMatchObject({ status: 404, code: 'stale_shard' });
  });
});
