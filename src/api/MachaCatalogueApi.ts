import { DEFAULT_REQUEST_TIMEOUT_MS, envelopeArray, fetchWithTimeout, LIST_BODY_TIMEOUT_MS, mergeRequestHeaders, normalizeBaseUrl, queryString, readJsonBody, readResponseBody } from './httpCompat.js';
import { NO_AUTH, type AuthenticatedFetch } from './SessionManager.js';
import { abortError } from '../errors.js';
import { parseErrorEnvelope } from './errorEnvelope.js';
import { isGatewayConnectionFailure, serverUnreachable } from './serverConnection.js';
import type {
  ArtworkSource,
  ContentRange,
  CatalogueApi,
  CatalogueArtwork,
  CatalogueContent,
  CatalogueConversion,
  CatalogueItem,
  CatalogueReferenceFilter,
  ConversionFormat,
  ConversionRef,
  ConversionStatus,
  CatalogueKind,
  CatalogueMediaProfile,
  CatalogueItemPatch,
  CatalogueSearchFilter,
  CatalogueStatus,
  ContentUrlOptions,
  KeyframeIndex,
  KeyframeStream,
  MediaSegment,
} from './CatalogueApi.js';
import {
  CATALOGUE_LISTS_UNSUPPORTED_CODE, CATALOGUE_SHARD_COUNT, MAX_CATALOGUE_IDS, MAX_CATALOGUE_PAGE, STALE_CURSOR_CODE, STALE_SHARD_CODE,
  type CatalogueListApi, type CataloguePage, type CataloguePageQuery, type CatalogueShardItem, type CatalogueShardList, type CatalogueShardRef,
} from './CatalogueListApi.js';
import { machaHost } from '../runtime/host.js';

/**
 * How many items one answer of a whole list holds. A device parses an answer
 * in one task, which nothing can slice, so the list is read in answers short
 * enough to parse between frames.
 */
export const WHOLE_LIST_PAGE = 200;

/** How often a whole list starts again when its order changes as it is read. */
const MAX_LIST_RESTARTS = 3;

interface ItemEnvelope {
  items: CatalogueItem[];
}

function mediaProfilePending(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value !== 'object') return false;
  const candidate = value as { status?: unknown; error?: unknown; code?: unknown; available?: unknown };
  const marker = [candidate.status, candidate.error, candidate.code]
    .find((entry): entry is string => typeof entry === 'string')
    ?.trim().toLowerCase().replace(/[ -]+/g, '_');
  // `pending` is the node's own 202 while it prepares the profile, since
  // server 0.22. Core missed it and read that answer as an invalid profile,
  // a 502, for as long as the route has existed.
  return marker === 'pending'
    || marker === 'profile_not_available'
    || marker === 'profile_pending'
    || marker === 'not_available_yet'
    || marker === 'profile_not_available_yet'
    || candidate.available === false;
}

export class MachaApiError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly code?: string,
    /** The server's own sentence, for a host that shows it. Never core's text; `message` is for a log. */
    public readonly detail?: string,
  ) {
    super(message);
  }
}

/** The wire index, checked and mapped; see `KeyframeIndex`. */
function keyframeIndexFrom(wire: Record<string, unknown> | undefined, mediaId: string): KeyframeIndex {
  const invalid = () => new MachaApiError('Macha catalogue returned an invalid keyframe index.', 502, 'invalid_keyframe_index');
  if (!wire || typeof wire.schema_version !== 'number' || wire.schema_version < 1 || wire.media_id !== mediaId
    || typeof wire.size_bytes !== 'number' || typeof wire.duration_ms !== 'number' || !Array.isArray(wire.streams)) {
    throw invalid();
  }
  const streams = wire.streams.flatMap((entry): KeyframeStream[] => {
    const stream = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
    if (typeof stream.index !== 'number' || (stream.type !== 'video' && stream.type !== 'audio')) return [];
    const entries = (Array.isArray(stream.entries) ? stream.entries : []).flatMap((pair): Array<readonly [number, number]> => (
      Array.isArray(pair) && typeof pair[0] === 'number' && typeof pair[1] === 'number' ? [[pair[0], pair[1]] as const] : []
    ));
    return [{ index: stream.index, type: stream.type, codec: typeof stream.codec === 'string' ? stream.codec : '', entries }];
  });
  return {
    mediaId,
    container: typeof wire.container === 'string' ? wire.container : '',
    offsets: typeof wire.offsets === 'string' ? wire.offsets : '',
    sizeBytes: wire.size_bytes,
    durationMs: wire.duration_ms,
    streams,
  };
}

