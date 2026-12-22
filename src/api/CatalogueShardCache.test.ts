import { describe, expect, it, vi } from 'vitest';
import type { CatalogueKind } from './CatalogueApi.js';
import type { CatalogueShardItem } from './CatalogueListApi.js';
import { CatalogueShardCache } from './CatalogueShardCache.js';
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
  const state = { ids: Object.keys(content), content, articles: ['the'] };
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
    expect(cache.articles).toEqual(['the']);
    expect(titles(cache.find('movie', ''))).toEqual(['Alien', 'Brazil']);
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
});
