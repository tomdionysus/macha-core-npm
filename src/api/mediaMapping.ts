import type { ArtworkSize, CatalogueArtwork, CatalogueItem } from './CatalogueApi.js';
import { availabilityMembers } from './availability.js';
import type {
  Artwork, ArtworkRef, BookContext, Episode, MediaSummary, MusicHierarchyContext, SeasonSummary,
} from '../types.js';

/** The catalogue's wire items as the media model: pure, and shared by `MachaMediaApi` and `MachaMediaListApi`. */

/** What naming a parent takes: a whole item has it, and so does an ancestor or a reference. */
type Named = Pick<CatalogueItem, 'id' | 'kind' | 'title'>;

function optionalNumber(value: number | null): number | undefined {
  return value ?? undefined;
}

/**
 * The single producer of episodes. The wire item carries only its season's
 * `parent_id`, so the series/season ancestry that Continue Watching cards
 * and the player heading render is resolved here, never by callers.
 */
export function episodeSummary(item: CatalogueItem, season: Named & { season_number?: number | null }, show: Named): Episode {
  const seasonNumber = season.season_number ?? 0;
  return {
    ...mediaSummary(item),
    kind: 'episode',
    seasonNumber: item.season_number ?? seasonNumber,
    episodeNumber: item.episode_number ?? 0,
    playbackContext: {
      series: { id: show.id, title: show.title },
      season: { id: season.id, title: season.title, seasonNumber },
    },
  };
}

export function searchHit(item: CatalogueItem, known: ReadonlyMap<string, CatalogueItem>): MediaSummary {
  const parent = item.parent_id ? known.get(item.parent_id) : undefined;
  if (item.kind === 'episode' && parent?.kind === 'season') {
    const show = parent.parent_id ? known.get(parent.parent_id) : undefined;
    if (show?.kind !== 'show') return mediaSummary(item);
    return episodeSummary(item, parent, show);
  }
  if (item.kind === 'season' && parent?.kind === 'show') return seasonOfShow(item, parent);
  if (item.kind === 'album') return albumSummary(item, known);
  if (item.kind === 'track') return trackSummary(item, known);
  if (item.kind === 'book') return bookSummary(item, known);
  return mediaSummary(item);
}

/** An item from a sorted page, naming its parents from the `ancestors` and `references` it came with. */
export function listedSummary(item: CatalogueItem): MediaSummary {
  const above = (kind: CatalogueItem['kind']) => item.ancestors?.find((ancestor) => ancestor.kind === kind);
  const show = above('show');
  if (item.kind === 'episode') {
    const season = above('season');
    if (!season || !show) return mediaSummary(item);
    // An ancestor carries no season number; the episode's own is the same one.
    return episodeSummary(item, { ...season, season_number: item.season_number }, show);
  }
  if (item.kind === 'season') return show ? seasonOfShow(item, show) : mediaSummary(item);
  if (item.kind === 'book') return bookSummary(item, new Map((item.references ?? []).map((entry) => [entry.id, entry])));
  const artist = above('artist');
  if (item.kind === 'album') return artist ? { ...mediaSummary(item), musicContext: musicContext(item, artist) } : mediaSummary(item);
  if (item.kind === 'track') {
    const album = above('album');
    if (!album) return mediaSummary(item);
    // Without artwork of its own, a track's effective artwork is its album's.
    const inherited = item.artwork.length === 0 ? mapArtwork(item.effective_artwork ?? []) : undefined;
    return {
      ...mediaSummary(item),
      musicContext: {
        album: { id: album.id, title: album.title, year: optionalNumber(album.year ?? null) },
        artist: artist ? { id: artist.id, title: artist.title } : undefined,
        artwork: inherited?.poster ?? inherited?.thumbnail,
      },
    };
  }
  return mediaSummary(item);
}

function seasonOfShow(item: CatalogueItem, show: Named): SeasonSummary {
  const season = seasonSummary(item, show.id);
  return {
    ...season,
    playbackContext: {
      series: { id: show.id, title: show.title },
      season: { id: season.id, title: season.title, seasonNumber: season.seasonNumber },
    },
  };
}

/** A book with its `bookContext`, naming each author and series `known` holds. */
export function bookSummary(item: CatalogueItem, known: ReadonlyMap<string, Named>): MediaSummary {
  const name = (id: string, kind: 'author' | 'series') => {
    const found = known.get(id);
    return found?.kind === kind ? { title: found.title } : {};
  };
  const text = (value: string | null | undefined) => (value ? { value } : undefined);
  const language = text(item.language);
  const publisher = text(item.publisher);
  const published = text(item.published);
  const isbn13 = text(item.external_ids.isbn13);
  const bookContext: BookContext = {
    authors: (item.author_ids ?? []).map((id) => ({ id, ...name(id, 'author') })),
    series: (item.series ?? []).map((entry) => ({
      id: entry.series_id,
      ...name(entry.series_id, 'series'),
      index: typeof entry.index === 'number' && Number.isFinite(entry.index) ? entry.index : null,
    })),
    ...(language ? { language: language.value } : {}),
    ...(publisher ? { publisher: publisher.value } : {}),
    ...(published ? { published: published.value } : {}),
    ...(isbn13 ? { isbn13: isbn13.value } : {}),
  };
  return { ...mediaSummary(item), bookContext };
}

