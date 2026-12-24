import type { ArtworkSource, CatalogueMediaProfile, CatalogueStatus } from './CatalogueApi.js';
import type { ArtworkRef, LibraryHome, MediaDetails, MediaSummary } from '../types.js';
import type { SearchCategoryKey } from '../searchCategories.js';

export interface MediaSearchOptions {
  /** Which kinds of title to return. All when absent; none when empty. */
  categories?: readonly SearchCategoryKey[];
}

/**
 * UI-facing catalogue facade. It contains no playback or per-client state.
 *
 * **Order.** `home`, `movies`, `shows`, `artists`, `albums`, `tracks`,
 * `books`, `authors` and `bookSeries` answer in the server's order: by
 * title from server 0.98.0, by catalogue id before. A host that shows one
 * sorts it, with `orderMediaInSlices` (or `orderMedia`, for a short one) and
 * the sorts in `mediaSort`. `details` orders its children itself: seasons and
 * episodes by number, albums by year then title, tracks by disc then track,
 * an author's books by publication, a series' books by their place in it.
 * A child without a number goes last. `search` keeps the server's relevance ranking.
 */
export interface MediaApi {
  status(signal?: AbortSignal): Promise<CatalogueStatus>;
  home(signal?: AbortSignal): Promise<LibraryHome>;
  movies(signal?: AbortSignal): Promise<MediaSummary[]>;
  shows(signal?: AbortSignal): Promise<MediaSummary[]>;
  artists(signal?: AbortSignal): Promise<MediaSummary[]>;
  albums(signal?: AbortSignal): Promise<MediaSummary[]>;
  tracks(signal?: AbortSignal): Promise<MediaSummary[]>;
  /** Every book, each with its `bookContext` (server 0.92.0). */
  books(signal?: AbortSignal): Promise<MediaSummary[]>;
  authors(signal?: AbortSignal): Promise<MediaSummary[]>;
  /** Every book series: kind `series`, not to be confused with a TV `show`. */
  bookSeries(signal?: AbortSignal): Promise<MediaSummary[]>;
  details(id: string, signal?: AbortSignal): Promise<MediaDetails>;
  /**
   * Titles matching the words of `query` that a search keys on (see
   * `searchTerms`), at most 50, each carrying its ancestry. `options.categories`
   * narrows the kinds returned, all three when absent; an empty list returns
   * nothing and makes no request.
   */
  search(query: string, signal?: AbortSignal, options?: MediaSearchOptions): Promise<MediaSummary[]>;
  artwork(ref: ArtworkRef, signal?: AbortSignal): Promise<Blob>;
  /**
   * Where this artwork can be fetched from, best first.
   *
   * The ref's own signed capability URL leads when it has one: it carries its
   * own authority, so it is both the cheapest path and the only one usable
   * from a context that cannot set headers. The same capability re-hosted on
   * every other node follows, and needs no header either: its signature
   * covers the artwork id and expiry, never the host, and it is checked with
   * the shared cluster key, so every node honours it and any of them serves
   * the same content-addressed bytes. That is what lets a caller which cannot
   * set headers fail over from a node that is down instead of losing the
   * image. Per-node catalogue URLs come last and do need the client's
   * `Authorization` header; check `requiresAuthorization` rather than
   * assuming, or a caller that cannot send one silently 401s on every entry
   * after the first.
   *
   * An expired capability is not re-hosted: every node would refuse it, so a
   * caller holding one has only its own entry (the browser may still have the
   * image cached under it) and then the authenticated URLs.
   *
   * **Candidates on the node that last served artwork successfully lead**, so
   * that a URL stays byte-identical across a pre-emptive endpoint swap and a
   * platform HTTP cache keeps hitting. Feed that back with
   * {@link MediaApi.noteArtworkLoaded}; without it this ordering never
   * learns anything and every swap renames every poster. See
   * `ArtworkHostPreference`.
   *
   * `width` is the width it will be drawn at, in device pixels (layout width
   * times pixel ratio). Every candidate then asks for the smallest size the
   * node lists that covers it. Without a width, or when no listed size covers
   * it, they ask for the original, as a detail view wants.
   */
  artworkUrls(ref: ArtworkRef, width?: number): ArtworkSource[];
  /**
   * Report that an artwork URL loaded, so later candidates prefer its host.
   *
   * **A caller that renders artwork itself must call this**, because the cache
   * that matters is the platform's and this package never sees those bytes: an
   * `<img src>` or a native `Image` fetches and caches on its own, keyed on the
   * whole URL string. Core cannot observe that success and cannot re-key that
   * cache, so the one thing it can do is stop handing out a different URL for
   * the same bytes, and it only knows which URL worked if it is told.
   *
   * Success only. Do not call it for a URL that failed: the preference is
   * meant to follow bytes that actually arrived, and a single artwork 404
   * (artwork placement is deliberately sparse, so a node legitimately may not
   * hold one object) must not move it.
   *
   * Cheap and idempotent; calling it on every load is the intended use.
   */
  noteArtworkLoaded?(url: string): void;
  invalidateArtwork?(ref: ArtworkRef): void;
  mediaProfile?(mediaId: string, signal?: AbortSignal): Promise<CatalogueMediaProfile | undefined>;
}
