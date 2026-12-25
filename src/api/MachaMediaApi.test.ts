import { describe, expect, it } from 'vitest';
import type { CatalogueApi, CatalogueArtwork, CatalogueItem, CatalogueKind, CatalogueSearchFilter, CatalogueStatus } from './CatalogueApi.js';
import { MachaMediaApi } from './MachaMediaApi.js';
import { ArtworkHostPreference } from '../state/artworkHost.js';
import { mapArtwork } from './mediaMapping.js';
import { TimeSlices } from '../runtime/TimeSlices.js';
import type { ArtworkRef, AuthorDetails, BookSeriesDetails } from '../types.js';

/** Never due: these tests are about what is answered, not when. */
const AT_ONCE = new TimeSlices(() => 0, async () => undefined);

function catalogueItem(id: string, kind: CatalogueKind, partial: Partial<CatalogueItem> = {}): CatalogueItem {
  return {
    id,
    kind,
    title: id,
    // The server files an item under its title until someone edits it.
    sort_title: partial.title ?? id,
    synopsis: '',
    parent_id: null,
    year: null,
    season_number: null,
    episode_number: null,
    disc_number: null,
    track_number: null,
    aliases: [],
    external_ids: {},
    media_ids: [],
    artwork: [],
    revision: 1,
    updated_ns: 0,
    ...partial,
  };
}

const EPISODE_1 = catalogueItem('episode-1', 'episode', {
  parent_id: 'season-1',
  season_number: 1,
  episode_number: 2,
  title: 'Episode',
  media_ids: ['file:abc'],
  artwork: [{ role: 'still', id: 'art123', mime_type: 'image/jpeg' }],
});

class FakeCatalogue implements CatalogueApi {
  artworkUrls(id: string) {
    return [{ url: `http://node/artwork/${id}`, requiresAuthorization: true }];
  }

  mediaProfile(): Promise<undefined> { return Promise.resolve(undefined); }
  keyframes(): Promise<undefined> { return Promise.resolve(undefined); }
  content(): Promise<never> { return Promise.reject(new Error('not used')); }
  contentUrls(): [] { return []; }
  convert(): Promise<never> { return Promise.reject(new Error('not used')); }
  conversion(): Promise<never> { return Promise.reject(new Error('not used')); }
  conversionContent(): Promise<never> { return Promise.reject(new Error('not used')); }
  conversionContentUrls(): [] { return []; }
  dropConversion(): Promise<never> { return Promise.reject(new Error('not used')); }
  patch(): Promise<never> { return Promise.reject(new Error('not used')); }
  status(): Promise<CatalogueStatus> { throw new Error('not used'); }
  update(item: CatalogueItem): Promise<CatalogueItem> { return Promise.resolve(item); }
  clearMetadata(): Promise<void> { return Promise.resolve(); }
  putArtwork(): Promise<CatalogueArtwork> { return Promise.resolve({ role: 'poster', id: 'artwork', mime_type: 'image/jpeg' }); }
  artwork(id: string, _signal?: AbortSignal): Promise<Blob> { return Promise.resolve(new Blob([id])); }
  search(): Promise<CatalogueItem[]> { return Promise.resolve([]); }
  segments(): Promise<never> { return Promise.reject(new Error('not used')); }
  get(id: string): Promise<CatalogueItem> {
    if (id === 'show') return Promise.resolve(catalogueItem('show', 'show', { title: 'Show' }));
    if (id === 'season-1') return Promise.resolve(catalogueItem('season-1', 'season', {
      parent_id: 'show',
      season_number: 1,
      title: 'Season 1',
      artwork: [{ role: 'poster', id: 'season-art', mime_type: 'image/jpeg' }],
    }));
    if (id === 'episode-1') return Promise.resolve(EPISODE_1);
    if (id === 'artist-1') return Promise.resolve(catalogueItem('artist-1', 'artist', {
      title: 'Artist',
      effective_artwork: [{ role: 'cover', id: 'artist-effective-art', mime_type: 'image/jpeg' }],
    }));
    if (id === 'album-1') return Promise.resolve(catalogueItem('album-1', 'album', { parent_id: 'artist-1', title: 'Album', year: 1999 }));
    if (id === 'movie-with-capability-url') return Promise.resolve(catalogueItem('movie-with-capability-url', 'movie', {
      title: 'Movie',
      artwork: [{ role: 'poster', id: 'signed-poster', mime_type: 'image/jpeg', url: '/api/v1/catalogue/artwork/signed-poster?exp=1&sig=abc' }],
    }));
    throw new Error('not found');
  }
  list(kind?: CatalogueKind, parent?: string): Promise<CatalogueItem[]> {
    if (kind === 'season' && parent === 'show') {
      return Promise.resolve([catalogueItem('season-1', 'season', {
        parent_id: 'show',
        season_number: 1,
        title: 'Season 1',
        artwork: [{ role: 'poster', id: 'season-art', mime_type: 'image/jpeg' }],
      })]);
    }
    if (kind === 'episode' && parent === 'season-1') return Promise.resolve([EPISODE_1]);
    if (kind === 'album' && parent === 'artist-1') {
      return Promise.resolve([catalogueItem('album-1', 'album', { parent_id: 'artist-1', title: 'Album', year: 1999 })]);
    }
    if (kind === 'track' && parent === 'album-1') {
      return Promise.resolve([
        catalogueItem('track-2', 'track', { parent_id: 'album-1', disc_number: 1, track_number: 2, title: 'Second', media_ids: ['file:2'] }),
        catalogueItem('track-1', 'track', {
          parent_id: 'album-1',
          disc_number: 1,
          track_number: 1,
          title: 'First',
          media_ids: ['file:1'],
          effective_artwork: [{ role: 'cover', id: 'album-effective-art', mime_type: 'image/jpeg' }],
        }),
      ]);
    }
    if (kind === 'track' && parent === undefined) {
      return Promise.resolve([
        catalogueItem('track-global', 'track', {
          parent_id: 'album-1',
          track_number: 3,
          title: 'Global Track',
          media_ids: ['file:3'],
          effective_artwork: [{ role: 'cover', id: 'global-effective-art', mime_type: 'image/jpeg' }],
        }),
      ]);
    }
    return Promise.resolve([]);
  }
}

