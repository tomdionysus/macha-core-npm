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
  ContentUrlOptions,
  CatalogueKind,
  CatalogueMediaProfile,
  CatalogueStatus,
  KeyframeIndex,
  CatalogueItemPatch,
  CatalogueSearchFilter,
  MediaSegment,
} from './CatalogueApi.js';
import { MachaApiError, MachaCatalogueApi } from './MachaCatalogueApi.js';
import {
  CATALOGUE_LISTS_UNSUPPORTED_CODE, STALE_CURSOR_CODE, STALE_SHARD_CODE,
  type CatalogueListApi, type CataloguePage, type CataloguePageQuery, type CatalogueShardItem, type CatalogueShardList,
} from './CatalogueListApi.js';
import type { EndpointRegistry, MachaEndpoint } from '../cluster/EndpointRegistry.js';
import { ClusterEndpointRouter } from '../cluster/endpointRouting.js';
import { noEndpointError } from '../cluster/endpointFailure.js';
import { NO_AUTH, type AuthenticatedFetch } from './SessionManager.js';
import { abortError } from '../errors.js';
import { CONVERSION_UNAVAILABLE_CODE } from './books.js';
import { createClientLogger } from '../diagnostics/ClientLog.js';

const log = createClientLogger('catalogue.cluster');

type EndpointOperation<T> = (api: MachaCatalogueApi, endpoint: MachaEndpoint) => Promise<T>;

interface MediaProfileRequest {
  controller: AbortController;
  consumers: Set<symbol>;
  promise: Promise<CatalogueMediaProfile | undefined>;
  abandonedOrder?: number;
}

/** Preserve a small corpus-building tail without allowing advisory work to occupy every browser connection. */
export const MAX_ABANDONED_MEDIA_PROFILE_REQUESTS = 2;
export const ARTWORK_ENDPOINT_TIMEOUT_MS = 8_000;

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? abortError();
}

/** A refusal that says only that this node cannot convert this file: the walk passes on. */
function passesConversion(error: unknown): error is MachaApiError {
  return error instanceof MachaApiError
    && (error.status === 404 || (error.status === 503 && error.code === CONVERSION_UNAVAILABLE_CODE));
}

/**
 * How much a refusal of a sorted list says, or 0 when it ends the walk. A
 * stale cursor or shard says most, because the caller can start again from
 * it; the others say only that this node is older than the routes or than
 * the cursor.
 */
function listRefusalWeight(error: MachaApiError): number {
  if (error.code === STALE_CURSOR_CODE || error.code === STALE_SHARD_CODE) return 3;
  if (error.code === 'bad_cursor') return 2;
  return error.code === CATALOGUE_LISTS_UNSUPPORTED_CODE ? 1 : 0;
}

/** `shared`, or this caller's abort if that comes first. `shared` itself goes on. */
function untilAborted<T>(shared: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const leave = () => reject(abortReason(signal));
    signal.addEventListener('abort', leave, { once: true });
    shared.then(resolve, reject).finally(() => signal.removeEventListener('abort', leave));
  });
}

/** Safe catalogue reads fail over; mutations deliberately execute once. */
export class ClusterCatalogueApi implements CatalogueApi, CatalogueListApi {
  private readonly apis = new Map<string, MachaCatalogueApi>();
  private readonly mediaProfiles = new Map<string, CatalogueMediaProfile>();
  /** `null` is a container with no byte index, remembered; see `keyframes`. */
  private readonly keyframeIndexes = new Map<string, KeyframeIndex | null>();
  private readonly keyframeRequests = new Map<string, Promise<KeyframeIndex | undefined>>();
  private readonly mediaProfileRequests = new Map<string, MediaProfileRequest>();
  private mediaProfileAbandonmentSequence = 0;

  constructor(
    routerOrRegistry: ClusterEndpointRouter | EndpointRegistry,
    private readonly auth: AuthenticatedFetch = NO_AUTH,
  ) {
    this.router = routerOrRegistry instanceof ClusterEndpointRouter
      ? routerOrRegistry
      : new ClusterEndpointRouter(routerOrRegistry);
  }

