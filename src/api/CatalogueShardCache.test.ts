import { describe, expect, it, vi } from 'vitest';
import type { CatalogueKind } from './CatalogueApi.js';
import type { CatalogueShardItem, CatalogueShardList, CatalogueSort } from './CatalogueListApi.js';
import { CatalogueShardCache, type CatalogueShardStore } from './CatalogueShardCache.js';
import { MachaApiError } from './MachaCatalogueApi.js';
import { TimeSlices } from '../runtime/TimeSlices.js';
import { FakeCatalogueLists } from '../testing/FakeCatalogueLists.js';

/** Never due: these tests are about what is held, not when. */
const unhurried = () => new TimeSlices(() => 0, async () => undefined);

function item(id: string, title: string, kind: CatalogueKind = 'movie'): CatalogueShardItem {
  return {
    id, kind, title, sort_title: title, synopsis: '', parent_id: null, year: null, season_number: null,
    episode_number: null, disc_number: null, track_number: null, aliases: [], external_ids: {}, media_ids: [],
    artwork: [], revision: 1, updated_ns: 0,
  };
}

/** A catalogue of shards; the id of each names its content, as a hash would. */
function catalogue(content: Record<string, CatalogueShardItem[]>) {
  const state = { ids: Object.keys(content), content, articles: ['the', 'a'] };
  const shards = vi.fn(async (): Promise<CatalogueShardList> => ({
    root: state.ids.join(), shards: state.ids.map((id, index) => ({ index, id })), articles: state.articles,
  }));
  const shard = vi.fn(async (id: string) => {
    const found = state.content[id];
    if (!found || !state.ids.includes(id)) throw new MachaApiError('superseded', 404, 'stale_shard');
    return found;
  });
  return { state, shards, shard, cache: new CatalogueShardCache({ shards, shard }, unhurried()) };
}

const titles = (found: readonly CatalogueShardItem[]) => found.map(({ title }) => title);

