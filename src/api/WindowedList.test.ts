import { describe, expect, it, vi } from 'vitest';
import { FakeCatalogueLists } from '../testing/FakeCatalogueLists.js';
import { WindowedList, type RootedPage } from './WindowedList.js';

interface Row { id: string }

const PAGE = 10;

/** A list of `total` rows, each named by its position and the root it was read under. */
function server(total: number) {
  const state = { total, root: 'r1' };
  const answer = (offset: number, limit: number): RootedPage<Row> => ({
    items: Array.from({ length: Math.max(0, Math.min(limit, state.total - offset)) }, (_, index) => ({ id: `${state.root}:${offset + index}` })),
    total: state.total, root: state.root,
  });
  const fetchPage = vi.fn(async (offset: number, limit: number, _signal: AbortSignal) => answer(offset, limit));
  const changed = vi.fn();
  const list = new WindowedList<Row>(fetchPage, { pageSize: PAGE, keepPages: 2, onChange: changed });
  return { state, answer, fetchPage, changed, list, offsets: () => fetchPage.mock.calls.map(([offset]) => offset) };
}

/** Reads that are answered by hand, by offset. */
function held(fetchPage: ReturnType<typeof server>['fetchPage']) {
  const reads = new Map<number, { signal: AbortSignal; answer: (page: RootedPage<Row>) => void; fail: (error: unknown) => void }>();
  fetchPage.mockImplementation((offset, _limit, signal) => new Promise((answer, fail) => { reads.set(offset, { signal, answer, fail }); }));
  return reads;
}

const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });

