import { afterEach, describe, expect, it, vi } from 'vitest';
import { bootstrapEndpoints, EndpointRegistry } from '../cluster/EndpointRegistry.js';
import { CATALOGUE_LISTS_UNSUPPORTED_CODE, MAX_CATALOGUE_IDS } from './CatalogueListApi.js';
import { ClusterCatalogueApi } from './ClusterCatalogueApi.js';
import { isCatalogueListsUnsupported, MachaCatalogueApi } from './MachaCatalogueApi.js';

const SHARDS = Array.from({ length: 64 }, (_, index) => ({ index, id: `sha-${index}` }));

function response(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
}

function refusal(status: number, code: string): Response {
  return response({ status, error: { code, message: code } }, status);
}

/** The catalogue routes' own refusals; `refusal` is the shape of the reader of pages they share. */
function flatRefusal(status: number, code: string): Response {
  return response({ error: code, message: code }, status);
}

function item(id: string, partial: object = {}) {
  return {
    id, kind: 'track', title: id, sort_title: id, synopsis: '', parent_id: null, year: null, season_number: null,
    episode_number: null, disc_number: null, track_number: null, aliases: [], external_ids: {}, media_ids: [],
    artwork: [], revision: 1, updated_ns: 0, ...partial,
  };
}

/** Answers by host, and records every request. */
function nodes(answers: Record<string, (url: URL) => Response>): URL[] {
  const asked: URL[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = new URL(input);
    asked.push(url);
    return answers[url.hostname]!(url);
  }));
  return asked;
}

function cluster(...hosts: string[]) {
  const registry = new EndpointRegistry(bootstrapEndpoints(hosts.map((host) => `http://${host}`)));
  return { api: new ClusterCatalogueApi(registry), failures: vi.spyOn(registry, 'recordFailure') };
}

afterEach(() => vi.unstubAllGlobals());