describe('MachaMediaApi', () => {
  it('loads only season summaries for a series detail page', async () => {
    const api = new MachaMediaApi(new FakeCatalogue(), AT_ONCE);
    const details = await api.details('show');
    expect(details.kind).toBe('show');
    if (details.kind !== 'show' || !('seasons' in details)) throw new Error('expected show details');
    expect(details.seasons[0]).toEqual(expect.objectContaining({
      id: 'season-1',
      showId: 'show',
      seasonNumber: 1,
      artwork: { poster: { id: 'season-art', mimeType: 'image/jpeg' } },
    }));
    expect('episodes' in details.seasons[0]).toBe(false);
  });

  it('threads a signed artwork capability URL through to the mapped ArtworkRef', async () => {
    const api = new MachaMediaApi(new FakeCatalogue(), AT_ONCE);
    const details = await api.details('movie-with-capability-url');
    expect(details.artwork).toEqual({
      poster: { id: 'signed-poster', mimeType: 'image/jpeg', url: '/api/v1/catalogue/artwork/signed-poster?exp=1&sig=abc' },
    });
  });

  it('loads episode details only when the season page is opened', async () => {
    const api = new MachaMediaApi(new FakeCatalogue(), AT_ONCE);
    const details = await api.details('season-1');
    expect(details.kind).toBe('season');
    if (details.kind !== 'season' || !('episodes' in details)) throw new Error('expected season details');
    expect(details.episodes[0]).toEqual(expect.objectContaining({
      id: 'episode-1',
      seasonNumber: 1,
      episodeNumber: 2,
      mediaIds: ['file:abc'],
      artwork: { thumbnail: { id: 'art123', mimeType: 'image/jpeg' } },
      releaseDate: undefined,
      playbackContext: {
        series: { id: 'show', title: 'Show' },
        season: { id: 'season-1', title: 'Season 1', seasonNumber: 1 },
      },
    }));
  });

  it('resolves series and season ancestry for an episode loaded directly, as a deep link does', async () => {
    const api = new MachaMediaApi(new FakeCatalogue(), AT_ONCE);
    const details = await api.details('episode-1');
    expect(details.kind).toBe('episode');
    expect(details).toEqual(expect.objectContaining({
      id: 'episode-1',
      seasonNumber: 1,
      episodeNumber: 2,
      playbackContext: {
        series: { id: 'show', title: 'Show' },
        season: { id: 'season-1', title: 'Season 1', seasonNumber: 1 },
      },
    }));
  });

  it('maps artist, album and track hierarchy for the Music client', async () => {
    const api = new MachaMediaApi(new FakeCatalogue(), AT_ONCE);
    const artist = await api.details('artist-1');
    expect(artist.kind).toBe('artist');
    if (artist.kind !== 'artist' || !('albums' in artist)) throw new Error('expected artist details');
    expect(artist.albums.map((item) => item.id)).toEqual(['album-1']);
    expect(artist.artwork).toEqual({ poster: { id: 'artist-effective-art', mimeType: 'image/jpeg' } });

    const album = await api.details('album-1');
    expect(album.kind).toBe('album');
    if (album.kind !== 'album' || !('tracks' in album)) throw new Error('expected album details');
    expect(album.tracks.map((item) => item.id)).toEqual(['track-1', 'track-2']);
    expect(album.tracks[0].trackNumber).toBe(1);
    expect(album.tracks[0].artwork).toEqual({ poster: { id: 'album-effective-art', mimeType: 'image/jpeg' } });
  });

  it('puts a season, an episode or a track without a number last, and specials first', async () => {
    const members: Partial<Record<CatalogueKind, CatalogueItem[]>> = {
      season: [catalogueItem('unnumbered', 'season'), catalogueItem('one', 'season', { season_number: 1 }), catalogueItem('specials', 'season', { season_number: 0 })],
      episode: [catalogueItem('unnumbered', 'episode'), catalogueItem('two', 'episode', { episode_number: 2 }), catalogueItem('one', 'episode', { episode_number: 1 })],
      track: [
        catalogueItem('second-disc', 'track', { disc_number: 2, track_number: 1 }), catalogueItem('unnumbered', 'track'),
        catalogueItem('one', 'track', { track_number: 1 }),
      ],
    };
    const catalogue = new FakeCatalogue();
    catalogue.list = async (kind) => members[kind!] ?? [];
    const api = new MachaMediaApi(catalogue, AT_ONCE);
    const ids = (items: readonly { id: string }[]) => items.map(({ id }) => id);

    const show = await api.details('show');
    const season = await api.details('season-1');
    const album = await api.details('album-1');

    expect('seasons' in show && ids(show.seasons)).toEqual(['specials', 'one', 'unnumbered']);
    expect('episodes' in season && ids(season.episodes)).toEqual(['one', 'two', 'unnumbered']);
    expect('tracks' in album && ids(album.tracks)).toEqual(['one', 'unnumbered', 'second-disc']);
  });

  it('lists tracks directly for the top-level Music tracks grid', async () => {
    const api = new MachaMediaApi(new FakeCatalogue(), AT_ONCE);
    const tracks = await api.tracks();
    expect(tracks).toEqual([expect.objectContaining({
      id: 'track-global',
      kind: 'track',
      parentId: 'album-1',
      trackNumber: 3,
      artwork: { poster: { id: 'global-effective-art', mimeType: 'image/jpeg' } },
    })]);
  });

  it('keeps when a title was added and last changed, for Home recency ordering', async () => {
    const catalogue = new FakeCatalogue();
    catalogue.list = (kind?: CatalogueKind) => kind === 'movie'
      ? Promise.resolve([catalogueItem('recent', 'movie', { updated_ns: 123456789, added_ns: 1234 })])
      : Promise.resolve([]);
    const api = new MachaMediaApi(catalogue, AT_ONCE);
    const movies = await api.movies();
    expect(movies[0]).toMatchObject({ catalogueUpdatedNs: 123456789, catalogueAddedNs: 1234 });
  });

  it('keeps the title an item is filed under only where it is not the title shown', async () => {
    const catalogue = new FakeCatalogue();
    catalogue.list = (kind?: CatalogueKind) => Promise.resolve(kind === 'movie' ? [
      catalogueItem('seven', 'movie', { title: 'Se7en', sort_title: 'Seven' }),
      catalogueItem('same', 'movie', { title: 'Alien', sort_title: 'Alien' }),
      catalogueItem('none', 'movie', { title: 'Zodiac', sort_title: '' }),
    ] : []);
    const movies = await new MachaMediaApi(catalogue, AT_ONCE).movies();
    expect(Object.fromEntries(movies.map((movie) => [movie.id, movie.sortTitle]))).toEqual({ seven: 'Seven', same: undefined, none: undefined });
    expect(movies.filter((movie) => 'sortTitle' in movie)).toHaveLength(1);
  });

  it('coalesces non-cancellable artwork demand and caches the completed blob', async () => {
    const catalogue = new FakeCatalogue();
    let resolveArtwork!: (blob: Blob) => void;
    let requests = 0;
    catalogue.artwork = () => {
      requests += 1;
      return new Promise<Blob>((resolve) => { resolveArtwork = resolve; });
    };
    const api = new MachaMediaApi(catalogue, AT_ONCE);
    const ref = { id: 'poster-1', mimeType: 'image/jpeg' };

    const first = api.artwork(ref);
    const second = api.artwork(ref);
    expect(requests).toBe(1);

    const blob = new Blob(['poster']);
    resolveArtwork(blob);
    await expect(first).resolves.toBe(blob);
    await expect(second).resolves.toBe(blob);

    await expect(api.artwork(ref)).resolves.toBe(blob);
    expect(requests).toBe(1);
  });

  it('coalesces cancellable and grid consumers while allowing the abandoned request to fill the cache', async () => {
    const catalogue = new FakeCatalogue();
    let resolveArtwork!: (blob: Blob) => void;
    let requests = 0;
    catalogue.artwork = () => {
      requests += 1;
      return new Promise<Blob>((resolve) => { resolveArtwork = resolve; });
    };
    const api = new MachaMediaApi(catalogue, AT_ONCE);
    const ref = { id: 'poster-priority', mimeType: 'image/jpeg' };
    const consumer = new AbortController();

    const foreground = api.artwork(ref, consumer.signal);
    const grid = api.artwork(ref);
    consumer.abort(new DOMException('left detail', 'AbortError'));
    await expect(foreground).rejects.toMatchObject({ name: 'AbortError' });

    const blob = new Blob(['poster']);
    resolveArtwork(blob);
    await expect(grid).resolves.toBe(blob);
    await expect(api.artwork(ref)).resolves.toBe(blob);
    expect(requests).toBe(1);
  });

  it('evicts cached artwork rejected by the browser so it can be fetched again', async () => {
    const catalogue = new FakeCatalogue();
    let requests = 0;
    catalogue.artwork = () => Promise.resolve(new Blob([`poster-${++requests}`]));
    const api = new MachaMediaApi(catalogue, AT_ONCE);
    const ref = { id: 'poster-1', mimeType: 'image/jpeg' };

    const first = await api.artwork(ref);
    expect(await api.artwork(ref)).toBe(first);
    api.invalidateArtwork(ref);
    expect(await api.artwork(ref)).not.toBe(first);
    expect(requests).toBe(2);
  });

  describe('holds only so much artwork', () => {
    /** Each image is ten bytes, and the cache holds `limit`. */
    function holding(limit: number) {
      const catalogue = new FakeCatalogue();
      const asked: string[] = [];
      catalogue.artwork = (id) => {
        asked.push(id);
        return Promise.resolve(new Blob(['x'.repeat(10)]));
      };
      const api = new MachaMediaApi(catalogue, AT_ONCE, undefined, undefined, limit);
      const view = (id: string) => api.artwork({ id, mimeType: 'image/jpeg' });
      return { api, asked, view };
    }

    it('and lets the image not seen for longest go first', async () => {
      const { asked, view } = holding(25);
      await view('a');
      await view('b');
      await view('a');
      await view('c');
      asked.length = 0;
      await view('a');
      await view('c');
      expect(asked).toEqual([]);
      await view('b');
      expect(asked).toEqual(['b']);
    });

    it('and keeps the newest though it is over the limit alone', async () => {
      const { asked, view } = holding(5);
      await view('a');
      await view('a');
      expect(asked).toEqual(['a']);
      await view('b');
      await view('a');
      expect(asked).toEqual(['a', 'b', 'a']);
    });

    it('and counts an invalidated image no longer', async () => {
      const { api, asked, view } = holding(20);
      await view('a');
      await view('b');
      api.invalidateArtwork({ id: 'b', mimeType: 'image/jpeg' });
      await view('c');
      asked.length = 0;
      await view('a');
      await view('c');
      expect(asked).toEqual([]);
    });
  });
});