describe('CatalogueShardCache', () => {
  it('asks nothing until refreshed, then holds every shard and the articles', async () => {
    const { cache, shards, shard } = catalogue({ a: [item('1', 'Alien')], b: [item('2', 'Brazil')] });
    expect(shards).not.toHaveBeenCalled();
    expect(cache.articles).toBeUndefined();
    await cache.refresh();
    expect(shard).toHaveBeenCalledTimes(2);
    expect(cache.articles).toEqual(['the', 'a']);
    expect(titles(await cache.find('movie', ''))).toEqual(['Alien', 'Brazil']);
  });

  it('reads the articles alone, without a shard, and keeps them when a later read fails', async () => {
    const { cache, shards, shard } = catalogue({ a: [item('1', 'Alien')] });
    await expect(cache.readArticles()).resolves.toEqual(['the', 'a']);
    expect(cache.articles).toEqual(['the', 'a']);
    expect(shard).not.toHaveBeenCalled();
    shards.mockRejectedValueOnce(new TypeError('offline'));
    await expect(cache.readArticles()).rejects.toThrow('offline');
    expect(cache.articles).toEqual(['the', 'a']);
  });

  it('orders by the articles the server lists', async () => {
    const { cache, state } = catalogue({ a: [item('1', 'Der Untergang'), item('2', 'The Matrix')] });
    state.articles = ['der'];
    await cache.refresh();
    expect(titles(await cache.find('movie', ''))).toEqual(['The Matrix', 'Der Untergang']);
  });

  it('reads again only the shard that changed, and replaces all it held', async () => {
    const { cache, state, shard } = catalogue({ a: [item('1', 'Alien'), item('3', 'Akira')], b: [item('2', 'Brazil')] });
    await cache.refresh();
    shard.mockClear();
    state.content.a2 = [item('1', 'Aliens')];
    state.ids = ['a2', 'b'];
    await cache.refresh();
    expect(shard.mock.calls.map(([id]) => id)).toEqual(['a2']);
    expect(titles(await cache.find('movie', ''))).toEqual(['Aliens', 'Brazil']);
  });

  it('asks for no shard that holds nothing, and drops what one held before', async () => {
    const { cache, shards, shard } = catalogue({ a: [item('1', 'Alien')], b: [item('2', 'Brazil')] });
    const list = (second: string | null) => async () => ({
      root: String(second), shards: [{ index: 0, id: 'a' }, { index: 1, id: second }, { index: 2, id: null }], articles: [],
    });
    const progress: number[][] = [];
    shards.mockImplementation(list('b'));
    await cache.refresh((left, total) => progress.push([left, total]));
    expect(shard.mock.calls.map(([id]) => id)).toEqual(['a', 'b']);
    expect(progress).toEqual([[2, 2], [1, 2], [0, 2]]);

    shard.mockClear();
    shards.mockImplementation(list(null));
    await cache.refresh();
    expect(shard).not.toHaveBeenCalled();
    expect(titles(await cache.find('movie', ''))).toEqual(['Alien']);
  });

  it('orders by the sort title where there is one, as the server does', async () => {
    const { cache } = catalogue({ a: [
      { ...item('1', 'Zulu'), sort_title: 'Aardvark' }, { ...item('2', 'Brazil'), sort_title: '' }, item('3', 'Alien'),
    ] });
    await cache.refresh();
    expect(titles(await cache.find('movie', ''))).toEqual(['Zulu', 'Alien', 'Brazil']);
  });

  it('finds the text anywhere in the title, whatever its case and accents, in title order', async () => {
    const { cache } = catalogue({
      a: [item('1', 'The Fiancée'), item('2', 'Finance'), item('3', 'Am\u00e9lie')],
      b: [item('4', 'A Fiance Too Far'), item('5', 'Fiance', 'show')],
    });
    await cache.refresh();
    expect(titles(await cache.find('movie', ' FIANCE '))).toEqual(['A Fiance Too Far', 'The Fiancée']);
    expect(titles(await cache.find('movie', 'ame\u0301l'))).toEqual(['Am\u00e9lie']);
    expect(titles(await cache.find('movie', 'amelie'))).toEqual(['Am\u00e9lie']);
    expect(titles(await cache.find('movie', 'fin\u00e1nce'))).toEqual(['Finance']);
    expect(titles(await cache.find('show', 'fiance'))).toEqual(['Fiance']);
    expect(await cache.find('movie', 'zzz')).toEqual([]);
  });

  it('reads the list again when a shard is superseded as it is read', async () => {
    const { cache, state, shards, shard } = catalogue({ a: [item('1', 'Alien')], b: [item('2', 'Brazil')] });
    shards.mockImplementationOnce(async () => ({ root: 'old', shards: [{ index: 0, id: 'old' }, { index: 1, id: 'b' }], articles: [] }));
    await cache.refresh();
    expect(shards).toHaveBeenCalledTimes(2);
    expect(shard.mock.calls.filter(([id]) => id === 'b')).toHaveLength(1);
    expect(titles(await cache.find('movie', ''))).toEqual(['Alien', 'Brazil']);
    expect(cache.articles).toEqual(state.articles);
  });

  it('gives up when every list names a superseded shard', async () => {
    const { cache, state, shards } = catalogue({ b: [item('2', 'Brazil')] });
    state.ids = ['gone', 'b'];
    await expect(cache.refresh()).rejects.toMatchObject({ code: 'stale_shard' });
    expect(shards.mock.calls.length).toBeLessThan(6);
  });

  it('keeps what it read when a shard fails, and next time reads only the rest', async () => {
    const { cache, shard } = catalogue({ a: [item('1', 'Alien')], b: [item('2', 'Brazil')] });
    shard.mockImplementationOnce(async () => { throw new TypeError('gone'); });
    await expect(cache.refresh()).rejects.toThrow('gone');
    expect(titles(await cache.find('movie', ''))).toEqual(['Brazil']);
    shard.mockClear();
    await cache.refresh();
    expect(shard.mock.calls.map(([id]) => id)).toEqual(['a']);
  });

  it('waits for the shards still arriving when one fails', async () => {
    const { cache, shard, state } = catalogue({ a: [item('1', 'Alien')], b: [item('2', 'Brazil')] });
    shard.mockImplementationOnce(async () => { throw new TypeError('gone'); });
    shard.mockImplementationOnce(async (id) => {
      await new Promise((resolve) => { setTimeout(resolve, 5); });
      return state.content[id]!;
    });
    await expect(cache.refresh()).rejects.toThrow('gone');
    expect(titles(await cache.find('movie', ''))).toEqual(['Brazil']);
  });

  it('shares one refresh between callers, and reads at most four shards at once', async () => {
    const content = Object.fromEntries(Array.from({ length: 64 }, (_, index) => [`s${index}`, [item(`${index}`, `T${index}`)]]));
    const { cache, shards, shard, state } = catalogue(content);
    let reading = 0;
    let most = 0;
    shard.mockImplementation(async (id: string) => {
      reading += 1;
      most = Math.max(most, reading);
      await Promise.resolve();
      reading -= 1;
      return state.content[id]!;
    });
    await Promise.all([cache.refresh(), cache.refresh()]);
    expect(shards).toHaveBeenCalledTimes(1);
    expect(shard).toHaveBeenCalledTimes(64);
    expect(most).toBe(4);
  });

  it('orders hits by the sort asked, an unknown year last both ways', async () => {
    const { cache } = catalogue({
      a: [{ ...item('4', 'Delta'), year: 1990 }, { ...item('2', 'Alpha'), added_ns: 1 }],
      b: [{ ...item('3', 'Gamma'), year: 1980, added_ns: 2 }, { ...item('1', 'Beta'), year: 1990, added_ns: 3 }],
    });
    await cache.refresh();
    const by = async (sort: CatalogueSort) => titles(await cache.find('movie', '', sort));
    expect(await by('title')).toEqual(['Alpha', 'Beta', 'Delta', 'Gamma']);
    expect(await by('-title')).toEqual(['Gamma', 'Delta', 'Beta', 'Alpha']);
    expect(await by('year')).toEqual(['Gamma', 'Beta', 'Delta', 'Alpha']);
    expect(await by('-year')).toEqual(['Beta', 'Delta', 'Gamma', 'Alpha']);
    expect(await by('added')).toEqual(['Alpha', 'Gamma', 'Beta', 'Delta']);
    expect(await by('-added')).toEqual(['Beta', 'Gamma', 'Alpha', 'Delta']);
  });

  it('tells every caller how many shards are left, of how many', async () => {
    const { cache, state } = catalogue({ a: [item('1', 'Alien')], b: [item('2', 'Brazil')] });
    const first: number[][] = [];
    const second: number[][] = [];
    await Promise.all([
      cache.refresh((left, total) => first.push([left, total])),
      cache.refresh((left, total) => second.push([left, total])),
    ]);
    expect(first).toEqual([[2, 2], [1, 2], [0, 2]]);
    expect(second).toEqual(first);
    state.content.a2 = [];
    state.ids = ['a2', 'b'];
    const change: number[][] = [];
    await cache.refresh((left, total) => change.push([left, total]));
    expect(change).toEqual([[1, 2], [0, 2]]);
    expect(first).toHaveLength(3);
  });

  it('stops for a caller that leaves, and for all of them only when the last has', async () => {
    const { cache, shard } = catalogue(Object.fromEntries(Array.from({ length: 64 }, (_, index) => [`s${index}`, [item(`${index}`, `T${index}`)]])));
    const [one, two] = [new AbortController(), new AbortController()];
    const signals: AbortSignal[] = [];
    let release = () => undefined as void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    shard.mockImplementation(async (id: string, signal?: AbortSignal) => { signals.push(signal!); await gate; return [item(id, id)]; });
    const [first, second] = [cache.refresh(undefined, one.signal), cache.refresh(undefined, two.signal)];
    await vi.waitFor(() => expect(signals).toHaveLength(4));
    one.abort(new Error('left'));
    await expect(first).rejects.toThrow('left');
    expect(signals[0]!.aborted).toBe(false);
    two.abort(new Error('left too'));
    await expect(second).rejects.toThrow('left too');
    expect(signals[0]!.aborted).toBe(true);
    release();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(shard).toHaveBeenCalledTimes(4);
    expect(await cache.find('movie', '')).toEqual([]);

    await cache.refresh();
    expect(await cache.find('movie', '')).toHaveLength(64);
    await expect(cache.refresh(undefined, one.signal)).rejects.toThrow('left');
  });

  it('starts afresh when asked again as the last caller leaves, and shares that one', async () => {
    const { cache, shards } = catalogue({ a: [item('1', 'Alien')] });
    const list = await shards();
    shards.mockClear();
    const answers: Array<() => void> = [];
    shards.mockImplementation(() => new Promise((resolve) => { answers.push(() => resolve(list)); }));
    const left = new AbortController();
    const first = cache.refresh(undefined, left.signal);
    left.abort(new Error('left'));
    const second = cache.refresh();
    await expect(first).rejects.toThrow('left');
    expect(shards).toHaveBeenCalledTimes(2);
    answers[0]!();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    const third = cache.refresh();
    expect(shards).toHaveBeenCalledTimes(2);
    answers[1]!();
    await Promise.all([second, third]);
    expect(titles(await cache.find('movie', ''))).toEqual(['Alien']);
  });

  it('refuses a shard whose items are not items', async () => {
    const { cache } = catalogue({ a: [{ id: '1' } as CatalogueShardItem] });
    await expect(cache.refresh()).rejects.toMatchObject({ code: 'invalid_response' });
  });
});

