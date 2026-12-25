import type { ArtworkSource, CatalogueApi, CatalogueItem, CatalogueKind } from './CatalogueApi.js';
import type { MediaApi } from './MediaApi.js';
import type {
  AlbumDetails,
  ArtistDetails,
  ArtworkRef,
  AuthorDetails,
  BookSeriesDetails,
  LibraryHome,
  MediaDetails,
  MediaSummary,
  MusicHierarchyContext,
  SeasonDetails,
  ShowDetails,
} from '../types.js';
import { createClientLogger } from '../diagnostics/ClientLog.js';
import { ArtworkHostPreference } from '../state/artworkHost.js';
import { abortError } from '../errors.js';
import { DEFAULT_SEARCH_CATEGORIES, SEARCH_CATEGORIES } from '../searchCategories.js';
import type { MediaSearchOptions } from './MediaApi.js';
import { isSearchable, searchTerms } from '../searchTerms.js';
import type { TimeSlices } from '../runtime/TimeSlices.js';
import type { TitleArticles } from '../titleIndex.js';
import { albumSummary, bookSummary, episodeSummary, mediaSummary, musicContext, searchHit, seasonSummary, trackSummary } from './mediaMapping.js';
import { orderBooksByPublication, orderBooksInSeries } from './books.js';

/** How many hits a search returns. */
const SEARCH_PAGE_SIZE = 50;

/** Room for a few screens of posters without crowding a television's memory. A guess, not a measurement. */
const ARTWORK_CACHE_BYTES = 32 * 1024 * 1024;

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? abortError('Artwork consumer cancelled.');
}

function consumeArtwork(promise: Promise<Blob>, signal?: AbortSignal): Promise<Blob> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortReason(signal));
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener('abort', onAbort);
      reject(abortReason(signal));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then((blob) => {
      signal.removeEventListener('abort', onAbort);
      resolve(blob);
    }, (error) => {
      signal.removeEventListener('abort', onAbort);
      reject(error);
    });
  });
}

/**
 * Whether a capability URL's own `exp` has passed. The server signs the
 * expiry into the URL, so this is answerable without asking a node, and has
 * to be, since the alternative is learning it from four refusals in a row.
 *
 * **When this actually fires, as of server `0.40.0`.** The server quantises
 * the expiry (`(now / ttl + 2) * ttl`, floor to the current bucket then add
 * two), and **the bucket is the TTL**, so the invariant is a relationship
 * rather than a duration: remaining validity is always **more than one TTL and
 * at most two**, whatever the TTL is configured to be. The artwork response's
 * own `max-age` is that same TTL, so the floor is *strictly* greater than it
 * and **a cached copy can never outlive the signature that names it**, at any
 * point in the cycle, on any cluster.
 *
 * Stated as a relationship deliberately. With the default 24 h TTL it works
 * out as (24 h, 48 h] behind `max-age=86400`, and writing *that* down would
 * quietly become false the first time a cluster reconfigured the TTL, which
 * is the same trap as a stall budget written as a number instead of against
 * `SERVER_SEGMENT_HOLD_MS`.
 *
 * (The "plus two" rather than "next boundary" is the whole point: a naive
 * bucket would hand a URL minted a millisecond before the boundary a lifetime
 * of almost nothing, behind a full-TTL cache directive, invisibly to the
 * client holding it.)
 *
 * So a capability from a *freshly read* catalogue payload is never expired
 * here, and this guard exists for one case: **a payload held across a bucket
 * boundary**: persisted state, a long-lived cache, a client resuming after a
 * long idle. Worth knowing before treating a hit as a server fault.
 *
 * **`exp` is unix milliseconds, not seconds.** Earlier builds computed it as
 * `unix_ms() + ttl` per call and verified it as `unix_ms() >= expires`, where
 * `unix_ms()` is a `duration_cast<milliseconds>` of the system clock
 * (`src/types.cpp`); a capability observed on the wire carries a
 * thirteen-digit value. That is unusual (JWT's `exp` is seconds, and most
 * things that look like this are too), so it is worth stating rather than
 * inferring, because getting it wrong fails silently in the safe-looking
 * direction: seconds compared against `Date.now()` make every live
 * capability look long expired, no alternate is ever offered, and the
 * failover simply never happens while every test still passes.
 *
 * `Date.now()` is deliberate here and must not become `machaHost().now()`.
 * That clock is documented as milliseconds from an arbitrary origin, for
 * measuring durations, and is `performance.now()` wherever the host has it.
 * This is a comparison against an absolute instant chosen by another
 * machine, which is the one thing that clock cannot answer.
 */