describe('where artwork can be fetched from', () => {
  it('leads with the signed URL and marks it as needing no header', () => {
    // It is the only entry an image loader that cannot set headers can use,
    // and the server owns fetching, decode and caching for it.
    const api = new MachaMediaApi(new FakeCatalogue() as unknown as CatalogueApi, AT_ONCE);

    expect(api.artworkUrls({ id: 'art-1', mimeType: 'image/jpeg', url: 'https://signed/art-1' })).toEqual([
      { url: 'https://signed/art-1', requiresAuthorization: false },
      { url: 'http://node/artwork/art-1', requiresAuthorization: true },
    ]);
  });

  it('re-hosts a signed capability on every node, because its signature is a cluster credential', () => {
    // The HMAC covers the artwork id and expiry, not the host, and any node
    // reads content-addressed artwork from its DHT owner: one capability is
    // good everywhere, which is what an <img> needs in order to fail over.
    // The node that signed it is listed once, not twice.
    const catalogue = new FakeCatalogue();
    catalogue.artworkUrls = (id: string) => [
      { url: `http://a/api/v1/catalogue/artwork/${id}`, requiresAuthorization: true },
      { url: `http://b/api/v1/catalogue/artwork/${id}`, requiresAuthorization: true },
    ];
    const api = new MachaMediaApi(catalogue, AT_ONCE);
    const live = `?exp=${Date.now() + 60_000}&sig=abc`;

    expect(api.artworkUrls({ id: 'art-1', mimeType: 'image/jpeg', url: `http://a/api/v1/catalogue/artwork/art-1${live}` })).toEqual([
      { url: `http://a/api/v1/catalogue/artwork/art-1${live}`, requiresAuthorization: false },
      { url: `http://b/api/v1/catalogue/artwork/art-1${live}`, requiresAuthorization: false },
      { url: 'http://a/api/v1/catalogue/artwork/art-1', requiresAuthorization: true },
      { url: 'http://b/api/v1/catalogue/artwork/art-1', requiresAuthorization: true },
    ]);
  });

  it('reads exp as unix milliseconds, which is what the server signs', () => {
    // Pins the unit, because getting it wrong fails silently and in the
    // direction that looks fine: seconds against Date.now() make every live
    // capability read as long expired, so no alternate is ever offered and
    // the failover quietly stops existing. The server signs
    // `unix_ms() + ttl` and checks `unix_ms() >= expires` (src/types.cpp),
    // and a real capability off the wire carries thirteen digits.
    const catalogue = new FakeCatalogue();
    catalogue.artworkUrls = (id: string) => [{ url: `http://b/api/v1/catalogue/artwork/${id}`, requiresAuthorization: true }];
    const api = new MachaMediaApi(catalogue, AT_ONCE);
    const reHosted = (exp: number) => api
      .artworkUrls({ id: 'art-1', mimeType: 'image/jpeg', url: `http://a/api/v1/catalogue/artwork/art-1?exp=${exp}&sig=abc` })
      .some((source) => source.url.startsWith('http://b') && !source.requiresAuthorization);

    const anHourAway = Date.now() + 3_600_000;
    expect(reHosted(anHourAway)).toBe(true);
    // The same instant in seconds. Read as milliseconds it is 1970, so it
    // must be treated as expired rather than quietly normalised; a format
    // that ever does change units should break loudly here.
    expect(reHosted(Math.floor(anHourAway / 1000))).toBe(false);
  });

  it('re-hosts an expired capability nowhere, because every node would refuse it', () => {
    // It still leads: the caller's own cache may hold the image under it.
    // What follows is the authenticated URLs, which are the real recovery.
    const catalogue = new FakeCatalogue();
    catalogue.artworkUrls = (id: string) => [
      { url: `http://a/api/v1/catalogue/artwork/${id}`, requiresAuthorization: true },
      { url: `http://b/api/v1/catalogue/artwork/${id}`, requiresAuthorization: true },
    ];
    const api = new MachaMediaApi(catalogue, AT_ONCE);

    expect(api.artworkUrls({ id: 'art-1', mimeType: 'image/jpeg', url: 'http://a/api/v1/catalogue/artwork/art-1?exp=1&sig=abc' })).toEqual([
      { url: 'http://a/api/v1/catalogue/artwork/art-1?exp=1&sig=abc', requiresAuthorization: false },
      { url: 'http://a/api/v1/catalogue/artwork/art-1', requiresAuthorization: true },
      { url: 'http://b/api/v1/catalogue/artwork/art-1', requiresAuthorization: true },
    ]);
  });

  it('falls back to node URLs, and says they need the caller\'s header', () => {
    // A flat list of strings would silently 401 here. A caller that cannot
    // send a header has to be able to tell, rather than hope.
    const api = new MachaMediaApi(new FakeCatalogue() as unknown as CatalogueApi, AT_ONCE);

    expect(api.artworkUrls({ id: 'art-1', mimeType: 'image/jpeg' })).toEqual([
      { url: 'http://node/artwork/art-1', requiresAuthorization: true },
    ]);
  });
});