  private readonly router: ClusterEndpointRouter;

  status(signal?: AbortSignal): Promise<CatalogueStatus> {
    return this.read(async (api) => {
      const status = await api.status(signal);
      if (!status.ready) {
        throw new MachaApiError(
          status.error || 'Macha catalogue is not ready.',
          503,
          'catalogue_unavailable',
        );
      }
      return status;
    }, signal);
  }

  list(kind?: CatalogueKind, parent?: string, signal?: AbortSignal, filter?: CatalogueReferenceFilter): Promise<CatalogueItem[]> {
    return this.read((api) => api.list(kind, parent, signal, filter), signal);
  }

  page(query: CataloguePageQuery, signal?: AbortSignal): Promise<CataloguePage> {
    return this.readList((api) => api.page(query, signal), signal);
  }

  itemsById(ids: readonly string[], signal?: AbortSignal): Promise<CatalogueItem[]> {
    return this.readList((api) => api.itemsById(ids, signal), signal);
  }

  shards(signal?: AbortSignal): Promise<CatalogueShardList> {
    return this.readList((api) => api.shards(signal), signal);
  }

  shard(id: string, signal?: AbortSignal): Promise<CatalogueShardItem[]> {
    return this.readList((api) => api.shard(id, signal), signal);
  }

  get(id: string, signal?: AbortSignal): Promise<CatalogueItem> {
    return this.read((api) => api.get(id, signal), signal);
  }

  mediaProfile(mediaId: string, signal?: AbortSignal): Promise<CatalogueMediaProfile | undefined> {
    if (!mediaId.startsWith('macha:')) return Promise.resolve(undefined);
    if (signal?.aborted) return Promise.reject(abortReason(signal));
    const cached = this.mediaProfiles.get(mediaId);
    if (cached) return Promise.resolve(cached);
    let request = this.mediaProfileRequests.get(mediaId);
    if (!request) request = this.startMediaProfileRequest(mediaId);
    const consumer = Symbol(mediaId);
    request.consumers.add(consumer);
    request.abandonedOrder = undefined;
    return this.consumeMediaProfile(mediaId, request, consumer, signal);
  }

  search(query: string, limit?: number, signal?: AbortSignal, filter?: CatalogueSearchFilter): Promise<CatalogueItem[]> {
    return this.read((api) => api.search(query, limit, signal, filter), signal);
  }

  /**
   * From the first node that answers for the file. A `404` passes to the next
   * node uncharged: during a rolling upgrade a node older than server 0.97.0
   * has no such route (`not_found`, "endpoint not found"), and its answer hid
   * the segments a newer node had (the Tizen set, 2026-12-02: dunfaire on
   * 0.96.2 three times, macnessa on 0.97.0 answering intro and credits). A
   * media no node has costs one request per node before the same `404`. Any
   * other refusal, such as `422 segments_not_applicable`, ends the search.
   */
  async segments(mediaId: string, signal?: AbortSignal): Promise<MediaSegment[]> {
    let lastMissing: MachaApiError | undefined;
    const segments = await this.router.find(async (endpoint) => {
      try {
        return await this.api(endpoint).segments(mediaId, signal);
      } catch (error) {
        if (error instanceof MachaApiError && error.status === 404) {
          lastMissing = error;
          return undefined;
        }
        throw error;
      }
    }, signal);
    if (segments) return segments;
    throw lastMissing ?? new MachaApiError(`No node has segments for ${mediaId}.`, 404, 'not_found');
  }

