import { afterEach, describe, expect, it, vi } from 'vitest';
import { bootstrapEndpoints, EndpointRegistry } from '../cluster/EndpointRegistry.js';
import { ARTWORK_ENDPOINT_TIMEOUT_MS, ClusterCatalogueApi, MAX_ABANDONED_MEDIA_PROFILE_REQUESTS } from './ClusterCatalogueApi.js';
import { clearClientDiagnostics, clientDiagnosticsSnapshot, configureClientDiagnostics } from '../diagnostics/ClientLog.js';

function response(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('ClusterCatalogueApi', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps a failed node marked down for artwork after its short retry cooldown has passed', () => {
    // The registry's first cooldown is 0.5 s against a 10 s probe cycle, so a
    // node that has just died reads retryable most of the time. Artwork must
    // not lead with it until it has answered again.
    let now = 1_000;
    const registry = new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b']), () => now);
    registry.recordLatency('http://b', 3);
    registry.recordFailure('http://b');
    now += 5_000;
    expect(registry.candidates().find((candidate) => candidate.endpoint.id === 'http://b')?.ready).toBe(true);
    const b = new ClusterCatalogueApi(registry).artworkUrls('sha').find((source) => source.url.startsWith('http://b'));
    expect(b?.ready).toBe(false);
    expect(b?.latencyMs).toBeUndefined();

    registry.recordSuccess('http://b');
    expect(new ClusterCatalogueApi(registry).artworkUrls('sha').find((source) => source.url.startsWith('http://b'))?.ready).toBe(true);
  });

  it("carries each ready node's measured round trip on its artwork URLs, and none for a node cooling off", () => {
    const registry = new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b', 'http://c']));
    registry.recordLatency('http://a', 90);
    registry.recordLatency('http://b', 3);
    registry.recordLatency('http://c', 1);
    registry.recordFailure('http://c');
    const byHost = Object.fromEntries(new ClusterCatalogueApi(registry).artworkUrls('sha')
      .map((source) => [source.url.split('/api/')[0], source.latencyMs]));
    expect(byHost).toEqual({ 'http://a': 90, 'http://b': 3, 'http://c': undefined });
    const ready = Object.fromEntries(new ClusterCatalogueApi(registry).artworkUrls('sha')
      .map((source) => [source.url.split('/api/')[0], source.ready]));
    expect(ready).toEqual({ 'http://a': true, 'http://b': true, 'http://c': false });
  });

  it('asks the next node for segments when one predates the route, without charging it', async () => {
    // A rolling upgrade (the Tizen set, 2026-12-02): a 0.96.2 node answered
    // "endpoint not found" and hid the intro and credits a 0.97.0 node had.
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ error: { code: 'not_found', message: 'endpoint not found' } }, 404))
      .mockResolvedValueOnce(response({ status: 'ok', media_id: 'macha:abc', segments: [
        { kind: 'intro', start_ms: 1_000, end_ms: 61_000, source: 'chapter' },
      ] }));
    vi.stubGlobal('fetch', fetchMock);
    const registry = new EndpointRegistry(bootstrapEndpoints(['http://old', 'http://new']));
    const failures = vi.spyOn(registry, 'recordFailure');

    await expect(new ClusterCatalogueApi(registry).segments('macha:abc')).resolves.toEqual([
      { kind: 'intro', start_ms: 1_000, end_ms: 61_000, source: 'chapter' },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(failures).not.toHaveBeenCalled();
  });

  it("ends the segments search on a book's refusal, and answers a 404 when no node has the file", async () => {
    const refused = vi.fn().mockResolvedValue(response({ error: { code: 'segments_not_applicable' } }, 422));
    vi.stubGlobal('fetch', refused);
    const two = () => new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b']));
    await expect(new ClusterCatalogueApi(two()).segments('macha:book')).rejects.toMatchObject({ status: 422, code: 'segments_not_applicable' });
    expect(refused).toHaveBeenCalledTimes(1);

    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => response({ error: { code: 'not_found' } }, 404)));
    await expect(new ClusterCatalogueApi(two()).segments('macha:gone')).rejects.toMatchObject({ status: 404 });
  });

  it('retries a safe read on the next bootstrap endpoint and makes it sticky', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('node A unreachable'))
      .mockResolvedValue(response({ items: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const registry = new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b']));
    const api = new ClusterCatalogueApi(registry);

    await expect(api.list('movie')).resolves.toEqual([]);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'http://a/api/v1/catalogue/items?type=movie&limit=200',
      'http://b/api/v1/catalogue/items?type=movie&limit=200',
    ]);

    fetchMock.mockClear();
    fetchMock.mockResolvedValue(response({ items: [] }));
    await api.list('movie');
    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://b/api/v1/catalogue/items?type=movie&limit=200');
  });

  it('absolutizes a signed artwork capability URL against whichever node actually served it', async () => {
    const itemWithArtwork = {
      id: 'movie:one', kind: 'movie', title: 'Movie', sort_title: 'Movie', synopsis: '',
      parent_id: null, year: null, season_number: null, episode_number: null, disc_number: null,
      track_number: null, aliases: [], external_ids: {}, media_ids: [], revision: 1, updated_ns: 0,
      artwork: [{ role: 'poster', id: 'sig-1', mime_type: 'image/jpeg', url: '/api/v1/catalogue/artwork/sig-1?sig=abc' }],
    };
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('node A unreachable'))
      .mockResolvedValue(response({ items: [itemWithArtwork] }));
    vi.stubGlobal('fetch', fetchMock);
    const registry = new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b']));
    const api = new ClusterCatalogueApi(registry);

    const [result] = await api.list('movie');

    // Node A failed and node B actually served this response: the relative
    // capability URL must resolve against node B, not node A or the client's
    // own origin, regardless of which node ends up authoritative next.
    expect(result.artwork[0].url).toBe('http://b/api/v1/catalogue/artwork/sig-1?sig=abc');
  });

  it('does not make a nominally successful but unready catalogue authoritative', async () => {
    const unavailable = {
      enabled: true, ready: false, metadata_generation: 0, root: null, items: 0,
      artwork_objects: 0, local_artwork_objects: 0, last_sync_unix_ms: 0,
      error: 'divergent metadata heads have no known common ancestor',
    };
    const ready = { ...unavailable, ready: true, error: null };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response(unavailable))
      .mockResolvedValueOnce(response(ready));
    vi.stubGlobal('fetch', fetchMock);
    const registry = new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b']));

    await expect(new ClusterCatalogueApi(registry).status()).resolves.toEqual(ready);
    expect(registry.candidates()[0]?.endpoint.id).toBe('http://b');
  });

  it('does not replay a mutation whose outcome is uncertain', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('connection lost after send'));
    vi.stubGlobal('fetch', fetchMock);
    const registry = new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b']));
    const api = new ClusterCatalogueApi(registry);

    await expect(api.clearMetadata('movie:one')).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('finds immutable artwork on another node after a healthy local 404 without changing API authority', async () => {
    const poster = new Blob(['poster'], { type: 'image/jpeg' });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ error: 'artwork_not_found', message: 'not local' }, 404))
      .mockResolvedValueOnce(new Response(poster, { status: 200, headers: { 'Content-Type': 'image/jpeg' } }));
    vi.stubGlobal('fetch', fetchMock);
    const registry = new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b']));
    registry.recordSuccess('http://a');
    const api = new ClusterCatalogueApi(registry);

    await expect(api.artwork('poster-id')).resolves.toEqual(poster);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'http://a/api/v1/catalogue/artwork/poster-id',
      'http://b/api/v1/catalogue/artwork/poster-id',
    ]);
    expect(registry.candidates()[0]?.endpoint.id).toBe('http://a');
    expect(registry.snapshot().find((entry) => entry.endpoint.id === 'http://a')?.health.consecutiveFailures).toBe(0);
  });

  it('abandons a hung artwork endpoint and continues on another node even when fetch ignores abort', async () => {
    vi.useFakeTimers();
    try {
      const poster = new Blob(['poster'], { type: 'image/jpeg' });
      let firstSignal: AbortSignal | undefined;
      const fetchMock = vi.fn()
        .mockImplementationOnce((_url: string, init?: RequestInit) => {
          firstSignal = init?.signal ?? undefined;
          return new Promise<Response>(() => undefined);
        })
        .mockResolvedValueOnce(new Response(poster, { status: 200, headers: { 'Content-Type': 'image/jpeg' } }));
      vi.stubGlobal('fetch', fetchMock);
      const registry = new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b']));
      const api = new ClusterCatalogueApi(registry);

      const request = api.artwork('poster-id');
      await vi.advanceTimersByTimeAsync(ARTWORK_ENDPOINT_TIMEOUT_MS);

      await expect(request).resolves.toEqual(poster);
      expect(firstSignal?.aborted).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(registry.snapshot().find((entry) => entry.endpoint.id === 'http://a')?.health.consecutiveFailures).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('falls through temporary profile absence, coalesces requests and caches only the immutable positive', async () => {
    const profile = { schema_version: 1, media_id: 'macha:abc', format: 'mp4', duration_ms: 60_000, bitrate: 1_000, streams: [] };
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ error: 'profile_not_available', message: 'pending' }, 404))
      .mockImplementationOnce(async () => {
        await pending;
        return response(profile);
      });
    vi.stubGlobal('fetch', fetchMock);
    const api = new ClusterCatalogueApi(new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b'])));

    const first = api.mediaProfile('macha:abc');
    const coalesced = api.mediaProfile('macha:abc');
    release();
    await expect(Promise.all([first, coalesced])).resolves.toEqual([profile, profile]);
    await expect(api.mediaProfile('macha:abc')).resolves.toEqual(profile);
    await expect(api.mediaProfile('path:/movie.mp4')).resolves.toBeUndefined();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'http://a/api/v1/catalogue/media/macha%3Aabc/profile',
      'http://b/api/v1/catalogue/media/macha%3Aabc/profile',
    ]);
  });

  it('does not negatively cache a temporarily unavailable immutable profile', async () => {
    const unavailable = { error: 'profile_not_available', message: 'pending' };
    const fetchMock = vi.fn().mockResolvedValue(response(unavailable, 404));
    vi.stubGlobal('fetch', fetchMock);
    const api = new ClusterCatalogueApi(new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b'])));

    await expect(api.mediaProfile('macha:pending')).resolves.toBeUndefined();
    await expect(api.mediaProfile('macha:pending')).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('separates a profile nobody has from a profile nobody could answer for', async () => {
    // Both walks answer `undefined`, and the chooser transcodes everything on
    // it either way, but one of those is a complete answer and the other is a
    // partial one, and the return cannot tell them apart by design.
    clearClientDiagnostics();
    configureClientDiagnostics({ level: 'debug', console: false, maxEntries: 100 });
    const unavailable = { error: 'profile_not_available', message: 'pending' };
    const bothAbsent = vi.fn().mockResolvedValue(response(unavailable, 404));
    vi.stubGlobal('fetch', bothAbsent);

    await expect(new ClusterCatalogueApi(new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b'])))
      .mediaProfile('macha:one')).resolves.toBeUndefined();

    expect(clientDiagnosticsSnapshot().map((entry) => entry.event)).toContain('media-profile-absent');
    expect(clientDiagnosticsSnapshot().map((entry) => entry.event)).not.toContain('media-profile-absent-after-failure');

    clearClientDiagnostics();
    const oneBroken = vi.fn()
      .mockResolvedValueOnce(response(unavailable, 404))
      .mockRejectedValueOnce(new TypeError('node B unreachable'));
    vi.stubGlobal('fetch', oneBroken);

    await expect(new ClusterCatalogueApi(new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b'])))
      .mediaProfile('macha:two')).resolves.toBeUndefined();

    expect(clientDiagnosticsSnapshot().find((entry) => entry.event === 'media-profile-absent-after-failure'))
      .toMatchObject({ level: 'warn', data: { absent: ['http://a'], failed: ['http://b'] } });
  });

  it('accepts profile_pending when other profile endpoints are unreachable', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ error: 'profile_pending', message: 'pending' }, 202))
      .mockRejectedValueOnce(new TypeError('other node unreachable'));
    vi.stubGlobal('fetch', fetchMock);
    const api = new ClusterCatalogueApi(new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b'])));

    await expect(api.mediaProfile('macha:pending')).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('lets an abandoned profile finish and caches its immutable result', async () => {
    const profile = { schema_version: 1, media_id: 'macha:corpus', format: 'mp4', duration_ms: 60_000, bitrate: 1_000, streams: [] };
    let complete!: (response: Response) => void;
    let requestSignal: AbortSignal | undefined;
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      requestSignal = init?.signal ?? undefined;
      return new Promise<Response>((resolve, reject) => {
        complete = resolve;
        requestSignal?.addEventListener('abort', () => reject(requestSignal?.reason), { once: true });
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const api = new ClusterCatalogueApi(new EndpointRegistry(bootstrapEndpoints(['http://a'])));
    const consumer = new AbortController();
    const result = api.mediaProfile('macha:corpus', consumer.signal);
    const abandoned = expect(result).rejects.toMatchObject({ name: 'AbortError' });

    consumer.abort(new DOMException('left detail', 'AbortError'));
    await abandoned;
    expect(requestSignal?.aborted).toBe(false);

    complete(response(profile));
    await vi.waitFor(async () => {
      await expect(api.mediaProfile('macha:corpus')).resolves.toEqual(profile);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  it('aborts the oldest abandoned profile when the bounded corpus tail is full', async () => {
    const requestSignals: AbortSignal[] = [];
    const completions: Array<(response: Response) => void> = [];
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
      const signal = init?.signal;
      if (signal) {
        requestSignals.push(signal);
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      }
      completions.push(resolve);
    }));
    vi.stubGlobal('fetch', fetchMock);
    const registry = new EndpointRegistry(bootstrapEndpoints(['http://a']));
    const api = new ClusterCatalogueApi(registry);

    for (let index = 0; index <= MAX_ABANDONED_MEDIA_PROFILE_REQUESTS; index += 1) {
      const consumer = new AbortController();
      const result = api.mediaProfile(`macha:${index}`, consumer.signal);
      const abandoned = expect(result).rejects.toMatchObject({ name: 'AbortError' });
      consumer.abort(new DOMException('left detail', 'AbortError'));
      await abandoned;
    }

    expect(requestSignals).toHaveLength(MAX_ABANDONED_MEDIA_PROFILE_REQUESTS + 1);
    expect(requestSignals[0]?.aborted).toBe(true);
    expect(requestSignals.slice(1).every((signal) => !signal.aborted)).toBe(true);
    await vi.waitFor(() => expect(registry.candidates()[0]?.health.consecutiveFailures).toBe(0));
    for (const complete of completions.slice(1)) {
      complete(response({ error: 'profile_pending', message: 'pending' }, 202));
    }
  });
});

describe('keyframe indexes (server 0.68.0)', () => {
  afterEach(() => vi.unstubAllGlobals());
  const wire = {
    status: 'ok', schema_version: 1, media_id: 'macha:k', container: 'mp4', offsets: 'sample', size_bytes: 1000, duration_ms: 100_000,
    streams: [
      { index: 0, type: 'video', codec: 'hevc', entries: [[0, 48], [2002, 400]] },
      { index: 1, type: 'audio', codec: 'aac', entries: [[0, 40]] },
      { index: 2, type: 'subtitle', codec: 'subrip', entries: [] },
    ],
  };
  const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  it('maps the index, and asks the next node when one cannot find or read the file', async () => {
    const fetchMock = vi.fn(async (url: string) => (url.startsWith('http://a')
      ? answer({ error: 'keyframes_failed', message: 'read failed' }, 422)
      : answer(wire)));
    vi.stubGlobal('fetch', fetchMock);
    const api = new ClusterCatalogueApi(new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b'])));
    const index = await api.keyframes('macha:k');
    expect(index).toEqual({
      mediaId: 'macha:k', container: 'mp4', offsets: 'sample', sizeBytes: 1000, durationMs: 100_000,
      streams: [
        { index: 0, type: 'video', codec: 'hevc', entries: [[0, 48], [2002, 400]] },
        { index: 1, type: 'audio', codec: 'aac', entries: [[0, 40]] },
      ],
    });
    // Immutable: the second ask is answered from memory.
    const calls = fetchMock.mock.calls.length;
    expect(await api.keyframes('macha:k')).toEqual(index);
    expect(fetchMock.mock.calls.length).toBe(calls);
  });

  it('stops at a container with no byte index, and remembers it', async () => {
    const fetchMock = vi.fn(async () => answer({ error: 'keyframes_not_supported', message: 'no index' }, 422));
    vi.stubGlobal('fetch', fetchMock);
    const api = new ClusterCatalogueApi(new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b'])));
    expect(await api.keyframes('macha:avi')).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await api.keyframes('macha:avi')).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('shares one request among concurrent callers', async () => {
    const fetchMock = vi.fn(async () => answer(wire));
    vi.stubGlobal('fetch', fetchMock);
    const api = new ClusterCatalogueApi(new EndpointRegistry(bootstrapEndpoints(['http://a'])));
    const [first, second] = await Promise.all([api.keyframes('macha:k'), api.keyframes('macha:k')]);
    expect(first).toEqual(second);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('file content (server 0.92.0)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks the next node when one cannot read the file, without charging it', async () => {
    const fetchMock = vi.fn(async (url: string) => (url.startsWith('http://a')
      ? response({ error: { code: 'not_found', message: 'cannot read' } }, 404)
      : new Response('book', { status: 200, headers: { 'Content-Type': 'application/epub+zip' } })));
    vi.stubGlobal('fetch', fetchMock);
    const registry = new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b']));
    const content = await new ClusterCatalogueApi(registry).content('macha:book');
    expect(await content.body.text()).toBe('book');
    expect(registry.candidates().find((candidate) => candidate.endpoint.id === 'http://a')?.health.consecutiveFailures).toBe(0);
  });

  it('stops at a refusal every node would repeat', async () => {
    const fetchMock = vi.fn(async () => response({ error: { code: 'bad_range', message: 'no' } }, 416));
    vi.stubGlobal('fetch', fetchMock);
    const api = new ClusterCatalogueApi(new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b'])));
    await expect(api.content('macha:book', { range: { start: 1e9 } })).rejects.toMatchObject({ code: 'bad_range' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('says not_found when no node can read it', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response({ error: { code: 'not_found', message: 'cannot read' } }, 404)));
    const api = new ClusterCatalogueApi(new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b'])));
    await expect(api.content('macha:book')).rejects.toMatchObject({ status: 404, code: 'not_found' });
  });

  it('names the content URL on every candidate node', () => {
    const api = new ClusterCatalogueApi(new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b'])));
    expect(api.contentUrls('macha:book').map((source) => [source.url, source.requiresAuthorization])).toEqual([
      ['http://a/api/v1/catalogue/media/macha%3Abook/content', true],
      ['http://b/api/v1/catalogue/media/macha%3Abook/content', true],
    ]);
  });
});

describe('ClusterCatalogueApi book conversion (server 0.92.1)', () => {
  afterEach(() => vi.unstubAllGlobals());

  const converting = { status: 'converting', media_id: 'macha:book', format: 'epub', size: null, mime_type: null, error_code: null };
  const ready = { ...converting, status: 'ready', size: 10, mime_type: 'application/epub+zip' };
  const unavailable = () => response({ error: { code: 'conversion_unavailable', message: 'off', scope: 'node' } }, 503);

  it('starts on the first node that converts, without charging one that has none, and names the node', async () => {
    const fetchMock = vi.fn(async (url: string) => (url.startsWith('http://a') ? unavailable() : response(converting, 202)));
    vi.stubGlobal('fetch', fetchMock);
    const registry = new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b']));

    const conversion = await new ClusterCatalogueApi(registry).convert('macha:book', 'epub');

    expect(conversion).toMatchObject({ status: 'converting', endpointId: 'http://b' });
    expect(registry.candidates().find((candidate) => candidate.endpoint.id === 'http://a')?.health.consecutiveFailures).toBe(0);
  });

  it('says conversion_unavailable when no node converts', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => unavailable()));
    const api = new ClusterCatalogueApi(new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b'])));
    await expect(api.convert('macha:book', 'epub')).rejects.toMatchObject({ status: 503, code: 'conversion_unavailable' });
  });

  it('stops at a refusal every node would repeat', async () => {
    const fetchMock = vi.fn(async () => response({ error: { code: 'same_format', message: 'already' } }, 400));
    vi.stubGlobal('fetch', fetchMock);
    const api = new ClusterCatalogueApi(new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b'])));
    await expect(api.convert('macha:book', 'epub')).rejects.toMatchObject({ code: 'same_format' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('polls, reads and drops on the node that started it, not the preferred one', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith('http://a')) throw new Error('must not ask a');
      if (init?.method === 'DELETE') return new Response(null, { status: 204 });
      if (url.endsWith('/content')) return new Response('PK', { status: 200 });
      return response(ready);
    });
    vi.stubGlobal('fetch', fetchMock);
    const api = new ClusterCatalogueApi(new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b'])));
    const ref = { mediaId: 'macha:book', format: 'epub' as const, endpointId: 'http://b' };

    expect(await api.conversion(ref)).toMatchObject({ status: 'ready', endpointId: 'http://b' });
    expect(await (await api.conversionContent(ref)).body.text()).toBe('PK');
    expect(api.conversionContentUrls(ref).map((source) => source.url)).toEqual([
      'http://b/api/v1/catalogue/media/macha%3Abook/conversions/epub/content',
    ]);
    expect(await api.dropConversion(ref)).toBe(true);
  });

  it('says not_found for a node no longer configured', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response(ready)));
    const api = new ClusterCatalogueApi(new EndpointRegistry(bootstrapEndpoints(['http://a'])));
    await expect(api.conversion({ mediaId: 'macha:book', format: 'epub', endpointId: 'http://gone' }))
      .rejects.toMatchObject({ status: 404, code: 'not_found' });
  });

  it('finds the node holding one when the ref names none', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url.startsWith('http://a')
      ? response({ error: { code: 'not_found', message: 'none here' } }, 404)
      : response(ready))));
    const api = new ClusterCatalogueApi(new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b'])));
    expect(await api.conversion({ mediaId: 'macha:book', format: 'epub' })).toMatchObject({ endpointId: 'http://b' });
  });
});

describe('a caller that leaves a shared keyframe read', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is let go at once, while the read goes on for the others and the cache', async () => {
    let answer!: (response: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; }));
    vi.stubGlobal('fetch', fetchMock);
    const api = new ClusterCatalogueApi(new EndpointRegistry(bootstrapEndpoints(['http://a'])));
    const controller = new AbortController();
    const leaves = api.keyframes('macha:one', controller.signal);
    const stays = api.keyframes('macha:one');
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    controller.abort();
    const left = await Promise.race([
      leaves.then(() => 'answered', (error: Error) => error.name),
      new Promise((resolve) => { setTimeout(() => resolve('still waiting'), 50); }),
    ]);
    expect(left).toBe('AbortError');

    answer(new Response(JSON.stringify({ schema_version: 1, media_id: 'macha:one', size_bytes: 10, duration_ms: 5, streams: [] }), { status: 200 }));
    await expect(stays).resolves.toMatchObject({ mediaId: 'macha:one', sizeBytes: 10 });
    await expect(api.keyframes('macha:one')).resolves.toMatchObject({ mediaId: 'macha:one' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