describe('artwork by the width it is drawn at', () => {
  const BASE = 'http://a/api/v1/catalogue/artwork/art-1';
  const SIGNED = `${BASE}?exp=${Date.now() + 3_600_000}&sig=abc`;
  const ref = {
    id: 'art-1', mimeType: 'image/jpeg', url: SIGNED, width: 2000, height: 3000,
    // In no order: nothing says the server sorts them.
    sizes: [{ width: 720, height: 1080 }, { width: 160, height: 240 }, { width: 320, height: 480 }],
  };
  const lead = (width?: number, of: ArtworkRef = ref) => new MachaMediaApi(new FakeCatalogue(), AT_ONCE).artworkUrls(of, width)[0].url;

  it('asks for the smallest size that covers the width', () => {
    expect(lead(100)).toBe(`${SIGNED}&w=160`);
    expect(lead(160)).toBe(`${SIGNED}&w=160`);
    expect(lead(160.5)).toBe(`${SIGNED}&w=320`);
    expect(lead(400)).toBe(`${SIGNED}&w=720`);
  });

  it('asks for the original with no width, when no size covers it, and from a node that lists none', () => {
    expect(lead()).toBe(SIGNED);
    expect(lead(721)).toBe(SIGNED);
    expect(lead(Number.NaN)).toBe(SIGNED);
    expect(lead(100, { id: 'art-1', mimeType: 'image/jpeg', url: SIGNED })).toBe(SIGNED);
  });

  it('asks every node for the same size, signed or not', () => {
    const catalogue = new FakeCatalogue();
    catalogue.artworkUrls = (id: string) => ['a', 'b'].map((node) => ({ url: `http://${node}/api/v1/catalogue/artwork/${id}`, requiresAuthorization: true }));
    const api = new MachaMediaApi(catalogue, AT_ONCE);
    const query = SIGNED.slice(BASE.length);
    const other = BASE.replace('//a', '//b');
    expect(api.artworkUrls(ref, 300)).toEqual([
      { url: `${BASE}${query}&w=320`, requiresAuthorization: false },
      { url: `${other}${query}&w=320`, requiresAuthorization: false },
      { url: `${BASE}?w=320`, requiresAuthorization: true },
      { url: `${other}?w=320`, requiresAuthorization: true },
    ]);
    expect(api.artworkUrls({ ...ref, url: undefined }, 300).map(({ url }) => url)).toEqual([`${BASE}?w=320`, `${other}?w=320`]);
  });
});

describe('the sizes an artwork entry lists', () => {
  const poster = (extra: object) => mapArtwork([{ role: 'poster', id: 'art-1', mime_type: 'image/jpeg', ...extra }])?.poster;

  it('are carried, with the original\'s own size', () => {
    const sizes = [{ width: 160, height: 240 }];
    expect(poster({ width: 2000, height: 3000, sizes })).toEqual({ id: 'art-1', mimeType: 'image/jpeg', url: undefined, width: 2000, height: 3000, sizes });
  });

  it('are absent from an older node, and a damaged one is left out', () => {
    expect(Object.keys(poster({}) ?? {})).toEqual(['id', 'mimeType', 'url']);
    expect(poster({ width: '9', height: null, sizes: [null, { width: 0, height: 5 }, { width: 160 }, { width: 320, height: 480 }] }))
      .toEqual({ id: 'art-1', mimeType: 'image/jpeg', url: undefined, sizes: [{ width: 320, height: 480 }] });
    expect(poster({ sizes: 'x' })).not.toHaveProperty('sizes');
  });
});

describe('keeping an artwork URL byte-identical across an endpoint swap', () => {
  // The URL is already a content address: the path is the SHA-256 of the bytes
  // and the signature covers the id and expiry and never the host. Every
  // component is stable except the host, and the host was varying by accident:
  // candidates are ordered by the *streaming* preferred endpoint, and the
  // capability in a catalogue payload is absolutised against whichever node
  // answered that read. So a swap renamed every poster and the platform HTTP
  // cache, which keys on the whole URL and which core neither owns nor can
  // re-key, re-downloaded bytes it already held.
  // A live capability. An expired one is deliberately not re-hosted onto other
  // nodes (every node would refuse it), so a past expiry would test the
  // fallback rather than the ordering.
  const SIGNED_QUERY = `?exp=${Date.now() + 86_400_000}&sig=abc`;
  const artworkPath = (host: string) => `${host}/api/v1/catalogue/artwork/sha-1${SIGNED_QUERY}`;

  const catalogueWithNodes = (nodes: readonly string[]): CatalogueApi => ({
    status: async () => ({ ready: true } as CatalogueStatus),
    list: async () => [],
    get: async () => catalogueItem('x', 'movie'),
    update: async (item) => item,
    clearMetadata: async () => undefined,
    search: async () => [],
    segments: async () => { throw new Error('not used'); },
    putArtwork: async () => ({} as CatalogueArtwork),
    artwork: async () => ({ size: 1, type: 'image/jpeg' } as Blob),
    artworkUrls: (id) => nodes.map((node) => ({
      url: `${node}/api/v1/catalogue/artwork/${id}`,
      requiresAuthorization: true,
    })),
    mediaProfile: async () => undefined,
    keyframes: async () => undefined,
    content: async () => { throw new Error('not used'); },
    contentUrls: () => [],
    convert: async () => { throw new Error('not used'); },
    conversion: async () => { throw new Error('not used'); },
    conversionContent: async () => { throw new Error('not used'); },
    conversionContentUrls: () => [],
    dropConversion: async () => { throw new Error('not used'); },
    patch: async () => { throw new Error('not used'); },
  });

  const ref = (signingHost: string) => ({
    id: 'sha-1',
    mimeType: 'image/jpeg',
    url: artworkPath(signingHost),
  });

  const storage = () => {
    const values = new Map<string, string>();
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    };
  };

  it('leads with the node that last served artwork, beating the one that signed the URL', () => {
    // The property that survives a swap: the catalogue is served by one node
    // and signs the capability with its own host, but the preference wins.
    const api = new MachaMediaApi(
      catalogueWithNodes(['http://a', 'http://b']), AT_ONCE,
      new ArtworkHostPreference(storage()),
    );
    api.noteArtworkLoaded(artworkPath('http://b'));

    expect(api.artworkUrls(ref('http://a'))[0].url).toBe(artworkPath('http://b'));
  });

  it('hands back the same URL before and after the preferred endpoint moves', () => {
    // The regression itself. Node ordering is the cluster's streaming
    // preference, and it reverses on a swap; the artwork URL must not.
    const preference = new ArtworkHostPreference(storage());
    const before = new MachaMediaApi(catalogueWithNodes(['http://a', 'http://b']), AT_ONCE, preference);
    const first = before.artworkUrls(ref('http://a'))[0].url;
    before.noteArtworkLoaded(first);

    const after = new MachaMediaApi(catalogueWithNodes(['http://b', 'http://a']), AT_ONCE, preference);
    expect(after.artworkUrls(ref('http://b'))[0].url).toBe(first);
  });

  it('survives a restart, because the preference is persisted', () => {
    const shared = storage();
    const first = new MachaMediaApi(catalogueWithNodes(['http://a', 'http://b']), AT_ONCE, new ArtworkHostPreference(shared));
    first.noteArtworkLoaded(artworkPath('http://b'));

    const restarted = new MachaMediaApi(catalogueWithNodes(['http://a', 'http://b']), AT_ONCE, new ArtworkHostPreference(shared));
    expect(restarted.artworkUrls(ref('http://a'))[0].url).toBe(artworkPath('http://b'));
  });

  it('offers every candidate it offered before, only reordered', () => {
    // It orders URLs the cluster already gave, rather than choosing a node.
    // That is what makes it safe without any failure handling: nothing is
    // added, nothing removed, so failover is untouched.
    const api = new MachaMediaApi(catalogueWithNodes(['http://a', 'http://b']), AT_ONCE, new ArtworkHostPreference(storage()));
    const unordered = new MachaMediaApi(catalogueWithNodes(['http://a', 'http://b']), AT_ONCE, new ArtworkHostPreference(undefined));
    api.noteArtworkLoaded(artworkPath('http://b'));

    const ordered = api.artworkUrls(ref('http://a')).map((source) => source.url);
    const original = unordered.artworkUrls(ref('http://a')).map((source) => source.url);
    expect([...ordered].sort()).toEqual([...original].sort());
    expect(ordered).not.toEqual(original);
  });

  it('falls back to the cluster order when nothing has succeeded yet', () => {
    const api = new MachaMediaApi(catalogueWithNodes(['http://a', 'http://b']), AT_ONCE, new ArtworkHostPreference(storage()));
    expect(api.artworkUrls(ref('http://a'))[0].url).toBe(artworkPath('http://a'));
  });

  it('ignores a URL that is not an artwork URL', () => {
    const api = new MachaMediaApi(catalogueWithNodes(['http://a', 'http://b']), AT_ONCE, new ArtworkHostPreference(storage()));
    api.noteArtworkLoaded('http://b/api/v1/catalogue/items/x');

    expect(api.artworkUrls(ref('http://a'))[0].url).toBe(artworkPath('http://a'));
  });

  it('keeps a node base that carries a path prefix intact', () => {
    // A reverse proxy may mount a node under a path. Splitting on the artwork
    // route recovers the whole base rather than just the origin.
    const api = new MachaMediaApi(
      catalogueWithNodes(['http://proxy/node-a', 'http://proxy/node-b']), AT_ONCE,
      new ArtworkHostPreference(storage()),
    );
    api.noteArtworkLoaded(artworkPath('http://proxy/node-b'));

    expect(api.artworkUrls(ref('http://proxy/node-a'))[0].url).toBe(artworkPath('http://proxy/node-b'));
  });
});