describe('sorted catalogue lists, one node', () => {
  it('asks for a kind in the server order, and answers the total and the next cursor', async () => {
    const asked = nodes({ a: () => response({
      items: [item('t1', { ancestors: [{ id: 'al', kind: 'album', title: 'Album', year: 1999 }], artwork: [{ role: 'cover', id: 'x', mime_type: 'image/jpeg', url: '/art/x' }] })],
      total: 7, offset: 3, root: 'r', next_cursor: 'c1',
    }) });
    const page = await new MachaCatalogueApi('http://a').page({ kind: 'track', sort: '-added', titlePrefix: 'ab', cursor: 'c0', limit: 20 });

    expect(asked[0]!.pathname).toBe('/api/v1/catalogue/items');
    const sent: Record<string, string> = {};
    asked[0]!.searchParams.forEach((value, key) => { sent[key] = value; });
    expect(sent).toEqual({ type: 'track', sort: '-added', title_prefix: 'ab', cursor: 'c0', limit: '20' });
    expect(page).toMatchObject({ total: 7, offset: 3, root: 'r', nextCursor: 'c1' });
    expect(page.items[0]!.ancestors).toEqual([{ id: 'al', kind: 'album', title: 'Album', year: 1999 }]);
    expect(page.items[0]!.artwork[0]!.url).toBe('http://a/art/x');
  });

  it('starts a title-sorted list at a title, and says where in the list that is', async () => {
    const asked = nodes({ a: () => response({ items: [], total: 900, offset: 412, root: 'r', next_cursor: null }) });
    const page = await new MachaCatalogueApi('http://a').page({ kind: 'movie', sort: 'title', titleFrom: 'M', limit: 10 });
    expect(asked[0]!.searchParams.get('title_from')).toBe('M');
    expect(page).toEqual({ items: [], total: 900, offset: 412, root: 'r' });
  });

  it('asks for a window by its position, the first one included', async () => {
    const asked = nodes({ a: () => response({ items: [], total: 0, offset: 0, root: 'r', next_cursor: null }) });
    const api = new MachaCatalogueApi('http://a');
    await api.page({ kind: 'movie', sort: 'title', offset: 40_000, limit: 100 });
    await api.page({ kind: 'movie', sort: 'title', offset: 0, limit: 100 });
    expect(asked.map((url) => url.searchParams.get('offset'))).toEqual(['40000', '0']);
    expect(asked[0]!.searchParams.has('cursor')).toBe(false);
  });

  it.each([
    ['a root', { offset: 5 }],
    ['its offset', { root: 'r' }],
  ])('reads an answer without %s as a node too old to page by position', async (_name, body) => {
    nodes({ a: () => response({ items: [item('t1')], total: 9, next_cursor: null, ...body }) });
    await expect(new MachaCatalogueApi('http://a').page({ kind: 'track', sort: 'title', offset: 5, limit: 1 }))
      .rejects.toMatchObject({ code: CATALOGUE_LISTS_UNSUPPORTED_CODE });
  });

  it('asks for the members of a set by their number, or the books of an author or a series', async () => {
    const asked = nodes({ a: () => response({ items: [], total: 0, offset: 0, root: 'r', next_cursor: null }) });
    const api = new MachaCatalogueApi('http://a');
    await api.page({ kind: 'episode', sort: 'number', parent: 's1', limit: 5 });
    await api.page({ kind: 'book', sort: 'year', author: 'au', limit: 5 });
    await api.page({ kind: 'book', sort: 'number', series: 'se', limit: 5 });
    expect(asked.map((url) => Object.fromEntries(url.searchParams))).toEqual([
      { type: 'episode', sort: 'number', parent: 's1', limit: '5' },
      { type: 'book', sort: 'year', author: 'au', limit: '5' },
      { type: 'book', sort: 'number', series: 'se', limit: '5' },
    ]);
  });

  it('never asks for more than the server allows in a page', async () => {
    const asked = nodes({ a: () => response({ items: [], total: 0, offset: 0, root: 'r', next_cursor: null }) });
    await new MachaCatalogueApi('http://a').page({ kind: 'movie', sort: 'title', limit: 5_000 });
    expect(asked[0]!.searchParams.get('limit')).toBe('1000');
  });

  it('reads an answer without a total as a node too old to sort', async () => {
    nodes({ a: () => response({ items: [item('t1')], next_cursor: null }) });
    await expect(new MachaCatalogueApi('http://a').page({ kind: 'track', sort: 'title', limit: 1 }))
      .rejects.toMatchObject({ code: CATALOGUE_LISTS_UNSUPPORTED_CODE });
  });

  it('reads items by id, a bounded number to a request, and asks nothing for none', async () => {
    const ids = Array.from({ length: MAX_CATALOGUE_IDS + 1 }, (_, index) => `t${index}`);
    const asked = nodes({ a: (url) => response({ items: url.searchParams.getAll('ids').map((id) => item(id)) }) });
    const api = new MachaCatalogueApi('http://a');
    await expect(api.itemsById([])).resolves.toEqual([]);
    expect(asked).toHaveLength(0);
    expect((await api.itemsById(ids)).map(({ id }) => id)).toEqual(ids);
    expect(asked.map((url) => url.searchParams.getAll('ids').length)).toEqual([MAX_CATALOGUE_IDS, 1]);
    // Bounded, or a node that ignores `ids` answers its whole catalogue. A
    // limit under the number of ids, or any other parameter, is refused.
    expect(asked.map((url) => url.searchParams.get('limit'))).toEqual([String(MAX_CATALOGUE_IDS), '1']);
    expect(asked.map((url) => [...new Set(url.searchParams.keys())])).toEqual([['ids', 'limit'], ['ids', 'limit']]);
  });

  it('reads items it did not ask for as a node that ignored the ids', async () => {
    nodes({ a: () => response({ items: [item('other')], next_cursor: 'other' }) });
    await expect(new MachaCatalogueApi('http://a').itemsById(['t1'])).rejects.toMatchObject({ code: CATALOGUE_LISTS_UNSUPPORTED_CODE });
  });

  it('reads the shard list with the articles, and a shard', async () => {
    const asked = nodes({ a: (url) => (url.pathname.endsWith('/shards')
      ? response({ root: 'r', shards: SHARDS, articles: ['the', 'le'] })
      : response({ items: [item('t1', { added_ns: 5 })] })) });
    const api = new MachaCatalogueApi('http://a');
    await expect(api.shards()).resolves.toEqual({ root: 'r', shards: SHARDS, articles: ['the', 'le'] });
    expect((await api.shard('sha-3'))[0]).toMatchObject({ id: 't1', added_ns: 5 });
    expect(asked[1]!.pathname).toBe('/api/v1/catalogue/shards/sha-3');
  });

  it('takes a shard that holds nothing, which has no id', async () => {
    const shards = [...SHARDS.slice(0, 63), { index: 63, id: null }];
    nodes({ a: () => response({ root: 'r', shards, articles: [] }) });
    await expect(new MachaCatalogueApi('http://a').shards()).resolves.toEqual({ root: 'r', shards, articles: [] });
  });

  it.each([
    ['too few shards', { root: 'r', shards: SHARDS.slice(1), articles: [] }],
    ['a shard listed twice', { root: 'r', shards: [...SHARDS.slice(1), SHARDS[1]], articles: [] }],
    ['one shard too many', { root: 'r', shards: [...SHARDS, SHARDS[0]], articles: [] }],
    ['a shard out of range', { root: 'r', shards: [...SHARDS.slice(1), { index: 64, id: 'x' }], articles: [] }],
    ['a shard without an id', { root: 'r', shards: [...SHARDS.slice(1), { index: 0 }], articles: [] }],
    ['no articles', { root: 'r', shards: SHARDS }],
  ])('refuses a shard list with %s', async (_name, body) => {
    nodes({ a: () => response(body) });
    await expect(new MachaCatalogueApi('http://a').shards()).rejects.toMatchObject({ code: 'invalid_response' });
  });
});