function expiredCapability(url: string): boolean {
  const expiry = /[?&]exp=(\d+)/.exec(url);
  return expiry !== null && Number(expiry[1]) <= Date.now();
}

/**
 * The smallest size the node lists that covers `width`, or `undefined` for the
 * original. Only a listed size is asked for: it exists and never changes,
 * where one not made yet is answered by another size, cached briefly.
 */
function coveringWidth(ref: ArtworkRef, width: number | undefined): number | undefined {
  if (width === undefined) return undefined;
  const covering = (ref.sizes ?? []).map((size) => size.width).filter((listed) => listed >= width);
  return covering.length > 0 ? Math.min(...covering) : undefined;
}

function atWidth(url: string, width: number | undefined): string {
  return width === undefined ? url : `${url}${url.includes('?') ? '&' : '?'}w=${width}`;
}

/** Every author and series the books reference. */
function bookReferences(items: readonly CatalogueItem[]): string[] {
  return items.filter((item) => item.kind === 'book')
    .flatMap((item) => [...(item.author_ids ?? []), ...(item.series ?? []).map((entry) => entry.series_id)]);
}

/** An item's place in its set. One without a number goes last, as the server puts it. */
function place(number: number | null): number {
  return number ?? Number.MAX_SAFE_INTEGER;
}

export class MachaMediaApi implements MediaApi {
  /** The image seen longest ago first. */
  private readonly artworkCache = new Map<string, Blob>();
  private artworkCacheSize = 0;
  private readonly artworkRequests = new Map<string, Promise<Blob>>();
  private readonly log = createClientLogger('artwork.api');
  private readonly artworkHost: ArtworkHostPreference;

  /**
   * Whole lists are mapped in `slices`, so a large library never holds the
   * thread. `articles` is asked at each use, since the server's list arrives
   * after this is built. At most `artworkCacheBytes` of images are held, or
   * the newest alone if it is larger.
   */
  constructor(
    private readonly catalogue: CatalogueApi,
    private readonly slices: TimeSlices,
    artworkHost: ArtworkHostPreference = new ArtworkHostPreference(),
    private readonly articles: () => TitleArticles = () => undefined,
    private readonly artworkCacheBytes = ARTWORK_CACHE_BYTES,
  ) {
    this.artworkHost = artworkHost;
  }

  status(signal?: AbortSignal) {
    return this.catalogue.status(signal);
  }

  mediaProfile(mediaId: string, signal?: AbortSignal) {
    return this.catalogue.mediaProfile(mediaId, signal);
  }

  async home(signal?: AbortSignal): Promise<LibraryHome> {
    const [movies, shows, albums] = await Promise.all([this.movies(signal), this.shows(signal), this.albums(signal)]);
    return { movies, shows, albums };
  }

  async movies(signal?: AbortSignal): Promise<MediaSummary[]> {
    return this.summaries('movie', signal);
  }

  async shows(signal?: AbortSignal): Promise<MediaSummary[]> {
    return this.summaries('show', signal);
  }

  async artists(signal?: AbortSignal): Promise<MediaSummary[]> {
    return this.summaries('artist', signal);
  }

  /**
   * Every album, each naming its artist in `musicContext`. One more list
   * read, of artists; if it fails, the albums still come back without it.
   */
  async albums(signal?: AbortSignal): Promise<MediaSummary[]> {
    const [albums, artists] = await Promise.all([
      this.catalogue.list('album', undefined, signal),
      this.catalogue.list('artist', undefined, signal).catch(() => [] as CatalogueItem[]),
    ]);
    if (signal?.aborted) throw abortReason(signal);
    const known = new Map(artists.map((item) => [item.id, item]));
    return this.slices.map(albums, (item) => albumSummary(item, known), signal);
  }

  /**
   * Every track, each naming its album and artist.
   *
   * Two more list reads, albums and artists, rather than a read per album:
   * the whole library is being listed anyway. If either fails, the tracks
   * still come back, without the context that read would have supplied.
   */
  async tracks(signal?: AbortSignal): Promise<MediaSummary[]> {
    const [tracks, albums, artists] = await Promise.all([
      this.catalogue.list('track', undefined, signal),
      this.catalogue.list('album', undefined, signal).catch(() => [] as CatalogueItem[]),
      this.catalogue.list('artist', undefined, signal).catch(() => [] as CatalogueItem[]),
    ]);
    if (signal?.aborted) throw abortReason(signal);
    const known = new Map([...albums, ...artists].map((item) => [item.id, item]));
    const contexts = new Map<string, MusicHierarchyContext>();
    return this.slices.map(tracks, (item) => trackSummary(item, known, contexts), signal);
  }