/**
 * Search hits carry the ancestry a detail page would give them. Asked for by
 * the Android TV client on Tom's instruction: an episode found by search said
 * "S01E02" and not which series.
 */
describe('search hits and their ancestry', () => {
  class SearchCatalogue extends FakeCatalogue {
    readonly fetched: string[] = [];
    constructor(private readonly hits: CatalogueItem[], private readonly failing = new Set<string>()) { super(); }
    override search(): Promise<CatalogueItem[]> { return Promise.resolve(this.hits); }
    override get(id: string): Promise<CatalogueItem> {
      this.fetched.push(id);
      if (this.failing.has(id)) return Promise.reject(new Error('unavailable'));
      return super.get(id);
    }
  }

  const EPISODE_3 = catalogueItem('episode-3', 'episode', { parent_id: 'season-1', season_number: 1, episode_number: 3, title: 'Third' });
  const SEASON = catalogueItem('season-1', 'season', { parent_id: 'show', season_number: 1, title: 'Season 1' });
  const TRACK = catalogueItem('track-9', 'track', { parent_id: 'album-1', track_number: 9, title: 'Ninth' });

  it('sends only the words a search keys on, and nothing when none are left', async () => {
    class Recording extends SearchCatalogue {
      readonly queries: string[] = [];
      override search(query?: string): Promise<CatalogueItem[]> { this.queries.push(query ?? ''); return super.search(); }
    }
    const catalogue = new Recording([]);
    let articles: string[] | undefined;
    const api = new MachaMediaApi(catalogue, AT_ONCE, undefined, () => articles);
    await api.search('The Matrix');
    articles = ['the', 'a'];
    await api.search('The Matrix');
    await expect(api.search('the')).resolves.toEqual([]);
    await expect(api.search('a x')).resolves.toEqual([]);
    expect(catalogue.queries).toEqual(['The Matrix', 'Matrix']);
  });

  describe('narrowed to categories', () => {
    class Limited extends SearchCatalogue {
      readonly limits: number[] = [];
      readonly kinds: Array<readonly string[] | undefined> = [];
      override search(_query?: string, limit?: number, _signal?: AbortSignal, filter?: CatalogueSearchFilter): Promise<CatalogueItem[]> {
        this.limits.push(limit ?? -1);
        this.kinds.push(filter?.kinds);
        return super.search();
      }
    }
    const MOVIE = catalogueItem('movie-1', 'movie', { title: 'Film' });
    const ALBUM = catalogueItem('album-9', 'album', { title: 'Record' });

    it('returns only the kinds asked for', async () => {
      const api = new MachaMediaApi(new Limited([MOVIE, EPISODE_1, ALBUM, SEASON]), AT_ONCE);
      expect((await api.search('xx', undefined, { categories: ['shows'] })).map((hit) => hit.id)).toEqual(['episode-1', 'season-1']);
      expect((await api.search('xx', undefined, { categories: ['movies', 'music'] })).map((hit) => hit.id)).toEqual(['movie-1', 'album-9']);
      expect((await api.search('xx')).map((hit) => hit.id)).toEqual(['movie-1', 'episode-1', 'album-9', 'season-1']);
    });

    it('asks nobody when no category is selected', async () => {
      const catalogue = new Limited([MOVIE]);
      await expect(new MachaMediaApi(catalogue, AT_ONCE).search('xx', undefined, { categories: [] })).resolves.toEqual([]);
      expect(catalogue.limits).toEqual([]);
    });

    it('asks the server for the kinds, a page of 50, and leaves books out unless asked', async () => {
      const many = Array.from({ length: 120 }, (_, i) => catalogueItem(`m${i}`, 'movie'));
      const catalogue = new Limited(many);
      const api = new MachaMediaApi(catalogue, AT_ONCE);
      await api.search('xx');
      const narrowed = await api.search('xx', undefined, { categories: ['movies'] });
      await api.search('xx', undefined, { categories: ['books'] });
      expect(catalogue.limits).toEqual([50, 50, 50]);
      expect(catalogue.kinds).toEqual([
        ['movie', 'show', 'season', 'episode', 'artist', 'album', 'track'],
        ['movie'],
        ['book', 'author', 'series'],
      ]);
      expect(narrowed).toHaveLength(50);
    });

    it('fetches no parent for a hit the filter discarded', async () => {
      const catalogue = new Limited([MOVIE, EPISODE_1]);
      await new MachaMediaApi(catalogue, AT_ONCE).search('xx', undefined, { categories: ['movies'] });
      expect(catalogue.fetched).toEqual([]);
    });
  });

  it('names the series on an episode, with the same context a season page gives', async () => {
    const api = new MachaMediaApi(new SearchCatalogue([EPISODE_1]), AT_ONCE);
    const [hit] = await api.search('episode');
    expect(hit.playbackContext).toEqual({
      series: { id: 'show', title: 'Show' },
      season: { id: 'season-1', title: 'Season 1', seasonNumber: 1 },
    });
  });

  it('names the series on a season', async () => {
    const api = new MachaMediaApi(new SearchCatalogue([SEASON]), AT_ONCE);
    const [hit] = await api.search('season');
    expect((hit as { showId?: string }).showId).toBe('show');
    expect(hit.playbackContext).toEqual({
      series: { id: 'show', title: 'Show' },
      season: { id: 'season-1', title: 'Season 1', seasonNumber: 1 },
    });
  });

  it('fetches each ancestor once, and none that the search already returned', async () => {
    const show = catalogueItem('show', 'show', { title: 'Show' });
    const catalogue = new SearchCatalogue([show, EPISODE_1, EPISODE_3]);
    const hits = await new MachaMediaApi(catalogue, AT_ONCE).search('show');
    expect(catalogue.fetched).toEqual(['season-1']);
    expect(hits.map((hit) => hit.playbackContext?.series.title)).toEqual([undefined, 'Show', 'Show']);
  });

  it('returns the hit as it was when an ancestor will not load, rather than failing the search', async () => {
    const api = new MachaMediaApi(new SearchCatalogue([EPISODE_1, SEASON], new Set(['show'])), AT_ONCE);
    const [episode, season] = await api.search('episode');
    expect(episode.playbackContext).toBeUndefined();
    expect(episode.episodeNumber).toBe(2);
    expect(season.playbackContext).toBeUndefined();
  });

  it('gives a track its album and artist', async () => {
    const [hit] = await new MachaMediaApi(new SearchCatalogue([TRACK]), AT_ONCE).search('ninth');
    expect(hit.musicContext).toEqual(expect.objectContaining({
      album: { id: 'album-1', title: 'Album', year: 1999 },
      artist: { id: 'artist-1', title: 'Artist' },
    }));
  });
});