describe('WindowedList', () => {
  it('asks nothing until looked at, then only the pages covering the window', async () => {
    const { list, offsets, fetchPage } = server(1000);
    expect(list.total).toBeUndefined();
    expect(fetchPage).not.toHaveBeenCalled();
    await list.window(5, 10);
    expect(offsets()).toEqual([0, 10]);
    expect(fetchPage.mock.calls[0]![1]).toBe(PAGE);
    expect(list.total).toBe(1000);
    expect(list.item(14)?.id).toBe('r1:14');
    expect(list.item(20)).toBeUndefined();
  });

  it('jumps without reading what lies between', async () => {
    const { list, offsets } = server(50_000);
    await list.window(0, 10);
    await list.window(40_000, 10);
    expect(offsets()).toEqual([0, 40_000]);
    expect(list.item(40_003)?.id).toBe('r1:40003');
  });

  it('reads a page once while it is near, and lets go of it when it is far', async () => {
    const { list, fetchPage, offsets } = server(1000);
    await list.window(0, 10);
    await list.window(20, 10);
    fetchPage.mockClear();
    await list.window(0, 10);
    expect(offsets()).toEqual([]);
    await list.window(30, 10);
    expect(list.item(0)).toBeUndefined();
    expect(list.item(20)).toBeDefined();
  });

  it('cancels a read no longer wanted, ends the wait for it, and ignores its answer', async () => {
    const { list, fetchPage, answer } = server(1000);
    const reads = held(fetchPage);
    const left = list.window(0, 20);
    const wanted = list.window(10, 20);
    await expect(left).resolves.toBeUndefined();
    expect([0, 10, 20].map((offset) => reads.get(offset)!.signal.aborted)).toEqual([true, false, false]);
    expect(fetchPage).toHaveBeenCalledTimes(3);
    for (const [offset, read] of reads) read.answer(answer(offset, PAGE));
    await wanted;
    expect(list.item(0)).toBeUndefined();
    expect(list.item(29)).toBeDefined();
  });

  it('reads at most four pages at once', async () => {
    const { list, fetchPage, answer } = server(1000);
    let reading = 0;
    let most = 0;
    fetchPage.mockImplementation(async (offset, limit) => {
      most = Math.max(most, reading += 1);
      await settle();
      reading -= 1;
      return answer(offset, limit);
    });
    await list.window(0, 100);
    expect(fetchPage).toHaveBeenCalledTimes(10);
    expect(most).toBe(4);
  });

  it('says when a read fails, keeps the rest, and asks again at the next window', async () => {
    const { list, fetchPage, offsets } = server(1000);
    fetchPage.mockRejectedValueOnce(new TypeError('offline'));
    await expect(list.window(0, 20)).rejects.toThrow('offline');
    expect(offsets()).toEqual([0, 10]);
    expect(list.item(10)).toBeDefined();
    fetchPage.mockClear();
    await list.window(0, 20);
    expect(offsets()).toEqual([0]);
  });

  it('shows what it had until a changed catalogue replaces it', async () => {
    const { list, state, fetchPage, answer } = server(1000);
    await list.window(0, 20);
    state.root = 'r2';
    state.total = 1001;
    const reads = held(fetchPage);
    const wanted = list.window(0, 30);
    reads.get(20)!.answer(answer(20, PAGE));
    await settle();
    expect(list.total).toBe(1001);
    expect(list.item(0)?.id).toBe('r1:0');
    expect([...reads.keys()].sort((a, b) => a - b)).toEqual([0, 10, 20]);
    reads.get(0)!.answer(answer(0, PAGE));
    reads.get(10)!.answer(answer(10, PAGE));
    await wanted;
    expect([0, 10, 20].map((index) => list.item(index)?.id)).toEqual(['r2:0', 'r2:10', 'r2:20']);
  });

  it('settles when two nodes hold different catalogues, and does not swing between their totals', async () => {
    const { list, fetchPage } = server(1000);
    let reads = 0;
    fetchPage.mockImplementation(async (offset) => {
      reads += 1;
      const root = offset === 0 ? 'old' : 'new';
      return { items: [{ id: `${root}:${offset}` }], total: root === 'old' ? 1000 : 1001, root };
    });
    for (let turn = 0; turn < 5; turn += 1) await list.window(0, 30);
    expect(reads).toBe(4);
    expect(list.total).toBe(1001);
  });

  it('is not kept reading by a catalogue that changes with every answer', async () => {
    const { list, fetchPage } = server(1000);
    let reads = 0;
    fetchPage.mockImplementation(async (offset) => ({ items: [{ id: `${offset}` }], total: 1000, root: `r${reads += 1}` }));
    await list.window(0, 30);
    expect(reads).toBeLessThanOrEqual(6);
  });

  it('reads the window again on refresh, and then a page elsewhere when it is looked at', async () => {
    const { list, state, fetchPage, offsets } = server(1000);
    await list.window(0, 20);
    await list.window(0, 10);
    state.root = 'r2';
    fetchPage.mockClear();
    await list.refresh();
    expect(offsets()).toEqual([0]);
    expect(list.item(0)?.id).toBe('r2:0');
    expect(list.item(10)?.id).toBe('r1:10');
    await list.window(10, 10);
    expect(list.item(10)?.id).toBe('r2:10');
  });

  it('reads again on refresh a page that was not the first one read', async () => {
    const { list, state } = server(1000);
    await list.window(0, 10);
    await list.window(10, 10);
    state.root = 'r2';
    await list.refresh();
    expect(list.item(10)?.id).toBe('r2:10');
  });

  it('does not take a cancelled read for a failed one', async () => {
    const { list, fetchPage, answer } = server(1000);
    const reads = held(fetchPage);
    const left = list.window(0, 10);
    const wanted = list.window(10, 10);
    reads.get(0)!.fail(new Error('aborted'));
    await settle();
    reads.get(10)!.answer(answer(10, PAGE));
    await expect(Promise.all([left, wanted])).resolves.toBeDefined();
  });

  it('notices on refresh a catalogue put back as it was', async () => {
    const { list, state } = server(1000);
    await list.window(0, 10);
    Object.assign(state, { root: 'r2', total: 1001 });
    await list.refresh();
    Object.assign(state, { root: 'r1', total: 1000 });
    await list.refresh();
    expect(list.item(0)?.id).toBe('r1:0');
    expect(list.total).toBe(1000);
  });

  it('stops every read on close, ends the wait, and reads nothing more', async () => {
    const { list, fetchPage } = server(1000);
    const reads = held(fetchPage);
    const wanted = list.window(0, 100);
    list.close();
    await expect(wanted).resolves.toBeUndefined();
    expect([...reads.values()].every(({ signal }) => signal.aborted)).toBe(true);
    await list.window(500, 10);
    expect(fetchPage).toHaveBeenCalledTimes(4);
  });

  it('tells of each page as it arrives', async () => {
    const { list, changed, fetchPage, answer } = server(1000);
    const reads = held(fetchPage);
    const wanted = list.window(0, 20);
    reads.get(10)!.answer(answer(10, PAGE));
    await settle();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(list.item(10)).toBeDefined();
    reads.get(0)!.answer(answer(0, PAGE));
    await wanted;
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('asks for nothing past the end, and nothing for an empty window', async () => {
    const { list, fetchPage, offsets } = server(25);
    await list.window(5, 0);
    expect(fetchPage).not.toHaveBeenCalled();
    await list.window(0, 10);
    fetchPage.mockClear();
    await list.window(20, 100);
    expect(offsets()).toEqual([20]);
    expect(list.item(24)).toBeDefined();
    await list.window(500, 10);
    expect(offsets()).toEqual([20]);
  });

  it('shows no row past the total when the list shrinks', async () => {
    const { list, state } = server(25);
    await list.window(0, 25);
    await list.window(0, 5);
    state.root = 'r2';
    state.total = 5;
    await list.refresh();
    expect(list.total).toBe(5);
    expect(list.item(4)?.id).toBe('r2:4');
    expect(list.item(12)).toBeUndefined();
  });

  it('holds a few pages of fifty thousand titles, wherever it is dragged', async () => {
    const lists = new FakeCatalogueLists(50_000);
    const page = vi.spyOn(lists, 'page');
    const list = new WindowedList((offset, limit, signal) => lists.page({ kind: 'movie', sort: 'title', offset, limit }, signal));
    const last = [];
    for (let start = 0; start < 50_000; start += 5_000) last.push(list.window(start, 30));
    await Promise.all(last);
    await list.window(49_980, 30);
    expect(list.total).toBe(50_000);
    expect(list.item(49_999)).toBeDefined();
    expect(list.item(0)).toBeUndefined();
    expect(page.mock.calls.length).toBeLessThan(25);
  });
});
