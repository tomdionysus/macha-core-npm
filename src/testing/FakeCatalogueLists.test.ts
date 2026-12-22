import { describe, expect, it } from 'vitest';
import type { CatalogueSort } from '../api/CatalogueListApi.js';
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

  it('answers a window by offset, reads on by cursor, and has nothing past the end', async () => {
    const lists = new FakeCatalogueLists(25);
    const query = { kind: 'movie', sort: 'title', limit: 10 } as const;
    const first = await lists.page({ ...query, offset: 10 });
    const next = await lists.page({ ...query, cursor: first.nextCursor });
    const direct = await lists.page({ ...query, offset: 20 });
    expect(next).toEqual(direct);
    expect(next.items).toHaveLength(5);
    expect(next.nextCursor).toBeUndefined();
    await expect(lists.page({ ...query, offset: 25 })).resolves.toEqual({ items: [], total: 25, root: first.root });
    await expect(lists.page({ ...query, offset: 0, cursor: '0' })).rejects.toMatchObject({ status: 400, code: 'bad_query' });
  });

  it('holds every title in one of 64 shards, and names a new root when it changes', async () => {
    const lists = new FakeCatalogueLists(200);
    const before = await lists.shards();
    expect(before.shards).toHaveLength(64);
    const held = await Promise.all(before.shards.map(({ id }) => lists.shard(id)));
    expect(new Set(held.flat().map(({ id }) => id)).size).toBe(200);
    lists.change();
    const after = await lists.shards();
    expect(after.root).not.toBe(before.root);
    expect((await lists.page({ kind: 'movie', sort: 'title', limit: 1 })).root).toBe(after.root);
    expect(after.shards.filter(({ id }, index) => id !== before.shards[index]!.id)).toHaveLength(1);
    await expect(lists.shard(before.shards[0]!.id)).rejects.toMatchObject({ status: 404, code: 'stale_shard' });
  });
});