/**
 * `musicContext` was declared "resolved by the media API" from 0.6.0 and
 * nothing ever set it, so the phone client's Now Playing, queue and downloads
 * never named an artist or album. Found 2026-09-24 while building search
 * ancestry.
 */
describe('tracks name their album and artist', () => {
  it('on an album page', async () => {
    const details = await new MachaMediaApi(new FakeCatalogue(), AT_ONCE).details('album-1');
    if (details.kind !== 'album' || !('tracks' in details)) throw new Error('expected album details');
    expect(details.tracks.map((track) => track.musicContext)).toEqual([
      { album: { id: 'album-1', title: 'Album', year: 1999 }, artist: { id: 'artist-1', title: 'Artist' }, artwork: undefined },
      { album: { id: 'album-1', title: 'Album', year: 1999 }, artist: { id: 'artist-1', title: 'Artist' }, artwork: undefined },
    ]);
  });

  it('in the whole-library track list', async () => {
    class Listing extends FakeCatalogue {
      override list(kind?: CatalogueKind, parent?: string): Promise<CatalogueItem[]> {
        if (kind === 'album' && parent === undefined) return Promise.resolve([catalogueItem('album-1', 'album', { parent_id: 'artist-1', title: 'Album' })]);
        if (kind === 'artist' && parent === undefined) return Promise.resolve([catalogueItem('artist-1', 'artist', { title: 'Artist' })]);
        return super.list(kind, parent);
      }
    }
    const [track] = await new MachaMediaApi(new Listing(), AT_ONCE).tracks();
    expect(track.musicContext?.album.title).toBe('Album');
    expect(track.musicContext?.artist?.title).toBe('Artist');
  });
});

/**
 * Artwork from the node this viewer reaches fastest, chosen once and then kept.
 * Measured 2026-09-24 from the fi-1 site: macnessa (~90 ms round trip) served
 * every poster at 636 ms median cold while fi-1 on the LAN served the same
 * signed URL in 65 ms. Stickiness kept whichever node served first, which was
 * whichever answered the catalogue read.
 */
describe('choosing the artwork host by what it costs this viewer', () => {
  const SIGNED_QUERY = `?exp=${Date.now() + 86_400_000}&sig=abc`;
  const FAR = 'https://macnessa';
  const NEAR = 'http://fi-1';

  function catalogue(latency: Record<string, number | undefined>): CatalogueApi {
    return {
      status: async () => ({ ready: true } as CatalogueStatus),
      list: async () => [],
      get: async () => catalogueItem('x', 'movie'),
      update: async (item) => item,
      clearMetadata: async () => undefined,
      search: async () => [],
      segments: async () => { throw new Error('not used'); },
      putArtwork: async () => ({} as CatalogueArtwork),
      artwork: async () => ({ size: 1, type: 'image/jpeg' } as Blob),
      artworkUrls: (id) => Object.entries(latency).map(([node, latencyMs]) => ({
        url: `${node}/api/v1/catalogue/artwork/${id}`,
        requiresAuthorization: true,
        ...(latencyMs === undefined ? {} : { latencyMs }),
      })),
      mediaProfile: async () => undefined,
      keyframes: async () => undefined,
      content: async () => { throw new Error('not used'); },
      contentUrls: () => [],
      convert: async () => { throw new Error('not used'); },
      conversion: async () => { throw new Error('not used'); },
      conversionContent: async () => { throw new Error('not used'); },
      conversionContentUrls: () => [],
      dropConversion: async () => { throw new Error('not used'); },
      patch: async () => { throw new Error('not used'); },
    };
  }
  const storage = () => {
    const values = new Map<string, string>();
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    };
  };
  const signedBy = (host: string) => ({ id: 'sha-1', mimeType: 'image/jpeg', url: `${host}/api/v1/catalogue/artwork/sha-1${SIGNED_QUERY}` });
  const leadHost = (sources: { url: string }[]) => sources[0]?.url.split('/api/')[0];

  it('leads with the materially nearer node, over the one that signed the URL', () => {
    const api = new MachaMediaApi(catalogue({ [FAR]: 90, [NEAR]: 3 }), AT_ONCE, new ArtworkHostPreference(storage()));
    const sources = api.artworkUrls(signedBy(FAR));
    expect(leadHost(sources)).toBe(NEAR);
    // Still the header-free capability first, now on the near node.
    expect(sources[0]).toEqual({ url: `${NEAR}/api/v1/catalogue/artwork/sha-1${SIGNED_QUERY}`, requiresAuthorization: false });
  });

  it('moves off a stored preference once, when another node is materially nearer', () => {
    const preference = new ArtworkHostPreference(storage());
    preference.noteLoaded(`${FAR}/api/v1/catalogue/artwork/sha-0`);
    const api = new MachaMediaApi(catalogue({ [FAR]: 90, [NEAR]: 3 }), AT_ONCE, preference);
    expect(leadHost(api.artworkUrls(signedBy(FAR)))).toBe(NEAR);
  });

  it('does not move for a small difference, so two nearby nodes never trade places', () => {
    const preference = new ArtworkHostPreference(storage());
    preference.noteLoaded(`${FAR}/api/v1/catalogue/artwork/sha-0`);
    const api = new MachaMediaApi(catalogue({ [FAR]: 40, [NEAR]: 3 }), AT_ONCE, preference);
    expect(leadHost(api.artworkUrls(signedBy(FAR)))).toBe(FAR);
  });

  it('decides nothing without evidence, and decides once it has some', () => {
    const preference = new ArtworkHostPreference(storage());
    expect(leadHost(new MachaMediaApi(catalogue({ [FAR]: undefined, [NEAR]: undefined }), AT_ONCE, preference).artworkUrls(signedBy(FAR)))).toBe(FAR);
    expect(leadHost(new MachaMediaApi(catalogue({ [FAR]: 90, [NEAR]: 3 }), AT_ONCE, preference).artworkUrls(signedBy(FAR)))).toBe(NEAR);
  });

  it('decides once per run: later readings do not move it again', () => {
    const preference = new ArtworkHostPreference(storage());
    new MachaMediaApi(catalogue({ [FAR]: 90, [NEAR]: 3 }), AT_ONCE, preference).artworkUrls(signedBy(FAR));
    // The link has changed since, but a second switch would re-download every poster again.
    expect(leadHost(new MachaMediaApi(catalogue({ [FAR]: 3, [NEAR]: 90 }), AT_ONCE, preference).artworkUrls(signedBy(FAR)))).toBe(NEAR);
  });

  it('is not undone by a poster from the old host finishing late', () => {
    const preference = new ArtworkHostPreference(storage());
    const api = new MachaMediaApi(catalogue({ [FAR]: 90, [NEAR]: 3 }), AT_ONCE, preference);
    api.artworkUrls(signedBy(FAR));
    api.noteArtworkLoaded(`${FAR}/api/v1/catalogue/artwork/sha-1${SIGNED_QUERY}`);
    expect(leadHost(api.artworkUrls(signedBy(FAR)))).toBe(NEAR);
  });

  it('never leads with a chosen host while it is in cooldown, and leads with it again once it recovers', () => {
    const preference = new ArtworkHostPreference(storage());
    new MachaMediaApi(catalogue({ [FAR]: 90, [NEAR]: 3 }), AT_ONCE, preference).artworkUrls(signedBy(FAR));

    const withNear = (ready: boolean): CatalogueApi => ({
      ...catalogue({}),
      artworkUrls: (id) => [
        { url: `${FAR}/api/v1/catalogue/artwork/${id}`, requiresAuthorization: true, ready: true, latencyMs: 90 },
        { url: `${NEAR}/api/v1/catalogue/artwork/${id}`, requiresAuthorization: true, ready },
      ],
    });
    expect(leadHost(new MachaMediaApi(withNear(false), AT_ONCE, preference).artworkUrls(signedBy(FAR)))).toBe(FAR);
    // Kept, not forgotten: its cache is warm the moment it is back.
    expect(leadHost(new MachaMediaApi(withNear(true), AT_ONCE, preference).artworkUrls(signedBy(FAR)))).toBe(NEAR);
  });

  it('moves a stored preference off a host that is down at the next run', () => {
    const shared = storage();
    const before = new ArtworkHostPreference(shared);
    before.noteLoaded(`${NEAR}/api/v1/catalogue/artwork/sha-0`);
    const restarted = new ArtworkHostPreference(shared);
    const api = new MachaMediaApi({
      ...catalogue({}),
      artworkUrls: (id) => [
        { url: `${FAR}/api/v1/catalogue/artwork/${id}`, requiresAuthorization: true, ready: true, latencyMs: 90 },
        { url: `${NEAR}/api/v1/catalogue/artwork/${id}`, requiresAuthorization: true, ready: false },
      ],
    }, AT_ONCE, restarted);
    expect(leadHost(api.artworkUrls(signedBy(NEAR)))).toBe(FAR);
    expect(restarted.get()).toBe(FAR);
  });

  it('keeps following success when it chose not to switch', () => {
    // Nothing deliberate to protect, so the old behaviour stands.
    const preference = new ArtworkHostPreference(storage());
    const api = new MachaMediaApi(catalogue({ [FAR]: 10, [NEAR]: 8 }), AT_ONCE, preference);
    api.artworkUrls(signedBy(FAR));
    api.noteArtworkLoaded(`${NEAR}/api/v1/catalogue/artwork/sha-1`);
    expect(leadHost(api.artworkUrls(signedBy(FAR)))).toBe(NEAR);
  });
});