/** An album naming its artist, where the artist is known. */
export function albumSummary(item: CatalogueItem, known: ReadonlyMap<string, CatalogueItem>): MediaSummary {
  const artist = item.parent_id ? known.get(item.parent_id) : undefined;
  if (artist?.kind !== 'artist') return mediaSummary(item);
  return { ...mediaSummary(item), musicContext: musicContext(item, artist) };
}

/** `contexts` holds each album's context by id, for tracks mapped together to share. */
export function trackSummary(
  item: CatalogueItem,
  known: ReadonlyMap<string, CatalogueItem>,
  contexts = new Map<string, MusicHierarchyContext>(),
): MediaSummary {
  const album = item.parent_id ? known.get(item.parent_id) : undefined;
  if (album?.kind !== 'album') return mediaSummary(item);
  let context = contexts.get(album.id);
  if (!context) {
    const artist = album.parent_id ? known.get(album.parent_id) : undefined;
    context = musicContext(album, artist?.kind === 'artist' ? artist : undefined);
    contexts.set(album.id, context);
  }
  return { ...mediaSummary(item), musicContext: context };
}

/** The album's own poster, for a track that carries no artwork of its own. */
export function musicContext(album: CatalogueItem, artist: Named | undefined): MusicHierarchyContext {
  const artwork = mapArtwork(album.effective_artwork ?? album.artwork);
  return {
    album: { id: album.id, title: album.title, year: optionalNumber(album.year) },
    artist: artist ? { id: artist.id, title: artist.title } : undefined,
    artwork: artwork?.poster ?? artwork?.thumbnail,
  };
}

export function seasonSummary(item: CatalogueItem, showId: string): SeasonSummary {
  const media = mediaSummary(item);
  const seasonNumber = item.season_number ?? 0;
  return {
    ...media,
    kind: 'season',
    showId,
    seasonNumber,
    title: item.title,
  };
}

export function mediaSummary(item: CatalogueItem): MediaSummary {
  return {
    id: item.id,
    kind: item.kind,
    title: item.title,
    ...(item.sort_title && item.sort_title !== item.title ? { sortTitle: item.sort_title } : {}),
    year: optionalNumber(item.year),
    synopsis: item.synopsis || undefined,
    artwork: mapArtwork(item.effective_artwork ?? item.artwork),
    parentId: item.parent_id ?? undefined,
    seasonNumber: optionalNumber(item.season_number),
    episodeNumber: optionalNumber(item.episode_number),
    discNumber: optionalNumber(item.disc_number),
    trackNumber: optionalNumber(item.track_number),
    mediaIds: [...item.media_ids],
    catalogueUpdatedNs: item.updated_ns,
    ...(item.added_ns === undefined ? {} : { catalogueAddedNs: item.added_ns }),
    // Placeholder until Macha exposes a full date from the metadata provider.
    releaseDate: undefined,
    ...availabilityOf(item),
  };
}

export function availabilityOf(item: CatalogueItem): Pick<MediaSummary, 'availability' | 'availabilityMembers'> {
  const members = availabilityMembers(item.availability_members);
  return {
    ...(typeof item.availability === 'string' && item.availability ? { availability: item.availability } : {}),
    ...(members ? { availabilityMembers: members } : {}),
  };
}

function isPixels(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/** What an entry says of its sizes, each part only when it is there and usable. */
function artworkSizes(item: CatalogueArtwork): Pick<ArtworkRef, 'width' | 'height' | 'sizes'> {
  const listed: unknown = item.sizes;
  const sizes = Array.isArray(listed)
    ? (listed as Array<Partial<ArtworkSize> | null>).flatMap((size) => (isPixels(size?.width) && isPixels(size.height) ? [{ width: size.width, height: size.height }] : []))
    : [];
  return {
    ...(isPixels(item.width) ? { width: item.width } : {}),
    ...(isPixels(item.height) ? { height: item.height } : {}),
    ...(sizes.length > 0 ? { sizes } : {}),
  };
}

export function mapArtwork(items: CatalogueArtwork[]): Artwork | undefined {
  if (items.length === 0) return undefined;
  const byRole = (roles: string[]): ArtworkRef | undefined => {
    const item = items.find((candidate) => roles.includes(candidate.role));
    return item ? { id: item.id, mimeType: item.mime_type, url: item.url, ...artworkSizes(item) } : undefined;
  };
  const result: Artwork = {
    poster: byRole(['poster', 'cover']),
    backdrop: byRole(['backdrop', 'background', 'fanart']),
    thumbnail: byRole(['still', 'thumbnail', 'thumb']),
  };
  return result.poster || result.backdrop || result.thumbnail ? result : undefined;
}
