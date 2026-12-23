import { describe, expect, it, vi } from 'vitest';
import { MachaApiError } from './MachaCatalogueApi.js';
import { PagedList, type ListPage } from './PagedList.js';

interface Row { id: string }
const rows = (from: number, to: number): Row[] => Array.from({ length: to - from }, (_, index) => ({ id: `r${from + index}` }));
const stale = () => new MachaApiError('stale', 400, 'stale_cursor');

/** A list of `total` rows, `size` to a page; the cursor is the position. */
function source(total: number, size: number) {
  return vi.fn(async (cursor?: string): Promise<ListPage<Row>> => {
    const start = Number(cursor ?? 0);
    const end = Math.min(start + size, total);
    return { items: rows(start, end), total, ...(end < total ? { nextCursor: String(end) } : {}) };
  });
}

describe('PagedList', () => {
  it('reads nothing until asked, then only as many pages as the count needs', async () => {
    const fetchPage = source(100, 10);
    const list = new PagedList(fetchPage);
    expect(fetchPage).not.toHaveBeenCalled();
    expect(list.total).toBeUndefined();

    await list.loadTo(15);
    expect(fetchPage.mock.calls).toEqual([[undefined], ['10']]);
    expect(list.items).toEqual(rows(0, 20));
    expect(list.total).toBe(100);
    expect(list.complete).toBe(false);

    await list.loadTo(20);
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('stops at the end, however many are asked for', async () => {
    const fetchPage = source(12, 10);
    const list = new PagedList(fetchPage);
    await list.loadTo(500);
    await list.loadTo(500);
    expect(list.items).toHaveLength(12);
    expect(list.complete).toBe(true);
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });

  it('shares one read between callers, and lets the nearer one go on first', async () => {
    const fetchPage = source(100, 10);
    const list = new PagedList(fetchPage);
    let far = false;
    const whole = list.loadTo(100).then(() => { far = true; });
    await list.loadTo(5);
    expect(far).toBe(false);
    await whole;
    expect(fetchPage).toHaveBeenCalledTimes(10);
  });

  it('shows an item that moved between pages once', async () => {
    const pages: Record<string, ListPage<Row>> = {
      '': { items: rows(0, 3), total: 5, nextCursor: 'b' },
      b: { items: [{ id: 'r1' }, ...rows(3, 5)], total: 5 },
    };
    const list = new PagedList(async (cursor = '') => pages[cursor]!);
    await list.loadTo(5);
    expect(list.items.map(({ id }) => id)).toEqual(['r0', 'r1', 'r2', 'r3', 'r4']);
  });

  it('starts again on a stale cursor, keeping what is shown until the new list is as long', async () => {
    const good = source(40, 10);
    let refuse = false;
    const seen: number[] = [];
    const list: PagedList<Row> = new PagedList(async (cursor?: string) => {
      seen.push(list.items.length);
      if (refuse && cursor === '20') { refuse = false; throw stale(); }
      return good(cursor);
    });
    await list.loadTo(20);
    refuse = true;
    await list.loadTo(30);
    expect(list.items).toEqual(rows(0, 30));
    // Never shorter while it was read again from the first page.
    expect(seen.slice(2)).toEqual([20, 20, 20, 20]);
  });

  it('gives up when every cursor is stale, and keeps what it had', async () => {
    const good = source(40, 10);
    const fetchPage = vi.fn(async (cursor?: string) => { if (cursor) throw stale(); return good(); });
    const list = new PagedList(fetchPage);
    await list.loadTo(10);
    await expect(list.loadTo(20)).rejects.toMatchObject({ code: 'stale_cursor' });
    expect(fetchPage.mock.calls.length).toBeLessThan(12);
    expect(list.items).toHaveLength(10);
  });

  it('gives up on a node whose pages never add anything', async () => {
    const fetchPage = vi.fn(async (): Promise<ListPage<Row>> => ({ items: rows(0, 2), total: 9, nextCursor: 'same' }));
    const list = new PagedList(fetchPage);
    await expect(list.loadTo(9)).rejects.toThrow();
    expect(fetchPage.mock.calls.length).toBeLessThan(12);
  });

  it('fails the call that met an error, and goes on from there on the next', async () => {
    const good = source(30, 10);
    const fetchPage = vi.fn((cursor?: string) => good(cursor)).mockImplementationOnce(good).mockRejectedValueOnce(new TypeError('gone'));
    const list = new PagedList(fetchPage);
    await expect(list.loadTo(20)).rejects.toThrow('gone');
    expect(list.items).toHaveLength(10);
    await list.loadTo(20);
    expect(list.items).toEqual(rows(0, 20));
  });
});