  /**
   * Every book, each with its `bookContext`. Two more list reads, authors
   * and series, rather than a read per book; if either fails, the books
   * still come back, naming what they reference by id alone.
   */
  async books(signal?: AbortSignal): Promise<MediaSummary[]> {
    const [books, authors, series] = await Promise.all([
      this.catalogue.list('book', undefined, signal),
      this.catalogue.list('author', undefined, signal).catch(() => [] as CatalogueItem[]),
      this.catalogue.list('series', undefined, signal).catch(() => [] as CatalogueItem[]),
    ]);
    if (signal?.aborted) throw abortReason(signal);
    const known = new Map([...authors, ...series].map((item) => [item.id, item]));
    return this.slices.map(books, (item) => bookSummary(item, known), signal);
  }

  async authors(signal?: AbortSignal): Promise<MediaSummary[]> {
    return this.summaries('author', signal);
  }

  /** Every book series (kind `series`; a TV series is a `show`). */
  async bookSeries(signal?: AbortSignal): Promise<MediaSummary[]> {
    return this.summaries('series', signal);
  }

  async details(id: string, signal?: AbortSignal): Promise<MediaDetails> {
    const item = await this.catalogue.get(id, signal);

    if (item.kind === 'show') {
      const seasonItems = await this.catalogue.list('season', item.id, signal);
      const seasons = [...seasonItems]
        .sort((a, b) => place(a.season_number) - place(b.season_number))
        .map((seasonItem) => seasonSummary(seasonItem, item.id));
      return {
        ...mediaSummary(item),
        kind: 'show',
        seasons,
      } as ShowDetails;
    }

    if (item.kind === 'season') {
      const [show, episodeItems] = await Promise.all([
        this.catalogue.get(this.parentId(item), signal),
        this.catalogue.list('episode', item.id, signal),
      ]);
      const episodes = [...episodeItems]
        .sort((a, b) => place(a.episode_number) - place(b.episode_number))
        .map((episode) => episodeSummary(episode, item, show));
      return {
        ...seasonSummary(item, show.id),
        episodes,
      } as SeasonDetails;
    }

    if (item.kind === 'episode') {
      const season = await this.catalogue.get(this.parentId(item), signal);
      const show = await this.catalogue.get(this.parentId(season), signal);
      return episodeSummary(item, season, show);
    }

    if (item.kind === 'artist') {
      const albums = (await this.catalogue.list('album', item.id, signal))
        .map((album) => ({ ...mediaSummary(album), musicContext: musicContext(album, item) }))
        .sort((a, b) => (a.year ?? Number.MAX_SAFE_INTEGER) - (b.year ?? Number.MAX_SAFE_INTEGER) || a.title.localeCompare(b.title));
      return {
        ...mediaSummary(item),
        kind: 'artist',
        albums,
      } as ArtistDetails;
    }

    if (item.kind === 'album') {
      const [trackItems, artist] = await Promise.all([
        this.catalogue.list('track', item.id, signal),
        item.parent_id ? this.catalogue.get(item.parent_id, signal).catch(() => undefined) : undefined,
      ]);
      if (signal?.aborted) throw abortReason(signal);
      const context = musicContext(item, artist);
      const album = { ...mediaSummary(item), musicContext: context };
      const tracks = [...trackItems]
        .sort((a, b) => (a.disc_number ?? 1) - (b.disc_number ?? 1) || place(a.track_number) - place(b.track_number))
        .map((track) => ({ ...mediaSummary(track), musicContext: context }));
      return {
        ...album,
        kind: 'album',
        tracks,
      } as AlbumDetails;
    }

    if (item.kind === 'book') {
      const known = new Map<string, CatalogueItem>();
      await this.loadAncestors(known, bookReferences([item]), signal);
      return bookSummary(item, known);
    }

    if (item.kind === 'author' || item.kind === 'series') {
      const filter = item.kind === 'author' ? { author: item.id } : { series: item.id };
      const bookItems = await this.catalogue.list('book', undefined, signal, filter);
      const known = new Map<string, CatalogueItem>([[item.id, item]]);
      await this.loadAncestors(known, bookReferences(bookItems), signal);
      const books = bookItems.map((book) => bookSummary(book, known));
      if (item.kind === 'author') {
        return { ...mediaSummary(item), kind: 'author', books: orderBooksByPublication(books, this.articles()) } as AuthorDetails;
      }
      return { ...mediaSummary(item), kind: 'series', books: orderBooksInSeries(books, item.id, this.articles()) } as BookSeriesDetails;
    }

    return mediaSummary(item);
  }