  /**
   * The keyframe index, from the first node that has it, cached per media id
   * for the life of this client: it is immutable, and the first request for
   * an older file can take seconds while a node builds it. A node that cannot
   * find or read the file passes to the next; a container with no byte index
   * ends the search, and is remembered as such. Concurrent callers share one
   * request, which goes on for the cache when a caller leaves it.
   */
  keyframes(mediaId: string, signal?: AbortSignal): Promise<KeyframeIndex | undefined> {
    if (signal?.aborted) return Promise.reject(abortReason(signal));
    if (this.keyframeIndexes.has(mediaId)) return Promise.resolve(this.keyframeIndexes.get(mediaId) ?? undefined);
    let request = this.keyframeRequests.get(mediaId);
    if (!request) {
      request = this.router.find((endpoint) => this.api(endpoint).keyframesHere(mediaId)
        .then((found) => (found === null ? { unsupported: true as const } : found)))
        .then((found) => {
          const index = found && !('unsupported' in found) ? found : undefined;
          // Remember a definite answer, not an absence another minute might fill.
          if (found) this.keyframeIndexes.set(mediaId, index ?? null);
          return index;
        })
        .finally(() => this.keyframeRequests.delete(mediaId));
      this.keyframeRequests.set(mediaId, request);
    }
    return signal ? untilAborted(request, signal) : request;
  }

  artwork(id: string, signal?: AbortSignal): Promise<Blob> {
    return this.readArtwork(id, signal);
  }

  /**
   * A file's bytes from the first node that can read it. A node answering
   * `404 not_found` cannot read this file, which says nothing about its
   * health, so the walk passes to the next without charging it, as an
   * artwork miss does. Any other refusal (`bad_media_id`, `bad_range`) is the
   * same answer from every node and ends the walk.
   */
  async content(mediaId: string, options: { range?: ContentRange; signal?: AbortSignal } = {}): Promise<CatalogueContent> {
    let lastMissing: MachaApiError | undefined;
    const content = await this.router.find(async (endpoint) => {
      try {
        return await this.api(endpoint).content(mediaId, options);
      } catch (error) {
        if (error instanceof MachaApiError && error.status === 404) {
          lastMissing = error;
          return undefined;
        }
        throw error;
      }
    }, options.signal);
    if (content) return content;
    throw lastMissing ?? new MachaApiError(`No node can read ${mediaId}.`, 404, 'not_found');
  }

  /** One URL per candidate endpoint, ranked as `artworkUrls` ranks them; see `CatalogueApi.contentUrls`. */
  contentUrls(mediaId: string, options?: ContentUrlOptions): ArtworkSource[] {
    return this.router.registry.candidates().flatMap(({ endpoint, health, ready: retryable, latencyMs }) => {
      const ready = retryable && health.consecutiveFailures === 0;
      return this.api(endpoint).contentUrls(mediaId, options)
        .map((source) => (ready && latencyMs !== undefined ? { ...source, ready, latencyMs } : { ...source, ready }));
    });
  }

  /**
   * Start or join a conversion on the first node that can make it; see
   * `CatalogueApi.convert`. A node with no conversion (`503
   * conversion_unavailable`) or that cannot read the source (`404`) is passed
   * over without being charged: both are facts about this request, not the
   * node's health. The result carries the node's `endpointId`.
   */
  async convert(mediaId: string, format: ConversionFormat, signal?: AbortSignal): Promise<CatalogueConversion> {
    let lastPassed: MachaApiError | undefined;
    const conversion = await this.router.find(async (endpoint) => {
      try {
        return { ...await this.api(endpoint).convert(mediaId, format, signal), endpointId: endpoint.id };
      } catch (error) {
        if (passesConversion(error)) {
          lastPassed = error;
          return undefined;
        }
        throw error;
      }
    }, signal);
    if (conversion) return conversion;
    throw lastPassed ?? new MachaApiError(`No node can convert ${mediaId} to ${format}.`, 503, CONVERSION_UNAVAILABLE_CODE);
  }

  /**
   * From the node in `ref.endpointId`. Without one (a ref kept across a
   * reload, say), the nodes are asked in turn and the one holding it is named
   * in the result.
   */
  conversion(ref: ConversionRef, signal?: AbortSignal): Promise<CatalogueConversion> {
    return this.onConversionNode(ref, signal, async (api, endpoint) => ({ ...await api.conversion(ref, signal), endpointId: endpoint.id }));
  }

  conversionContent(ref: ConversionRef, options: { range?: ContentRange; signal?: AbortSignal } = {}): Promise<CatalogueContent> {
    return this.onConversionNode(ref, options.signal, (api) => api.conversionContent(ref, options));
  }