describe('CatalogueShardCache over fifty thousand titles', () => {
  const COUNT = 50_000;

  /** Looking at a title is the work, several times slower than on a slow phone; reading the clock is counted apart. */
  function counted() {
    const lists = new FakeCatalogueLists(COUNT);
    const work = { clock: 0, since: 0, longest: 0, pauses: 0, reads: 0 };
    const slices = new TimeSlices(() => { work.reads += 1; return work.clock; }, async () => {
      work.longest = Math.max(work.longest, work.clock - work.since);
      work.since = work.clock;
      work.pauses += 1;
    }, 4);
    const slow = (title: CatalogueShardItem): CatalogueShardItem => Object.defineProperty({ ...title }, 'kind', {
      get: () => { work.clock += 0.02; return title.kind; },
    });
    const cache = new CatalogueShardCache({
      shards: () => lists.shards(),
      shard: async (id) => (await lists.shard(id)).map(slow),
    }, slices);
    const restart = () => { Object.assign(work, { since: work.clock, longest: 0, pauses: 0, reads: 0 }); };
    return { lists, work, cache, restart };
  }

  it('reads, filters and sorts in short tasks, and answers what one task would', async () => {
    const { lists, work, cache, restart } = counted();
    await cache.refresh();
    expect(work.pauses).toBeGreaterThan(COUNT / 400);
    expect(work.longest).toBeLessThan(6);
    restart();
    const found = await cache.find('movie', '');
    expect(work.pauses).toBeGreaterThan(COUNT / 400);
    expect(work.longest).toBeLessThan(6);
    // More than looking at the titles needs: the sort can pause too.
    expect(work.reads).toBeGreaterThan(COUNT);
    expect(found).toHaveLength(COUNT);
    const page = await lists.page({ kind: 'movie', sort: 'title', limit: 1000 });
    expect(found.slice(0, 1000).map(({ id }) => id)).toEqual(page.items.map(({ id }) => id));
  });

  it('does not look at the clock after every title, which costs more than looking at the title', async () => {
    const { work, cache, restart } = counted();
    await cache.refresh();
    expect(work.reads).toBeLessThan(COUNT / 5);
    restart();
    await cache.find('movie', 'mead');
    expect(work.reads).toBeLessThan(COUNT / 5);
  });

  it('stops a filter that is no longer wanted', async () => {
    const { work, cache, restart } = counted();
    await cache.refresh();
    restart();
    const left = new AbortController();
    const finding = cache.find('movie', '', 'title', left.signal);
    left.abort();
    await expect(finding).rejects.toMatchObject({ name: 'AbortError' });
    expect(work.pauses).toBeLessThan(3);
  });
});