/** An album carries its artist as data; how a card words it is the client's. */
describe('an album names its artist', () => {
  class Library extends FakeCatalogue {
    constructor(private readonly artistsFail = false) { super(); }
    override list(kind?: CatalogueKind, parent?: string): Promise<CatalogueItem[]> {
      if (kind === 'album' && parent === undefined) {
        return Promise.resolve([
          catalogueItem('album-1', 'album', { parent_id: 'artist-1', title: 'Album', year: 1999 }),
          catalogueItem('orphan', 'album', { title: 'Orphan' }),
        ]);
      }
      if (kind === 'artist' && parent === undefined) {
        return this.artistsFail ? Promise.reject(new Error('unavailable')) : Promise.resolve([catalogueItem('artist-1', 'artist', { title: 'Artist' })]);
      }
      return super.list(kind, parent);
    }
    override search(): Promise<CatalogueItem[]> {
      return Promise.resolve([catalogueItem('album-1', 'album', { parent_id: 'artist-1', title: 'Album' })]);
    }
  }

  it('in the album list and on Home, leaving an album with no artist as it was', async () => {
    const api = new MachaMediaApi(new Library(), AT_ONCE);
    expect((await api.albums()).map((album) => album.musicContext?.artist?.title)).toEqual(['Artist', undefined]);
    expect((await api.home()).albums.map((album) => album.musicContext?.artist?.title)).toEqual(['Artist', undefined]);
  });

  it('keeps the year on the item for a card that wants both lines', async () => {
    const [album] = await new MachaMediaApi(new Library(), AT_ONCE).albums();
    expect(album.year).toBe(1999);
  });

  it('still lists the albums when the artists will not load', async () => {
    const albums = await new MachaMediaApi(new Library(true), AT_ONCE).albums();
    expect(albums.map((album) => [album.id, album.musicContext])).toEqual([['album-1', undefined], ['orphan', undefined]]);
  });

  it('on the album page and in search', async () => {
    const api = new MachaMediaApi(new Library(), AT_ONCE);
    expect((await api.details('album-1')).musicContext?.artist?.title).toBe('Artist');
    expect((await api.search('album'))[0]?.musicContext?.artist?.title).toBe('Artist');
  });

  it("and on the artist's own page; whether to show it there is the client's call", async () => {
    const details = await new MachaMediaApi(new Library(), AT_ONCE).details('artist-1');
    if (details.kind !== 'artist' || !('albums' in details)) throw new Error('expected artist details');
    expect(details.albums[0]?.musicContext?.artist?.title).toBe('Artist');
  });
});

describe('availability on the media model (server 0.83.0)', () => {
  class AvailabilityCatalogue extends FakeCatalogue {
    override get(id: string): Promise<CatalogueItem> {
      if (id === 'movie-partial') return Promise.resolve(catalogueItem('movie-partial', 'movie', { title: 'Partial', availability: 'partial', availability_members: null }));
      if (id === 'show-mixed') {
        return Promise.resolve(catalogueItem('show-mixed', 'show', {
          title: 'Mixed', availability: 'partial',
          availability_members: { total: 3, complete: 1, partial: 0, unavailable: 2, unknown: 0 },
        }));
      }
      return super.get(id);
    }
  }

  it("carries an item's code and a set's member counts, as data", async () => {
    const api = new MachaMediaApi(new AvailabilityCatalogue(), AT_ONCE);
    const movie = await api.details('movie-partial');
    expect(movie.availability).toBe('partial');
    expect(movie).not.toHaveProperty('availabilityMembers');

    const show = await api.details('show-mixed');
    expect(show.availability).toBe('partial');
    expect(show.availabilityMembers).toEqual({ total: 3, complete: 1, partial: 0, unavailable: 2, unknown: 0 });
  });

  it('leaves both out for an item from an older server', async () => {
    const movie = await new MachaMediaApi(new AvailabilityCatalogue(), AT_ONCE).details('movie-with-capability-url');
    expect(movie).not.toHaveProperty('availability');
    expect(movie).not.toHaveProperty('availabilityMembers');
  });
});