  /** The named node's URL; without `endpointId`, every candidate's, preferred first. */
  conversionContentUrls(ref: ConversionRef, options?: ContentUrlOptions): ArtworkSource[] {
    if (ref.endpointId !== undefined) {
      const endpoint = this.conversionEndpoint(ref.endpointId);
      return endpoint ? this.api(endpoint).conversionContentUrls(ref, options) : [];
    }
    return this.router.registry.candidates().flatMap(({ endpoint, health, ready: retryable, latencyMs }) => {
      const ready = retryable && health.consecutiveFailures === 0;
      return this.api(endpoint).conversionContentUrls(ref, options)
        .map((source) => (ready && latencyMs !== undefined ? { ...source, ready, latencyMs } : { ...source, ready }));
    });
  }

  async dropConversion(ref: ConversionRef, signal?: AbortSignal): Promise<boolean> {
    if (ref.endpointId === undefined) {
      // Without a node, the first that had one to drop.
      const dropped = await this.router.find(async (endpoint) => ((await this.api(endpoint).dropConversion(ref, signal)) ? true : undefined), signal);
      return dropped ?? false;
    }
    const endpoint = this.conversionEndpoint(ref.endpointId);
    if (!endpoint) return false;
    return this.router.pinned(endpoint, (target) => this.api(target).dropConversion(ref, signal));
  }

  /**
   * Run `operation` on the conversion's node, pinned: another node holds a
   * different conversion or none. A node no longer configured has lost it,
   * which is `404 not_found` as an eviction is. Without a node, walk, passing
   * over the nodes that answer `404`.
   */
  private async onConversionNode<T>(
    ref: ConversionRef,
    signal: AbortSignal | undefined,
    operation: (api: MachaCatalogueApi, endpoint: MachaEndpoint) => Promise<T>,
  ): Promise<T> {
    if (ref.endpointId !== undefined) {
      const endpoint = this.conversionEndpoint(ref.endpointId);
      if (!endpoint) throw new MachaApiError(`The node that converted ${ref.mediaId} is no longer configured.`, 404, 'not_found');
      return this.router.pinned(endpoint, (target) => operation(this.api(target), target));
    }
    let lastMissing: MachaApiError | undefined;
    const found = await this.router.find(async (endpoint) => {
      try {
        return { value: await operation(this.api(endpoint), endpoint) };
      } catch (error) {
        if (error instanceof MachaApiError && error.status === 404) {
          lastMissing = error;
          return undefined;
        }
        throw error;
      }
    }, signal);
    if (found) return found.value;
    throw lastMissing ?? new MachaApiError(`No node holds a ${ref.format} conversion of ${ref.mediaId}.`, 404, 'not_found');
  }

  private conversionEndpoint(endpointId: string): MachaEndpoint | undefined {
    return this.router.registry.snapshot().find((candidate) => candidate.endpoint.id === endpointId)?.endpoint;
  }

  /**
   * One URL per candidate endpoint, preferred node first.
   *
   * Ordered by the same ranking real requests use, so the first entry is the
   * node this client would talk to anyway; the rest are fallbacks a caller
   * walks on a decode or transport failure. Artwork is content-addressed, so
   * any node holding it serves the same bytes.
   */
  artworkUrls(id: string): ArtworkSource[] {
    // `ready` here means "nothing has failed since the last success", not the
    // registry's retry window. That window is 0.5 s after a first failure and
    // 2 s after a second, against a 10 s probe cycle, so a node that has just
    // died reads ready most of the time for its first twenty seconds. Right
    // for when to retry a request; wrong for which host leads every poster.
    return this.router.registry.candidates().flatMap(({ endpoint, health, ready: retryable, latencyMs }) => {
      const ready = retryable && health.consecutiveFailures === 0;
      return this.api(endpoint).artworkUrls(id)
        .map((source) => (ready && latencyMs !== undefined ? { ...source, ready, latencyMs } : { ...source, ready }));
    });
  }

  update(item: CatalogueItem, expectedRevision?: number): Promise<CatalogueItem> {
    return this.write((api) => api.update(item, expectedRevision));
  }