describe('sorted catalogue lists, the cluster', () => {
  const query = { kind: 'movie', sort: 'title', limit: 5 } as const;
  const good = () => response({ items: [item('m1')], total: 1, offset: 0, root: 'r', next_cursor: null });

  it.each([
    ['too old to sort', () => response({ items: [item('m1')], next_cursor: null })],
    ['refusing the cursor of another ICU version', () => refusal(400, 'stale_cursor')],
    ['too old to read the cursor', () => refusal(400, 'bad_cursor')],
    ['refusing the cursor, the code not in an object', () => flatRefusal(400, 'stale_cursor')],
    ['too old to read the cursor, the code not in an object', () => flatRefusal(400, 'bad_cursor')],
  ])('passes over a node %s, uncharged', async (_name, first) => {
    const asked = nodes({ a: first, b: good });
    const { api, failures } = cluster('a', 'b');
    await expect(api.page({ ...query, cursor: 'c' })).resolves.toMatchObject({ total: 1 });
    expect(asked.map((url) => url.hostname)).toEqual(['a', 'b']);
    expect(failures).not.toHaveBeenCalled();
  });

  it('answers a stale cursor over a node too old, since that one can be restarted', async () => {
    nodes({ a: () => refusal(400, 'stale_cursor'), b: () => response({ items: [], next_cursor: null }) });
    await expect(cluster('a', 'b').api.page({ ...query, cursor: 'c' })).rejects.toMatchObject({ status: 400, code: 'stale_cursor' });
  });

  it('says so when no node can sort', async () => {
    nodes({ a: () => response({ items: [], next_cursor: null }) });
    await expect(cluster('a').api.page(query)).rejects.toMatchObject({ code: CATALOGUE_LISTS_UNSUPPORTED_CODE });
  });

  it('ends at any other refusal', async () => {
    const asked = nodes({ a: () => refusal(400, 'bad_query'), b: good });
    await expect(cluster('a', 'b').api.page(query)).rejects.toMatchObject({ code: 'bad_query' });
    expect(asked).toHaveLength(1);
  });

  it('passes over a node without the shard route or the shard, and answers the stale shard', async () => {
    const { api, failures } = cluster('a', 'b');
    nodes({ a: () => refusal(404, 'not_found'), b: () => response({ root: 'r', shards: SHARDS, articles: [] }) });
    await expect(api.shards()).resolves.toMatchObject({ root: 'r' });

    nodes({ a: () => refusal(404, 'not_found'), b: () => flatRefusal(404, 'stale_shard') });
    await expect(api.shard('old')).rejects.toMatchObject({ status: 404, code: 'stale_shard' });
    expect(failures).not.toHaveBeenCalled();
  });

  it('finds items by id on a node that knows how', async () => {
    nodes({ a: () => response({ items: [item('other')] }), b: () => response({ items: [item('m1')] }) });
    expect((await cluster('a', 'b').api.itemsById(['m1'])).map(({ id }) => id)).toEqual(['m1']);
  });

  it('says a cluster is too old the same way for every call, and only then', async () => {
    const refused = (work: Promise<unknown>) => work.then(() => undefined, (error: unknown) => error);
    nodes({ a: (url) => (url.pathname.includes('/shards') ? refusal(404, 'not_found') : response({ items: [item('x')], next_cursor: null })) });
    const { api } = cluster('a');
    for (const work of [api.page(query), api.itemsById(['m1']), api.shards(), api.shard('s')]) {
      expect(isCatalogueListsUnsupported(await refused(work))).toBe(true);
    }
    nodes({ a: () => refusal(404, 'stale_shard') });
    expect(isCatalogueListsUnsupported(await refused(api.shard('s')))).toBe(false);
    nodes({ a: () => refusal(403, 'forbidden') });
    expect(isCatalogueListsUnsupported(await refused(api.shards()))).toBe(false);
    expect(isCatalogueListsUnsupported(new TypeError('offline'))).toBe(false);
  });
});