/** `Content-Range: bytes <start>-<end>/<total|*>`, or undefined when it does not parse. */
function contentRange(header: string | null): { start: number; end: number; total?: number } | undefined {
  const match = header ? /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(header.trim()) : null;
  if (!match) return undefined;
  return { start: Number(match[1]), end: Number(match[2]), ...(match[3] !== '*' ? { total: Number(match[3]) } : {}) };
}

const CONVERSION_STATUSES: readonly ConversionStatus[] = ['converting', 'ready', 'failed'];

/**
 * A conversion's wire body (`{status, media_id, format, size, mime_type,
 * error_code}`), or undefined when the body is not one; `Retry-After` while
 * it runs, in seconds on the wire.
 */
function conversionFrom(body: unknown, response: Response): CatalogueConversion | undefined {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return undefined;
  const wire = body as Record<string, unknown>;
  const status = wire.status;
  if (typeof status !== 'string' || !CONVERSION_STATUSES.includes(status as ConversionStatus)) return undefined;
  if (typeof wire.media_id !== 'string' || typeof wire.format !== 'string') return undefined;
  const retryAfter = Number(response.headers.get('Retry-After') ?? Number.NaN);
  return {
    mediaId: wire.media_id,
    format: wire.format as ConversionFormat,
    status: status as ConversionStatus,
    size: typeof wire.size === 'number' && Number.isFinite(wire.size) ? wire.size : null,
    mimeType: typeof wire.mime_type === 'string' && wire.mime_type ? wire.mime_type : null,
    errorCode: typeof wire.error_code === 'string' && wire.error_code ? wire.error_code : null,
    ...(status === 'converting' && Number.isFinite(retryAfter) && retryAfter >= 0 ? { retryAfterMs: retryAfter * 1000 } : {}),
  };
}

/** The wire shard list, checked: every shard once, each with an id, or `null` for one that holds nothing. */
function shardListFrom(body: unknown): CatalogueShardList {
  const invalid = () => new MachaApiError('Macha catalogue returned an invalid shard list.', 502, 'invalid_response');
  const wire = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  if (typeof wire.root !== 'string' || !Array.isArray(wire.shards) || !Array.isArray(wire.articles)) throw invalid();
  const shards = wire.shards.map((entry): CatalogueShardRef => {
    const { index, id } = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= CATALOGUE_SHARD_COUNT
      || (id !== null && (typeof id !== 'string' || id.length === 0))) throw invalid();
    return { index, id };
  });
  if (shards.length !== CATALOGUE_SHARD_COUNT || new Set(shards.map(({ index }) => index)).size !== CATALOGUE_SHARD_COUNT) throw invalid();
  return { root: wire.root, shards, articles: wire.articles.filter((word): word is string => typeof word === 'string' && word.length > 0) };
}

/** A node older than sorted lists ignores what it does not know and answers its plain list. */
function listsUnsupported(): MachaApiError {
  return new MachaApiError('This Macha node is too old to sort or page the catalogue.', 501, CATALOGUE_LISTS_UNSUPPORTED_CODE);
}

/**
 * Whether a sorted list, a read by id or a shard was refused because every
 * node asked is older than those routes. Fall back to the plain lists then;
 * any other failure is a real one.
 */
export function isCatalogueListsUnsupported(error: unknown): boolean {
  return error instanceof MachaApiError && error.code === CATALOGUE_LISTS_UNSUPPORTED_CODE;
}

/** A shard route's refusal. A node older than the route answers a plain 404. */
function shardRefusal(error: unknown): unknown {
  return error instanceof MachaApiError && error.status === 404 && error.code !== STALE_SHARD_CODE ? listsUnsupported() : error;
}