  patch(id: string, fields: CatalogueItemPatch, expectedRevision?: number): Promise<CatalogueItem> {
    return this.write((api) => api.patch(id, fields, expectedRevision));
  }

  clearMetadata(id: string, expectedRevision?: number): Promise<void> {
    return this.write((api) => api.clearMetadata(id, expectedRevision));
  }

  putArtwork(itemId: string, role: string, mimeType: string, data: Blob): Promise<CatalogueArtwork> {
    return this.write((api) => api.putArtwork(itemId, role, mimeType, data));
  }

  private async read<T>(operation: EndpointOperation<T>, signal?: AbortSignal): Promise<T> {
    // The signal reaches the router as well as the operation: it must cancel
    // the walk over remaining candidates, not merely the attempt in flight.
    return this.router.request((endpoint) => operation(this.api(endpoint), endpoint), signal);
  }

  /**
   * From the first node that can answer. During a rolling upgrade one node may
   * predate the routes, or sort by another ICU version than the node that made
   * the cursor; either is passed over uncharged, being no fault of its health.
   */
  private async readList<T>(operation: (api: MachaCatalogueApi) => Promise<T>, signal?: AbortSignal): Promise<T> {
    let refusal: MachaApiError | undefined;
    const found = await this.router.find(async (endpoint) => {
      try {
        return { value: await operation(this.api(endpoint)) };
      } catch (error) {
        const weight = error instanceof MachaApiError ? listRefusalWeight(error) : 0;
        if (weight === 0) throw error;
        if (!refusal || weight > listRefusalWeight(refusal)) refusal = error as MachaApiError;
        return undefined;
      }
    }, signal);
    if (found) return found.value;
    throw refusal ?? noEndpointError(this.router.registry);
  }

  private async readArtwork(id: string, signal?: AbortSignal): Promise<Blob> {
    // Artwork placement is deliberately sparse: a reachable node may not hold
    // this content-addressed object yet. Route through the shared authority
    // rather than reimplementing candidate/health bookkeeping here, so a 404
    // is treated the same "temporary absence" way find() already treats one.
    let lastMissing: MachaApiError | undefined;
    const artwork = await this.router.find(async (endpoint) => {
      try {
        return await this.artworkAttempt(endpoint, id, signal);
      } catch (error) {
        if (error instanceof MachaApiError && error.status === 404) {
          lastMissing = error;
          return undefined;
        }
        throw error;
      }
    }, signal, { advisory: true });
    if (artwork) return artwork;
    throw lastMissing ?? new MachaApiError(`Artwork ${id} is unavailable on every configured node.`, 404, 'artwork_not_found');
  }

  private artworkAttempt(endpoint: MachaEndpoint, id: string, consumerSignal?: AbortSignal): Promise<Blob> {
    const controller = new AbortController();
    return new Promise<Blob>((resolve, reject) => {
      let settled = false;
      const finish = (callback: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        consumerSignal?.removeEventListener('abort', consumerAborted);
        callback();
      };
      const consumerAborted = () => {
        const reason = consumerSignal ? abortReason(consumerSignal) : abortError();
        controller.abort(reason);
        finish(() => reject(reason));
      };
      const timeout = setTimeout(() => {
        const error = new MachaApiError(
          `Artwork request to ${endpoint.baseUrl} exceeded ${ARTWORK_ENDPOINT_TIMEOUT_MS} ms.`,
          504,
          'artwork_timeout',
        );
        controller.abort(error);
        finish(() => reject(error));
      }, ARTWORK_ENDPOINT_TIMEOUT_MS);
      consumerSignal?.addEventListener('abort', consumerAborted, { once: true });
      if (consumerSignal?.aborted) {
        consumerAborted();
        return;
      }
      void this.api(endpoint).artwork(id, controller.signal).then(
        (blob) => finish(() => resolve(blob)),
        (error) => finish(() => reject(error)),
      );
    });
  }