  /**
   * Search hits, each carrying its ancestry the way a detail page would.
   *
   * The catalogue search returns bare items holding only `parent_id`, so an
   * episode found by search could not name its series, and every client would
   * otherwise walk the parents itself. Here:
   * - an episode gets `playbackContext` (series and season);
   * - a season gets `showId` and `playbackContext` (its series, and itself);
   * - a track gets `musicContext` (album and artist);
   * - an album gets `musicContext` (itself and its artist);
   * - a book gets `bookContext` (its authors and series, by name).
   * Data only: how a hit is worded is the client's.
   *
   * Each distinct parent is fetched once, in parallel, and a hit that is
   * itself an ancestor is not fetched at all. A search for a show typically
   * returns the show too. A parent that fails to load leaves its hits as they
   * were, without context, rather than failing the search.
   */
  async search(query: string, signal?: AbortSignal, options: MediaSearchOptions = {}): Promise<MediaSummary[]> {
    // Only the words a search keys on, and no request at all when too little
    // is left. Applied here as well as by the client, so a client that forgets
    // to ask `isSearchable` still gets Tom's rule.
    const articles = this.articles();
    if (!isSearchable(query, articles)) return [];
    const categories = options.categories ?? DEFAULT_SEARCH_CATEGORIES;
    const kinds = new Set(SEARCH_CATEGORIES.filter((category) => categories.includes(category.key)).flatMap((category) => category.kinds));
    // Nothing selected finds nothing, and asks nobody.
    if (kinds.size === 0) return [];
    // The server narrows by kind before its limit (`kind=`, server 0.67.0),
    // so a page of one kind is a full page. The filter below stays as a
    // backstop for a node that ignores it, and runs before the ancestry, so
    // no parent is fetched for a hit that is then thrown away.
    const found = await this.catalogue.search(searchTerms(query, articles), SEARCH_PAGE_SIZE, signal, { kinds: [...kinds] });
    const hits = found.filter((item) => kinds.has(item.kind)).slice(0, SEARCH_PAGE_SIZE);
    const known = new Map(hits.map((item) => [item.id, item]));
    const withAncestry = hits.filter((item) => item.kind === 'episode' || item.kind === 'season' || item.kind === 'track' || item.kind === 'album');
    await this.loadAncestors(known, withAncestry.map((item) => item.parent_id), signal);
    // One level further for the two kinds whose parent has a parent worth naming.
    const grandparents = withAncestry
      .filter((item) => item.kind === 'episode' || item.kind === 'track')
      .map((item) => (item.parent_id ? known.get(item.parent_id)?.parent_id : undefined));
    await this.loadAncestors(known, [...grandparents, ...bookReferences(hits)], signal);
    return hits.map((item) => searchHit(item, known));
  }

  artworkUrls(ref: ArtworkRef, width?: number): ArtworkSource[] {
    const size = coveringWidth(ref, width);
    const nodes = this.catalogue.artworkUrls(ref.id);
    const sizedNodes = nodes.map((node) => ({ ...node, url: atWidth(node.url, size) }));
    // The signature covers the id and expiry only, so a size can be added.
    const signed = ref.url && atWidth(ref.url, size);
    this.artworkHost.chooseOnce(nodes, signed);
    if (!signed) return sizedNodes;
    // The signed URL first: no header needed, so it is the only kind usable
    // from an image loader that cannot set them, and the server owns
    // fetching, decode and HTTP caching for it.
    //
    // Its signature covers the artwork id and expiry and never the host. It
    // is a cluster credential, checked with the shared cluster key on every
    // node, and artwork is content-addressed, read from its DHT owner by any
    // node without a local copy. So one capability is good on every node,
    // which is what lets a loader that cannot set headers fail over from a
    // node that is down or slow instead of losing the image. It is re-hosted
    // by grafting its query onto each node's own artwork URL, so a node base
    // with a path prefix survives intact.
    //
    // An expired one is re-hosted nowhere, because every node would refuse
    // it. It still leads, since the caller's own cache may hold the image
    // under it, and the authenticated URLs behind it are the real recovery.
    const query = signed.indexOf('?');
    const elsewhere = query >= 0 && !expiredCapability(signed);
    const capability: ArtworkSource[] = [
      { url: signed, requiresAuthorization: false },
      ...(elsewhere ? nodes.map((node) => ({ url: `${node.url}${signed.slice(query)}`, requiresAuthorization: false })) : []),
    ];
    // Keyed on the full URL, so a node's capability entry and its
    // authenticated entry coexist: the query string is what separates them,
    // and a capability without one was already excluded above.
    const unique = new Map<string, ArtworkSource>();
    for (const source of [...capability, ...sizedNodes]) {
      if (!unique.has(source.url)) unique.set(source.url, source);
    }
    // Then promote whichever node last served artwork, which is the whole of
    // the cache fix. Everything above orders by the *streaming* preferred
    // endpoint (`ClusterCatalogueApi.artworkUrls` returns candidates
    // preferred-node-first, and `signed` was absolutised against whichever
    // node answered the catalogue read), so without this a pre-emptive swap
    // renames every poster and a platform HTTP cache re-downloads bytes it
    // already holds.
    //
    // Nothing is added or removed, only reordered, so every failover candidate
    // and its relative order behind the promoted host is untouched.
    return this.artworkHost.order([...unique.values()]);
  }

