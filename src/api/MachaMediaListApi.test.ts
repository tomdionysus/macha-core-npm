import { describe, expect, it, vi } from 'vitest';
import type { CatalogueItem, CatalogueKind } from './CatalogueApi.js';
import type { CatalogueListApi, CataloguePageQuery } from './CatalogueListApi.js';
import { MachaMediaListApi } from './MachaMediaListApi.js';

function item(id: string, kind: CatalogueKind, partial: Partial<CatalogueItem> = {}): CatalogueItem {
  return {
    id, kind, title: id, sort_title: id, synopsis: '', parent_id: null, year: null, season_number: null,
    episode_number: null, disc_number: null, track_number: null, aliases: [], external_ids: {}, media_ids: [],
    artwork: [], revision: 1, updated_ns: 0, ...partial,
  };
}

const cover = (id: string) => [{ role: 'cover', id, mime_type: 'image/jpeg' }];
const ALBUM = { id: 'al', kind: 'album', title: 'Album', year: 1999 } as const;
const ARTIST = { id: 'ar', kind: 'artist', title: 'Artist' } as const;

function catalogue(answer: (query: CataloguePageQuery) => CatalogueItem[]) {
  const page = vi.fn(async (query: CataloguePageQuery) => ({ items: answer(query), total: 40, offset: 8, root: 'r', nextCursor: 'n' }));
  const itemsById = vi.fn(async (ids: readonly string[]) => ids.map((id) => item(id, 'movie')));
  const unused = async (): Promise<never> => { throw new Error('not expected'); };
  const lists: CatalogueListApi = { page, itemsById, shards: unused, shard: unused };
  return { page, api: new MachaMediaListApi(lists) };
}

const first = async (entry: CatalogueItem) => (
  (await catalogue(() => [entry]).api.page({ kind: entry.kind, sort: 'title', limit: 1 })).items[0]!
);

describe('MachaMediaListApi', () => {
  it('names a track\'s album and artist from its ancestors, in one request', async () => {
    const { page, api } = catalogue(() => [item('t', 'track', { parent_id: 'al', effective_artwork: cover('c'), ancestors: [ALBUM, ARTIST] })]);
    const query = { kind: 'track', sort: 'title', limit: 20 } as const;
    const answer = await api.page(query);
    expect(page).toHaveBeenCalledTimes(1);
    expect(page.mock.calls[0]![0]).toEqual(query);
    expect(answer).toMatchObject({ total: 40, offset: 8, root: 'r', nextCursor: 'n' });
    expect(answer.items[0]!.musicContext).toEqual({
      album: { id: 'al', title: 'Album', year: 1999 }, artist: { id: 'ar', title: 'Artist' },
      artwork: { id: 'c', mimeType: 'image/jpeg', url: undefined },
    });
  });

  it("does not pass a track's own artwork off as its album's", async () => {
    const track = await first(item('t', 'track', { artwork: cover('own'), effective_artwork: cover('own'), ancestors: [ALBUM] }));
    expect(track.artwork?.poster?.id).toBe('own');
    expect(track.musicContext?.artwork).toBeUndefined();
    expect(track.musicContext?.artist).toBeUndefined();
  });

  it("names an album's artist, with the album as itself", async () => {
    const album = await first(item('al', 'album', { title: 'Album', year: 1999, artwork: cover('c'), ancestors: [ARTIST] }));
    expect(album.musicContext).toMatchObject({ album: { id: 'al', title: 'Album', year: 1999 }, artist: { id: 'ar' }, artwork: { id: 'c' } });
  });

  it("names an episode's season and series", async () => {
    const episode = await first(item('e', 'episode', {
      season_number: 2, episode_number: 5,
      ancestors: [{ id: 's2', kind: 'season', title: 'Season 2' }, { id: 'sh', kind: 'show', title: 'Show' }],
    }));
    expect(episode).toMatchObject({
      seasonNumber: 2, episodeNumber: 5,
      playbackContext: { series: { id: 'sh', title: 'Show' }, season: { id: 's2', title: 'Season 2', seasonNumber: 2 } },
    });
  });

  it("names a season's series", async () => {
    const season = await first(item('s2', 'season', { title: 'Season 2', season_number: 2, ancestors: [{ id: 'sh', kind: 'show', title: 'Show' }] }));
    expect(season).toMatchObject({
      showId: 'sh', seasonNumber: 2,
      playbackContext: { series: { id: 'sh', title: 'Show' }, season: { id: 's2', title: 'Season 2', seasonNumber: 2 } },
    });
  });

  it("names a book's authors and series from its references", async () => {
    const book = await first(item('b', 'book', {
      author_ids: ['au', 'gone'], series: [{ series_id: 'se', index: 2 }],
      references: [{ id: 'au', kind: 'author', title: 'Author' }, { id: 'se', kind: 'series', title: 'Series' }],
    }));
    expect(book.bookContext).toMatchObject({
      authors: [{ id: 'au', title: 'Author' }, { id: 'gone' }], series: [{ id: 'se', title: 'Series', index: 2 }],
    });
  });

  it('reads an item without ancestors as itself', async () => {
    expect((await first(item('t', 'track'))).musicContext).toBeUndefined();
  });

  it('fills the home rails with the newest of each kind, one bounded page each', async () => {
    const { page, api } = catalogue(({ kind }) => [item(`${kind}-1`, kind)]);
    const home = await api.newest(12);
    expect(page.mock.calls.map(([query]) => query)).toEqual(
      ['movie', 'show', 'album'].map((kind) => ({ kind, sort: '-added', limit: 12 })),
    );
    expect([home.movies[0]!.id, home.shows[0]!.id, home.albums[0]!.id]).toEqual(['movie-1', 'show-1', 'album-1']);
  });

  it('reads items by id', async () => {
    expect((await catalogue(() => []).api.byId(['m2', 'm1'])).map(({ id }) => id)).toEqual(['m2', 'm1']);
  });
});
