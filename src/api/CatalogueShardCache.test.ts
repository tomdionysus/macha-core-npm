import { describe, expect, it, vi } from 'vitest';
import type { CatalogueKind } from './CatalogueApi.js';
import type { CatalogueShardItem, CatalogueSort } from './CatalogueListApi.js';
import { CatalogueShardCache, type CatalogueShardStore } from './CatalogueShardCache.js';
import { MachaApiError } from './MachaCatalogueApi.js';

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
  const shards = vi.fn(async () => ({
    root: state.ids.join(), shards: state.ids.map((id, index) => ({ index, id })), articles: state.articles,
  }));
  const shard = vi.fn(async (id: string) => {
    const found = state.content[id];
    if (!found || !state.ids.includes(id)) throw new MachaApiError('superseded', 404, 'stale_shard');
    return found;
  });
  return { state, shards, shard, cache: new CatalogueShardCache({ shards, shard }) };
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
    expect(titles(cache.find('movie', ''))).toEqual(['Alien', 'Brazil']);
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
    expect(titles(cache.find('movie', ''))).toEqual(['The Matrix', 'Der Untergang']);
  });

  it('reads again only the shard that changed, and replaces all it held', async () => {
    const { cache, state, shard } = catalogue({ a: [item('1', 'Alien'), item('3', 'Akira')], b: [item('2', 'Brazil')] });
    await cache.refresh();
    shard.mockClear();
    state.content.a2 = [item('1', 'Aliens')];
    state.ids = ['a2', 'b'];
    await cache.refresh();
    expect(shard.mock.calls.map(([id]) => id)).toEqual(['a2']);
    expect(titles(cache.find('movie', ''))).toEqual(['Aliens', 'Brazil']);
  });

  it('finds the text anywhere in the title, whatever its case and accents, in title order', async () => {
    const { cache } = catalogue({
      a: [item('1', 'The Fiancée'), item('2', 'Finance'), item('3', 'Am\u00e9lie')],
      b: [item('4', 'A Fiance Too Far'), item('5', 'Fiance', 'show')],
    });
    await cache.refresh();
    expect(titles(cache.find('movie', ' FIANCE '))).toEqual(['A Fiance Too Far', 'The Fiancée']);
    expect(titles(cache.find('movie', 'ame\u0301l'))).toEqual(['Am\u00e9lie']);
    expect(titles(cache.find('movie', 'amelie'))).toEqual(['Am\u00e9lie']);
    expect(titles(cache.find('movie', 'fin\u00e1nce'))).toEqual(['Finance']);
    expect(titles(cache.find('show', 'fiance'))).toEqual(['Fiance']);
    expect(cache.find('movie', 'zzz')).toEqual([]);
  });

  it('reads the list again when a shard is superseded as it is read', async () => {
    const { cache, state, shards, shard } = catalogue({ a: [item('1', 'Alien')], b: [item('2', 'Brazil')] });
    shards.mockImplementationOnce(async () => ({ root: 'old', shards: [{ index: 0, id: 'old' }, { index: 1, id: 'b' }], articles: [] }));
    await cache.refresh();
    expect(shards).toHaveBeenCalledTimes(2);
    expect(shard.mock.calls.filter(([id]) => id === 'b')).toHaveLength(1);
    expect(titles(cache.find('movie', ''))).toEqual(['Alien', 'Brazil']);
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
    expect(titles(cache.find('movie', ''))).toEqual(['Brazil']);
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
    expect(titles(cache.find('movie', ''))).toEqual(['Brazil']);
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
    const by = (sort: CatalogueSort) => titles(cache.find('movie', '', sort));
    expect(by('title')).toEqual(['Alpha', 'Beta', 'Delta', 'Gamma']);
    expect(by('-title')).toEqual(['Gamma', 'Delta', 'Beta', 'Alpha']);
    expect(by('year')).toEqual(['Gamma', 'Beta', 'Delta', 'Alpha']);
    expect(by('-year')).toEqual(['Beta', 'Delta', 'Gamma', 'Alpha']);
    expect(by('added')).toEqual(['Alpha', 'Gamma', 'Beta', 'Delta']);
    expect(by('-added')).toEqual(['Beta', 'Gamma', 'Alpha', 'Delta']);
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
    await new CatalogueShardCache({ shards, shard }, store).refresh();
    expect([...store.held.keys()].sort()).toEqual(['a', 'b']);

    shard.mockClear();
    state.content.a2 = [item('1', 'Aliens')];
    state.ids = ['a2', 'b'];
    const restarted = new CatalogueShardCache({ shards, shard }, store);
    await restarted.refresh();
    expect(shard.mock.calls.map(([id]) => id)).toEqual(['a2']);
    expect(titles(restarted.find('movie', ''))).toEqual(['Aliens', 'Brazil']);
    expect([...store.held.keys()].sort()).toEqual(['a2', 'b']);
  });

  it('works on when every call of the store fails', async () => {
    const { shards, shard } = catalogue({ a: [item('1', 'Alien')] });
    const fail = async (): Promise<never> => { throw new Error('disk'); };
    const cache = new CatalogueShardCache({ shards, shard }, { read: fail, write: fail, keep: fail });
    await cache.refresh();
    expect(titles(cache.find('movie', ''))).toEqual(['Alien']);
  });

  it.each([['not a list', 'text'], ['a list of something else', [{ id: '1' }, null]]])('reads a shard again when the store holds %s', async (_name, damaged) => {
    const { shards, shard } = catalogue({ a: [item('1', 'Alien')] });
    const store = memory();
    store.held.set('a', damaged as never);
    const cache = new CatalogueShardCache({ shards, shard }, store);
    await cache.refresh();
    expect(shard).toHaveBeenCalledTimes(1);
    expect(titles(cache.find('movie', ''))).toEqual(['Alien']);
  });

  it('drops nothing from the store when a refresh fails', async () => {
    const { state, shards, shard } = catalogue({ a: [item('1', 'Alien')] });
    const store = memory();
    await new CatalogueShardCache({ shards, shard }, store).refresh();
    state.content.a2 = [];
    state.ids = ['a2'];
    shard.mockRejectedValueOnce(new TypeError('gone'));
    await expect(new CatalogueShardCache({ shards, shard }, store).refresh()).rejects.toThrow('gone');
    expect([...store.held.keys()]).toEqual(['a']);
  });
});