describe('books (server 0.92.0)', () => {
  const PRATCHETT = catalogueItem('author:terry-pratchett', 'author', { title: 'Terry Pratchett' });
  const GAIMAN = catalogueItem('author:neil-gaiman', 'author', { title: 'Neil Gaiman' });
  const DISCWORLD = catalogueItem('series:discworld', 'series', { title: 'Discworld' });
  const book = (id: string, title: string, index: number | null, partial: Partial<CatalogueItem> = {}) => catalogueItem(id, 'book', {
    title, author_ids: [PRATCHETT.id], series: [{ series_id: DISCWORLD.id, index }], media_ids: [`macha:${id}`], ...partial,
  });
  const MORT = book('book:mort', 'Mort', 4, { published: '1987-11-12', language: 'en', publisher: 'Gollancz', external_ids: { isbn13: '9780575041714' } });
  const NOVELLA = book('book:novella', 'Troll Bridge', 4.5, { published: '1991' });
  const COLOUR = book('book:colour', 'The Colour of Magic', 1, { published: '1983' });
  const UNNUMBERED = book('book:companion', 'A Companion', null);
  const OMENS = book('book:omens', 'Good Omens', null, { author_ids: [PRATCHETT.id, GAIMAN.id], series: [], published: '1990-05-01' });
  const BOOKS = [MORT, NOVELLA, COLOUR, UNNUMBERED, OMENS];

  class Library extends FakeCatalogue {
    readonly filters: Array<{ kind?: CatalogueKind; author?: string; series?: string }> = [];
    override get(id: string): Promise<CatalogueItem> {
      const found = [PRATCHETT, GAIMAN, DISCWORLD, ...BOOKS].find((item) => item.id === id);
      return found ? Promise.resolve(found) : Promise.reject(new Error('not found'));
    }
    override list(kind?: CatalogueKind, _parent?: string, _signal?: AbortSignal, filter: { author?: string; series?: string } = {}): Promise<CatalogueItem[]> {
      this.filters.push({ kind, ...filter });
      if (kind === 'author') return Promise.resolve([PRATCHETT, GAIMAN]);
      if (kind === 'series') return Promise.resolve([DISCWORLD]);
      if (kind !== 'book') return Promise.resolve([]);
      return Promise.resolve(BOOKS.filter((item) => (!filter.author || item.author_ids?.includes(filter.author))
        && (!filter.series || item.series?.some((entry) => entry.series_id === filter.series))));
    }
    override search(): Promise<CatalogueItem[]> { return Promise.resolve([OMENS, PRATCHETT]); }
  }

  it('lists books naming their authors and series, with the book\'s own facts', async () => {
    const books = await new MachaMediaApi(new Library(), AT_ONCE).books();
    expect(books.find((item) => item.id === MORT.id)?.bookContext).toEqual({
      authors: [{ id: PRATCHETT.id, title: 'Terry Pratchett' }],
      series: [{ id: DISCWORLD.id, title: 'Discworld', index: 4 }],
      language: 'en', publisher: 'Gollancz', published: '1987-11-12', isbn13: '9780575041714',
    });
    expect(books.find((item) => item.id === OMENS.id)?.bookContext?.authors.map((author) => author.title)).toEqual(['Terry Pratchett', 'Neil Gaiman']);
  });

  it('still lists the books by id when the authors cannot be read', async () => {
    class NoAuthors extends Library {
      override list(kind?: CatalogueKind, parent?: string, signal?: AbortSignal, filter?: { author?: string; series?: string }) {
        return kind === 'author' ? Promise.reject(new Error('down')) : super.list(kind, parent, signal, filter);
      }
    }
    const books = await new MachaMediaApi(new NoAuthors(), AT_ONCE).books();
    expect(books.find((item) => item.id === MORT.id)?.bookContext?.authors).toEqual([{ id: PRATCHETT.id }]);
  });

  it('orders a series by place, a novella between its neighbours and the unnumbered last', async () => {
    const catalogue = new Library();
    const details = await new MachaMediaApi(catalogue, AT_ONCE).details(DISCWORLD.id) as BookSeriesDetails;
    expect(details.kind).toBe('series');
    expect(details.books.map((item) => item.title)).toEqual(['The Colour of Magic', 'Mort', 'Troll Bridge', 'A Companion']);
    expect(catalogue.filters).toContainEqual({ kind: 'book', series: DISCWORLD.id });
  });

  it('lists an author\'s books oldest first', async () => {
    const details = await new MachaMediaApi(new Library(), AT_ONCE).details(PRATCHETT.id) as AuthorDetails;
    expect(details.kind).toBe('author');
    expect(details.books.map((item) => item.title)).toEqual(['The Colour of Magic', 'Mort', 'Good Omens', 'Troll Bridge', 'A Companion']);
  });

  it('orders books of one place or date without the articles it is given', async () => {
    const first = book('book:1', 'The Alpha', 1);
    const second = book('book:2', 'Beta', 1);
    class Tied extends Library {
      override list(kind?: CatalogueKind): Promise<CatalogueItem[]> { return Promise.resolve(kind === 'book' ? [first, second] : []); }
    }
    const order = async (id: string, articles?: string[]) => {
      const details = await new MachaMediaApi(new Tied(), AT_ONCE, undefined, () => articles).details(id) as AuthorDetails | BookSeriesDetails;
      return details.books.map((item) => item.title);
    };
    for (const id of [DISCWORLD.id, PRATCHETT.id]) {
      expect(await order(id, ['the'])).toEqual(['The Alpha', 'Beta']);
      expect(await order(id)).toEqual(['Beta', 'The Alpha']);
    }
  });

  it('gives a book\'s page and a book hit in search their context', async () => {
    const api = new MachaMediaApi(new Library(), AT_ONCE);
    expect((await api.details(MORT.id)).bookContext?.series).toEqual([{ id: DISCWORLD.id, title: 'Discworld', index: 4 }]);
    const hits = await api.search('good omens', undefined, { categories: ['books'] });
    expect(hits.map((hit) => hit.id)).toEqual([OMENS.id, PRATCHETT.id]);
    expect(hits[0].bookContext?.authors.map((author) => author.title)).toEqual(['Terry Pratchett', 'Neil Gaiman']);
    expect(hits[1].bookContext).toBeUndefined();
  });

  it('leaves books out of a search not asked for them', async () => {
    expect(await new MachaMediaApi(new Library(), AT_ONCE).search('good omens')).toEqual([]);
  });
});

describe('a whole list, on a thread that draws', () => {
  const COUNT = 400;
  const PARENTS: Partial<Record<CatalogueKind, CatalogueKind>> = { album: 'artist', track: 'album' };

  /** `COUNT` of any kind; `album` and `artist` parents each have two children. */
  class LargeCatalogue extends FakeCatalogue {
    override list(kind?: CatalogueKind): Promise<CatalogueItem[]> {
      const parent = PARENTS[kind!];
      return Promise.resolve(Array.from({ length: COUNT }, (_, index) => catalogueItem(`${kind}-${index}`, kind!, {
        parent_id: parent ? `${parent}-${index >> 1}` : null,
        artwork: [{ role: 'cover', id: `art-${kind}-${index}`, mime_type: 'image/jpeg' }],
      })));
    }
  }

  function timed() {
    const work = { now: 0, pauses: 0, onPause: () => {} };
    // A look at the clock stands for the few items handled before it.
    const slices = new TimeSlices(() => { work.now += 1; return work.now; }, async () => { work.pauses += 1; work.onPause(); }, 4);
    return { work, api: new MachaMediaApi(new LargeCatalogue(), slices) };
  }

  it.each(['movies', 'shows', 'artists', 'albums', 'tracks', 'books', 'authors', 'bookSeries'] as const)('is mapped in slices: %s', async (list) => {
    const { work, api } = timed();
    const listed = await api[list]();
    expect(listed.map((entry) => entry.id.split('-')[1])).toEqual(Array.from({ length: COUNT }, (_, index) => String(index)));
    expect(work.pauses).toBeGreaterThan(5);
  });

  it('stops when the screen that asked is left', async () => {
    const { work, api } = timed();
    const left = new AbortController();
    work.onPause = () => left.abort(new Error('left'));
    await expect(api.tracks(left.signal)).rejects.toThrow('left');
    expect(work.pauses).toBe(1);
  });

  it('works out an album once for all its tracks', async () => {
    const tracks = await timed().api.tracks();
    expect(tracks[0]!.musicContext).toEqual({
      album: { id: 'album-0', title: 'album-0', year: undefined },
      artist: { id: 'artist-0', title: 'artist-0' },
      artwork: { id: 'art-album-0', mimeType: 'image/jpeg' },
    });
    expect(tracks[1]!.musicContext).toBe(tracks[0]!.musicContext);
    expect(tracks[2]!.musicContext?.album.id).toBe('album-1');
  });
});