describe('CatalogueShardCache with a store', () => {
  function memory(): CatalogueShardStore & { held: Map<string, readonly CatalogueShardItem[]> } {
    const held = new Map<string, readonly CatalogueShardItem[]>();
    return {
      held,
      read: async (id) => held.get(id),
      write: async (id, items) => { held.set(id, items); },
      keep: async (ids) => { for (const id of [...held.keys()]) if (!ids.includes(id)) held.delete(id); },
    };
  }

  it('reads from a node only what the store does not hold, and drops what was superseded', async () => {
    const { state, shards, shard } = catalogue({ a: [item('1', 'Alien')], b: [item('2', 'Brazil')] });
    const store = memory();
    await new CatalogueShardCache({ shards, shard }, unhurried(), store).refresh();
    expect([...store.held.keys()].sort()).toEqual(['a', 'b']);

    shard.mockClear();
    state.content.a2 = [item('1', 'Aliens')];
    state.ids = ['a2', 'b'];
    const restarted = new CatalogueShardCache({ shards, shard }, unhurried(), store);
    await restarted.refresh();
    expect(shard.mock.calls.map(([id]) => id)).toEqual(['a2']);
    expect(titles(await restarted.find('movie', ''))).toEqual(['Aliens', 'Brazil']);
    expect([...store.held.keys()].sort()).toEqual(['a2', 'b']);
  });

  it('drops a shard from the store once it holds nothing', async () => {
    const { shards, shard } = catalogue({ a: [item('1', 'Alien')], b: [item('2', 'Brazil')] });
    const store = memory();
    const cache = new CatalogueShardCache({ shards, shard }, unhurried(), store);
    await cache.refresh();
    const keep = vi.spyOn(store, 'keep');
    shards.mockImplementation(async () => ({ root: 'r', shards: [{ index: 0, id: 'a' }, { index: 1, id: null }], articles: [] }));
    await cache.refresh();
    expect(keep.mock.calls).toEqual([[['a']]]);
    expect([...store.held.keys()]).toEqual(['a']);
  });

  it('works on when every call of the store fails', async () => {
    const { shards, shard } = catalogue({ a: [item('1', 'Alien')] });
    const fail = async (): Promise<never> => { throw new Error('disk'); };
    const cache = new CatalogueShardCache({ shards, shard }, unhurried(), { read: fail, write: fail, keep: fail });
    await cache.refresh();
    expect(titles(await cache.find('movie', ''))).toEqual(['Alien']);
  });

  it.each([['not a list', 'text'], ['a list of something else', [{ id: '1' }, null]]])('reads a shard again when the store holds %s', async (_name, damaged) => {
    const { shards, shard } = catalogue({ a: [item('1', 'Alien')] });
    const store = memory();
    store.held.set('a', damaged as never);
    const cache = new CatalogueShardCache({ shards, shard }, unhurried(), store);
    await cache.refresh();
    expect(shard).toHaveBeenCalledTimes(1);
    expect(titles(await cache.find('movie', ''))).toEqual(['Alien']);
  });

  it('drops nothing from the store when a refresh fails', async () => {
    const { state, shards, shard } = catalogue({ a: [item('1', 'Alien')] });
    const store = memory();
    await new CatalogueShardCache({ shards, shard }, unhurried(), store).refresh();
    state.content.a2 = [];
    state.ids = ['a2'];
    shard.mockRejectedValueOnce(new TypeError('gone'));
    await expect(new CatalogueShardCache({ shards, shard }, unhurried(), store).refresh()).rejects.toThrow('gone');
    expect([...store.held.keys()]).toEqual(['a']);
  });
});