  private async readMediaProfile(mediaId: string, signal: AbortSignal): Promise<CatalogueMediaProfile | undefined> {
    // A temporary negative proves reachability but does not steal API
    // authority; another node may already have the immutable profile.
    return this.router.find((endpoint) => this.api(endpoint).mediaProfile(mediaId, signal), signal, {
      // An absent profile is not a quiet outcome: the chooser falls back to
      // transcoding everything on it. "No node has it yet" is that decision
      // made on a complete answer; "no node has it and one of them was broken"
      // is the same decision made on a partial one, and the two are
      // indistinguishable in the return by design. Said here so a capture can
      // tell them apart.
      onAbsence: (absence) => {
        if (absence.unanimous) {
          log.debug('media-profile-absent', { mediaId, attempted: absence.attempted });
          return;
        }
        log.warn('media-profile-absent-after-failure', {
          mediaId,
          attempted: absence.attempted,
          absent: absence.absent,
          failed: absence.failed,
          detail: 'No node produced an immutable media profile and at least one failed, so playback will be chosen without one.',
        });
      },
    });
  }

  private startMediaProfileRequest(mediaId: string): MediaProfileRequest {
    const controller = new AbortController();
    const request = {} as MediaProfileRequest;
    request.controller = controller;
    request.consumers = new Set();
    request.promise = this.readMediaProfile(mediaId, controller.signal).then((profile) => {
      if (profile) this.mediaProfiles.set(mediaId, profile);
      if (this.mediaProfileRequests.get(mediaId) === request) this.mediaProfileRequests.delete(mediaId);
      return profile;
    }, (error) => {
      if (this.mediaProfileRequests.get(mediaId) === request) this.mediaProfileRequests.delete(mediaId);
      throw error;
    });
    // An intentionally abandoned request may later be evicted and aborted with
    // no remaining consumer promise. Keep that expected rejection observed.
    void request.promise.catch(() => undefined);
    this.mediaProfileRequests.set(mediaId, request);
    return request;
  }

  private consumeMediaProfile(
    mediaId: string,
    request: MediaProfileRequest,
    consumer: symbol,
    signal?: AbortSignal,
  ): Promise<CatalogueMediaProfile | undefined> {
    return new Promise((resolve, reject) => {
      let active = true;
      const finish = () => {
        if (!active) return false;
        active = false;
        signal?.removeEventListener('abort', onAbort);
        request.consumers.delete(consumer);
        return true;
      };
      const onAbort = () => {
        if (!finish()) return;
        this.abandonMediaProfile(mediaId, request);
        reject(signal ? abortReason(signal) : abortError());
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      request.promise.then((profile) => {
        if (!finish()) return;
        resolve(profile);
      }, (error) => {
        if (!finish()) return;
        reject(error);
      });
    });
  }

  private abandonMediaProfile(mediaId: string, request: MediaProfileRequest): void {
    if (request.consumers.size > 0 || this.mediaProfileRequests.get(mediaId) !== request) return;
    request.abandonedOrder = ++this.mediaProfileAbandonmentSequence;
    const abandoned = [...this.mediaProfileRequests.entries()]
      .filter((entry): entry is [string, MediaProfileRequest] => entry[1].consumers.size === 0 && entry[1].abandonedOrder !== undefined)
      .sort((left, right) => left[1].abandonedOrder! - right[1].abandonedOrder!);
    for (const [abandonedMediaId, abandonedRequest] of abandoned.slice(0, -MAX_ABANDONED_MEDIA_PROFILE_REQUESTS)) {
      if (this.mediaProfileRequests.get(abandonedMediaId) === abandonedRequest) {
        this.mediaProfileRequests.delete(abandonedMediaId);
        abandonedRequest.controller.abort(abortError('Profile preparation tail exceeded'));
      }
    }
  }

  private async write<T>(operation: EndpointOperation<T>): Promise<T> {
    return this.router.mutation((endpoint) => operation(this.api(endpoint), endpoint));
  }

  private api(endpoint: MachaEndpoint): MachaCatalogueApi {
    let api = this.apis.get(endpoint.id);
    if (!api) {
      api = new MachaCatalogueApi(endpoint.baseUrl, this.auth);
      this.apis.set(endpoint.id, api);
    }
    return api;
  }
}
