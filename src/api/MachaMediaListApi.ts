import type { CatalogueKind } from './CatalogueApi.js';
import type { CatalogueListApi, CataloguePage, CataloguePageQuery } from './CatalogueListApi.js';
import type { LibraryHome, MediaSummary } from '../types.js';
import { listedSummary } from './mediaMapping.js';

/** `CataloguePage`, of the media model. */
export interface MediaPage extends Omit<CataloguePage, 'items'> {
  items: MediaSummary[];
}

/**
 * Sorted pages of the library as the media model, one request a page. Each
 * item names its album, artist, season, series or authors from what came with
 * it, never from a second list. Order is the server's: do not sort a page.
 */
export class MachaMediaListApi {
  constructor(private readonly lists: CatalogueListApi) {}

  /** One page. Hand it to a `WindowedList`, by `offset`, or to a `PagedList`, by `cursor`. */
  async page(query: CataloguePageQuery, signal?: AbortSignal): Promise<MediaPage> {
    const page = await this.lists.page(query, signal);
    return { ...page, items: page.items.map(listedSummary) };
  }

  /** In the order asked. An id the catalogue does not have is left out. */
  async byId(ids: readonly string[], signal?: AbortSignal): Promise<MediaSummary[]> {
    return (await this.lists.itemsById(ids, signal)).map(listedSummary);
  }

  /** The `limit` newest films, shows and albums, newest first, for the home rails. */
  async newest(limit: number, signal?: AbortSignal): Promise<LibraryHome> {
    const rail = async (kind: CatalogueKind) => (await this.page({ kind, sort: '-added', limit }, signal)).items;
    const [movies, shows, albums] = await Promise.all([rail('movie'), rail('show'), rail('album')]);
    return { movies, shows, albums };
  }
}