  noteArtworkLoaded(url: string): void {
    this.artworkHost.noteLoaded(url);
  }

  artwork(ref: ArtworkRef, signal?: AbortSignal): Promise<Blob> {
    if (signal?.aborted) return Promise.reject(abortReason(signal));
    const cached = this.artworkCache.get(ref.id);
    if (cached) {
      this.holdArtwork(ref.id, cached);
      return Promise.resolve(cached);
    }

    let pending = this.artworkRequests.get(ref.id);
    if (!pending) {
      this.log.debug('request-queued', { artworkId: ref.id, priority: signal ? 'foreground' : 'background' });
      // No client-side concurrency cap: the browser's own HTTP stack already
      // manages concurrent requests per origin (and multiplexes them under
      // HTTP/2), which a hand-rolled JS-side queue can only approximate and
      // risks quietly wedging (a leaked slot silently starves the rest).
      pending = this.catalogue.artwork(ref.id).then((blob) => {
        this.holdArtwork(ref.id, blob);
        this.artworkRequests.delete(ref.id);
        this.log.debug('request-complete', { artworkId: ref.id, sizeBytes: blob.size });
        // This path does not learn the host: `CatalogueApi.artwork` walks
        // candidates internally and returns bytes, not the endpoint that
        // produced them. Recorded as a known gap rather than plumbed out; the
        // blob path is the fallback, the URL path is what renders a library
        // screen, and a caller using it reports through `noteArtworkLoaded`.
        return blob;
      }, (error) => {
        this.artworkRequests.delete(ref.id);
        this.log.warn('request-failed', { artworkId: ref.id, error });
        throw error;
      });
      this.artworkRequests.set(ref.id, pending);
    }
    // Consumer cancellation only abandons that view. Bounded shared work is
    // allowed to complete and populate the cache for subsequent screens.
    return consumeArtwork(pending, signal);
  }

  invalidateArtwork(ref: ArtworkRef): void {
    this.dropArtwork(ref.id);
  }

  /** Puts an image last in line to go, and lets the first go until the rest fit. */
  private holdArtwork(id: string, blob: Blob): void {
    this.dropArtwork(id);
    this.artworkCache.set(id, blob);
    this.artworkCacheSize += blob.size;
    for (const oldest of this.artworkCache.keys()) {
      if (this.artworkCacheSize <= this.artworkCacheBytes || oldest === id) return;
      this.dropArtwork(oldest);
    }
  }

  private dropArtwork(id: string): void {
    this.artworkCacheSize -= this.artworkCache.get(id)?.size ?? 0;
    this.artworkCache.delete(id);
  }

  private async summaries(kind: CatalogueKind, signal?: AbortSignal): Promise<MediaSummary[]> {
    return this.slices.map(await this.catalogue.list(kind, undefined, signal), mediaSummary, signal);
  }

  private async loadAncestors(
    known: Map<string, CatalogueItem>,
    ids: readonly (string | null | undefined)[],
    signal?: AbortSignal,
  ): Promise<void> {
    const wanted = [...new Set(ids.filter((id): id is string => !!id && !known.has(id)))];
    const loaded = await Promise.allSettled(wanted.map((id) => this.catalogue.get(id, signal)));
    if (signal?.aborted) throw abortReason(signal);
    for (const result of loaded) {
      if (result.status === 'fulfilled') known.set(result.value.id, result.value);
    }
  }

  private parentId(item: CatalogueItem): string {
    if (!item.parent_id) throw new Error(`Catalogue ${item.kind} ${item.id} has no parent.`);
    return item.parent_id;
  }
}