export class MachaCatalogueApi implements CatalogueApi, CatalogueListApi {
  private readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly auth: AuthenticatedFetch = NO_AUTH,
  ) {
    this.baseUrl = normalizeBaseUrl(baseUrl);
  }

  status(signal?: AbortSignal): Promise<CatalogueStatus> {
    return this.getJson('/api/v1/catalogue/status', signal);
  }

  async list(kind?: CatalogueKind, parent?: string, signal?: AbortSignal, filter: CatalogueReferenceFilter = {}): Promise<CatalogueItem[]> {
    if (parent === undefined && filter.author === undefined && filter.series === undefined) return this.wholeList(kind, signal);
    const query = queryString([['type', kind], ['parent', parent], ['author', filter.author], ['series', filter.series]]);
    const suffix = query ? `?${query}` : '';
    const response = await this.getJson<ItemEnvelope>(`/api/v1/catalogue/items${suffix}`, signal);
    return this.items(response).map((item) => this.withAbsoluteArtworkUrls(item));
  }

  /**
   * Every item of a kind, a page at a time, in the node's order: by title
   * from server 0.98.0, by id before. All from this node: a page that fails
   * fails the list, and the next node starts it again. A node that ignores
   * `limit` answers everything at once, with no cursor.
   */
  private async wholeList(kind: CatalogueKind | undefined, signal: AbortSignal | undefined): Promise<CatalogueItem[]> {
    for (let restarts = 0; ; restarts += 1) {
      try {
        return await this.readWholeList(kind, signal);
      } catch (error) {
        const stale = error instanceof MachaApiError && error.code === STALE_CURSOR_CODE;
        if (!stale || restarts >= MAX_LIST_RESTARTS) throw error;
      }
    }
  }

  private async readWholeList(kind: CatalogueKind | undefined, signal: AbortSignal | undefined): Promise<CatalogueItem[]> {
    // By id: an item given a new title can come again on a later page.
    const items = new Map<string, CatalogueItem>();
    const followed = new Set<string>();
    let cursor: string | undefined;
    for (;;) {
      const params = queryString([['type', kind], ['limit', String(WHOLE_LIST_PAGE)], ['cursor', cursor]]);
      const response = await this.getJson<ItemEnvelope & { next_cursor?: unknown }>(`/api/v1/catalogue/items?${params}`, signal);
      for (const item of this.items(response)) items.set(item.id, this.withAbsoluteArtworkUrls(item));
      const next = response.next_cursor;
      if (typeof next !== 'string' || !next) return [...items.values()];
      if (followed.has(next)) throw new MachaApiError('Macha catalogue returned the same list cursor twice.', 502, 'invalid_response');
      followed.add(next);
      cursor = next;
      if (signal?.aborted) throw signal.reason ?? abortError();
    }
  }

  async page(query: CataloguePageQuery, signal?: AbortSignal): Promise<CataloguePage> {
    const params = queryString([
      ['type', query.kind], ['parent', query.parent], ['author', query.author], ['series', query.series],
      ['sort', query.sort], ['title_prefix', query.titlePrefix], ['title_from', query.titleFrom],
      ['limit', String(Math.min(query.limit, MAX_CATALOGUE_PAGE))], ['cursor', query.cursor],
      ['offset', query.offset === undefined ? undefined : String(query.offset)],
    ]);
    const response = await this.getJson<ItemEnvelope & { total?: unknown; offset?: unknown; root?: unknown; next_cursor?: unknown }>(`/api/v1/catalogue/items?${params}`, signal);
    const items = this.items(response).map((item) => this.withAbsoluteArtworkUrls(item));
    const { total, offset, root, next_cursor: next } = response;
    if (typeof total !== 'number' || typeof offset !== 'number' || typeof root !== 'string') throw listsUnsupported();
    return { items, total, offset, root, ...(typeof next === 'string' && next ? { nextCursor: next } : {}) };
  }

  async itemsById(ids: readonly string[], signal?: AbortSignal): Promise<CatalogueItem[]> {
    const items: CatalogueItem[] = [];
    for (let start = 0; start < ids.length; start += MAX_CATALOGUE_IDS) {
      const batch = ids.slice(start, start + MAX_CATALOGUE_IDS);
      // The limit is for a node older than 0.98.0, which ignores the ids: it
      // answers this many items, not its whole catalogue, and is found out
      // below. The server refuses a smaller one, and anything else beside ids.
      const params = queryString([...batch.map((id) => ['ids', id] as const), ['limit', String(batch.length)]]);
      const answered = this.items(await this.getJson<ItemEnvelope>(`/api/v1/catalogue/items?${params}`, signal));
      const asked = new Set(batch);
      if (answered.some(({ id }) => !asked.has(id))) throw listsUnsupported();
      items.push(...answered.map((item) => this.withAbsoluteArtworkUrls(item)));
    }
    return items;
  }

  async shards(signal?: AbortSignal): Promise<CatalogueShardList> {
    return shardListFrom(await this.getJson<unknown>('/api/v1/catalogue/shards', signal).catch((error: unknown) => { throw shardRefusal(error); }));
  }

  async shard(id: string, signal?: AbortSignal): Promise<CatalogueShardItem[]> {
    return this.items(await this.getJson<unknown>(`/api/v1/catalogue/shards/${encodeURIComponent(id)}`, signal)
      .catch((error: unknown) => { throw shardRefusal(error); }));
  }

  async get(id: string, signal?: AbortSignal): Promise<CatalogueItem> {
    return this.withAbsoluteArtworkUrls(await this.getJson(`/api/v1/catalogue/items/${encodeURIComponent(id)}`, signal));
  }

  async mediaProfile(mediaId: string, signal?: AbortSignal): Promise<CatalogueMediaProfile | undefined> {
    // Mutable path identities are deliberately ineligible for profile caching.
    if (!mediaId.startsWith('macha:')) return undefined;
    try {
      const profile = await this.request<CatalogueMediaProfile | undefined | Record<string, unknown>>(
        `/api/v1/catalogue/media/${encodeURIComponent(mediaId)}/profile`,
        { method: 'GET', signal },
      );
      if (profile === undefined || mediaProfilePending(profile)) return undefined;
      // Accept any schema the server declares from 1 upward. The profile
      // schema grows additively (2 added colour transfer, level and the
      // Dolby Vision fields to the same stream objects), so pinning an exact
      // version means every server upgrade silently disables opportunistic
      // player preparation on every client, with a 502 nobody sees. Fields
      // the core does not know about are ignored; fields it expects and does
      // not find already read as absent.
      const schemaVersion = profile.schema_version;
      if (typeof schemaVersion !== 'number' || schemaVersion < 1
        || profile.media_id !== mediaId || !Array.isArray(profile.streams)) {
        throw new MachaApiError('Macha catalogue returned an invalid immutable media profile.', 502, 'invalid_media_profile');
      }
      return profile as unknown as CatalogueMediaProfile;
    } catch (error) {
      // `profile_not_available` is the new contract. A generic 404 is also a
      // temporary absence while older nodes without this route remain in a
      // mixed-version endpoint set.
      if (error instanceof MachaApiError && error.status === 404) return undefined;
      throw error;
    }
  }

  /**
   * This node's keyframe index for a file: `undefined` when it cannot give
   * one here (not found, or the file could not be read, which another node
   * may manage), `null` when no node can (`keyframes_not_supported`, a fact
   * about the container).
   */
  async keyframesHere(mediaId: string, signal?: AbortSignal): Promise<KeyframeIndex | null | undefined> {
    if (!mediaId.startsWith('macha:')) return null;
    try {
      const wire = await this.request<Record<string, unknown> | undefined>(
        `/api/v1/catalogue/media/${encodeURIComponent(mediaId)}/keyframes`,
        { method: 'GET', signal },
      );
      return keyframeIndexFrom(wire, mediaId);
    } catch (error) {
      if (error instanceof MachaApiError) {
        if (error.code === 'keyframes_not_supported' || error.code === 'bad_media_id') return null;
        if (error.status === 404 || error.code === 'keyframes_failed') return undefined;
      }
      throw error;
    }
  }

  async keyframes(mediaId: string, signal?: AbortSignal): Promise<KeyframeIndex | undefined> {
    return (await this.keyframesHere(mediaId, signal)) ?? undefined;
  }

  async update(item: CatalogueItem, expectedRevision = item.revision): Promise<CatalogueItem> {
    return this.withAbsoluteArtworkUrls(await this.request(`/api/v1/catalogue/items/${encodeURIComponent(item.id)}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'If-Match': `"rev-${expectedRevision}"`,
      },
      body: JSON.stringify(item),
    }));
  }

  async patch(id: string, fields: CatalogueItemPatch, expectedRevision?: number): Promise<CatalogueItem> {
    return this.withAbsoluteArtworkUrls(await this.request(`/api/v1/catalogue/items/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        ...(expectedRevision !== undefined ? { 'If-Match': `"rev-${expectedRevision}"` } : {}),
      },
      body: JSON.stringify(fields),
    }));
  }

  clearMetadata(id: string, expectedRevision?: number): Promise<void> {
    return this.request(`/api/v1/catalogue/items/${encodeURIComponent(id)}/metadata`, {
      method: 'DELETE',
      headers: expectedRevision === undefined ? undefined : {
        'If-Match': `"rev-${expectedRevision}"`,
      },
    });
  }

  /**
   * This node's copy of a file's bytes; see `CatalogueApi.content`. A
   * `404 not_found` means this node cannot read it, which another may.
   */
  content(mediaId: string, options: { range?: ContentRange; signal?: AbortSignal } = {}): Promise<CatalogueContent> {
    return this.readContent(this.contentPath(mediaId), mediaId, options);
  }

  /** This node's conversion; see `CatalogueApi.convert`. `endpointId` is the cluster's to set. */
  async convert(mediaId: string, format: ConversionFormat, signal?: AbortSignal): Promise<CatalogueConversion> {
    return this.fetch(this.conversionPath(mediaId, format), 'application/json', { method: 'PUT', ...(signal ? { signal } : {}) }, async (response) => {
      // A conversion that failed at once answers 422 with the conversion itself,
      // where every other 422 (`not_a_book`) carries an error envelope.
      if (!response.ok && response.status !== 422) await this.throwResponseError(response);
      const { body, wasJson } = await readResponseBody(response);
      const conversion = conversionFrom(body, response);
      if (conversion) return conversion;
      if (response.ok) throw new MachaApiError('Macha catalogue answered a conversion with a body that is not one.', 502, 'invalid_response');
      if (isGatewayConnectionFailure(response, wasJson)) throw serverUnreachable();
      const parsed = parseErrorEnvelope(body, `${response.status} ${response.statusText}`);
      throw new MachaApiError(`Macha catalogue request failed: ${parsed.message}`, response.status, parsed.code, parsed.detail);
    });
  }

  async conversion(ref: ConversionRef, signal?: AbortSignal): Promise<CatalogueConversion> {
    return this.fetch(this.conversionPath(ref.mediaId, ref.format), 'application/json', { method: 'GET', ...(signal ? { signal } : {}) }, async (response) => {
      if (!response.ok) await this.throwResponseError(response);
      const conversion = conversionFrom((await readResponseBody(response)).body, response);
      if (!conversion) throw new MachaApiError('Macha catalogue answered a conversion with a body that is not one.', 502, 'invalid_response');
      return conversion;
    });
  }

  conversionContent(ref: ConversionRef, options: { range?: ContentRange; signal?: AbortSignal } = {}): Promise<CatalogueContent> {
    return this.readContent(`${this.conversionPath(ref.mediaId, ref.format)}/content`, ref.mediaId, options);
  }

  conversionContentUrls(ref: ConversionRef, options: ContentUrlOptions = {}): ArtworkSource[] {
    const path = `${this.conversionPath(ref.mediaId, ref.format)}/content${options.download ? '?download=1' : ''}`;
    return [{ url: `${this.baseUrl}${path}`, requiresAuthorization: true }];
  }

  async dropConversion(ref: ConversionRef, signal?: AbortSignal): Promise<boolean> {
    try {
      await this.request<void>(this.conversionPath(ref.mediaId, ref.format), { method: 'DELETE', ...(signal ? { signal } : {}) });
      return true;
    } catch (error) {
      if (error instanceof MachaApiError && error.status === 404) return false;
      throw error;
    }
  }

  private conversionPath(mediaId: string, format: ConversionFormat): string {
    return `/api/v1/catalogue/media/${encodeURIComponent(mediaId)}/conversions/${encodeURIComponent(format)}`;
  }

  private async readContent(path: string, mediaId: string, options: { range?: ContentRange; signal?: AbortSignal }): Promise<CatalogueContent> {
    const { range, signal } = options;
    const headers: Record<string, string> = range ? { Range: `bytes=${range.start}-${range.end ?? ''}` } : {};
    const init: RequestInit = { method: 'GET', headers, ...(signal ? { signal } : {}) };
    return this.fetch(path, '*/*', init, async (response) => {
      if (!response.ok) await this.throwResponseError(response);
      const body = await response.blob();
      const contentType = response.headers.get('Content-Type') || body.type || 'application/octet-stream';
      const served = response.status === 206 ? contentRange(response.headers.get('Content-Range')) : undefined;
      const length = Number(response.headers.get('Content-Length'));
      const totalBytes = served?.total ?? (response.status === 200 ? (Number.isFinite(length) && length > 0 ? length : body.size) : undefined);
      return {
        mediaId,
        body,
        contentType,
        ...(totalBytes !== undefined ? { totalBytes } : {}),
        ...(served ? { range: { start: served.start, end: served.end } } : {}),
      };
    }, null);
  }

  /** This node's content URL. One entry: a node API speaks for one node. */
  contentUrls(mediaId: string, options: ContentUrlOptions = {}): ArtworkSource[] {
    return [{ url: `${this.baseUrl}${this.contentPath(mediaId, options)}`, requiresAuthorization: true }];
  }

  private contentPath(mediaId: string, options: ContentUrlOptions = {}): string {
    return `/api/v1/catalogue/media/${encodeURIComponent(mediaId)}/content${options.download ? '?download=1' : ''}`;
  }

  /** This node's URL for the artwork. One entry: a node API speaks for one node. */
  artworkUrls(id: string): ArtworkSource[] {
    return [{ url: `${this.baseUrl}/api/v1/catalogue/artwork/${encodeURIComponent(id)}`, requiresAuthorization: true }];
  }

  async search(query: string, limit = 50, signal?: AbortSignal, filter: CatalogueSearchFilter = {}): Promise<CatalogueItem[]> {
    const params = queryString([
      ['q', query], ['limit', String(limit)],
      ...(filter.kinds ?? []).map((kind): [string, string] => ['kind', kind]),
      ['parent', filter.parent],
      ['author', filter.author],
      ['series', filter.series],
    ]);
    const response = await this.getJson<ItemEnvelope>(`/api/v1/catalogue/search?${params}`, signal);
    return this.items(response).map((item) => this.withAbsoluteArtworkUrls(item));
  }

  async segments(mediaId: string, signal?: AbortSignal): Promise<MediaSegment[]> {
    const response = await this.request<unknown>(
      `/api/v1/catalogue/media/${encodeURIComponent(mediaId)}/segments`,
      { method: 'GET', signal, cache: 'no-store' },
    );
    const entries = envelopeArray<unknown>(response, 'segments', (message) => new MachaApiError(message, 502, 'invalid_response'));
    // An entry without a kind or a finite span is dropped rather than failing
    // the list: one malformed segment should not cost the viewer the others.
    return entries.flatMap((entry): MediaSegment[] => {
      const item = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
      const { kind, start_ms: startMs, end_ms: endMs, source } = item;
      if (typeof kind !== 'string' || typeof startMs !== 'number' || typeof endMs !== 'number') return [];
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return [];
      return [{ kind, start_ms: startMs, end_ms: endMs, source: typeof source === 'string' ? source : 'chapter' }];
    });
  }

  async putArtwork(itemId: string, role: string, mimeType: string, data: Blob): Promise<CatalogueArtwork> {
    const params = queryString([['role', role], ['mime', mimeType]]);
    return this.withAbsoluteArtworkUrl(await this.request(`/api/v1/catalogue/items/${encodeURIComponent(itemId)}/artwork?${params}`, {
      method: 'POST',
      headers: { 'Content-Type': mimeType },
      body: data,
    }));
  }

  async artwork(id: string, signal?: AbortSignal): Promise<Blob> {
    const init: RequestInit = signal ? { method: 'GET', signal } : { method: 'GET' };
    return this.fetch(`/api/v1/catalogue/artwork/${encodeURIComponent(id)}`, 'image/*', init, async (response) => {
      if (!response.ok) await this.throwResponseError(response);
      const blob = await response.blob();
      const contentType = blob.type || response.headers.get('Content-Type') || '';
      if (blob.size === 0) throw new Error(`Macha catalogue returned empty artwork for ${id}.`);
      if (contentType && !contentType.toLowerCase().startsWith('image/')) {
        throw new Error(`Macha catalogue returned non-image artwork for ${id} (${contentType}).`);
      }
      return blob;
    }, null);
  }

  /**
   * A signed artwork capability URL arrives as a bare path, meaningful only
   * relative to the node that issued it. Absolutizing it here, the same
   * place MachaPlaybackResolver absolutizes stream/subtitle URLs, means
   * every higher layer (ClusterCatalogueApi across nodes, MachaMediaApi,
   * `<img src>`) can treat it as already correct, never rediscovering which
   * node it came from. Left relative, the browser would resolve it against
   * the client application's own origin instead.
   */
  private resolveArtworkUrl(path: string): string {
    if (/^https?:\/\//i.test(path)) return path;
    if (this.baseUrl) return `${this.baseUrl}${path.startsWith('/') ? '' : '/'}${path}`;
    // No configured node base: the same-origin deployment, where the client
    // is served by the node that issued this path. A host with no origin at
    // all (React Native) never reaches here, because it always talks to an
    // explicit endpoint, and if it somehow did, a relative artwork URL would
    // fail later, somewhere with no evidence of why.
    const origin = machaHost().origin;
    if (origin) return new URL(path, origin).toString();
    throw new Error(`Cannot absolutize the artwork URL "${path}": no node base URL and no host origin.`);
  }

  private withAbsoluteArtworkUrl(artwork: CatalogueArtwork): CatalogueArtwork {
    return artwork.url ? { ...artwork, url: this.resolveArtworkUrl(artwork.url) } : artwork;
  }

  private withAbsoluteArtworkUrls(item: CatalogueItem): CatalogueItem {
    return {
      ...item,
      artwork: item.artwork.map((entry) => this.withAbsoluteArtworkUrl(entry)),
      effective_artwork: item.effective_artwork?.map((entry) => this.withAbsoluteArtworkUrl(entry)),
    };
  }

  private items(response: unknown): CatalogueItem[] {
    return envelopeArray<CatalogueItem>(response, 'items', (message) => (
      new MachaApiError(message, 502, 'invalid_response')
    ));
  }

  private getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
    return this.request(path, { method: 'GET', signal });
  }

  private request<T>(path: string, init: RequestInit): Promise<T> {
    return this.fetch(path, 'application/json', init, (response) => this.answer<T>(response));
  }

  private async answer<T>(response: Response): Promise<T> {
    if (!response.ok) await this.throwResponseError(response);
    if (response.status === 204) return undefined as T;
    try {
      return await readJsonBody<T>(response);
    } catch (error) {
      // `202 Accepted` with Retry-After may intentionally have no body while
      // the immutable profile is being generated.
      if (response.status === 202) return undefined as T;
      // A 200 that is not JSON at all (a captive portal or a proxy answering
      // with HTML) used to surface as a raw `SyntaxError`, which carries no
      // status, so the router read it as non-retryable and "Unexpected token
      // <" reached the viewer with no failover attempted.
      if (error instanceof SyntaxError) {
        throw new MachaApiError('Macha catalogue answered with a body that is not JSON.', 502, 'invalid_response');
      }
      throw error;
    }
  }

  private fetch<T>(
    path: string,
    accept: string,
    init: RequestInit,
    read: (response: Response) => Promise<T>,
    bodyTimeoutMs: number | null = LIST_BODY_TIMEOUT_MS,
  ): Promise<T> {
    const headers = mergeRequestHeaders(init.headers, { Accept: accept });
    return fetchWithTimeout(
      (url, requestInit) => this.auth.fetch(url, requestInit),
      `${this.baseUrl}${path}`,
      { ...init, headers },
      DEFAULT_REQUEST_TIMEOUT_MS,
      read,
      bodyTimeoutMs,
    );
  }

  private async throwResponseError(response: Response): Promise<never> {
    const { body, wasJson } = await readResponseBody(response);
    if (isGatewayConnectionFailure(response, wasJson)) throw serverUnreachable();
    const parsed = parseErrorEnvelope(body, `${response.status} ${response.statusText}`);
    throw new MachaApiError(`Macha catalogue request failed: ${parsed.message}`, response.status, parsed.code, parsed.detail);
  }
}
