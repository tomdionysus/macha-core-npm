import { afterEach, describe, expect, it, vi } from 'vitest';
import { FAILED_FILES_PRESENT_CODE, type IngestFileErrorCode } from './AcquisitionApi.js';
import { acquisitionError, clearFailedFiles, MachaAcquisitionApi, torrentHeldBy } from './MachaAcquisitionApi.js';
import { endpointFailure, playbackFailureCode } from '../cluster/endpointFailure.js';
import { fixedBearerToken } from './SessionManager.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('MachaAcquisitionApi', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('loads the acquisition snapshot from the four server endpoints', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ enabled: true, staging: { path: '/stage', limit_bytes: 100, disk_bytes: 10, reserved_bytes: 5, accounted_bytes: 15 } }))
      .mockResolvedValueOnce(jsonResponse({ enabled: true, build_available: true, search_enabled: false }))
      .mockResolvedValueOnce(jsonResponse({ jobs: [] }))
      .mockResolvedValueOnce(jsonResponse({ jobs: [] }));
    vi.stubGlobal('fetch', fetchMock);

    const api = new MachaAcquisitionApi('http://macha:8080/', fixedBearerToken('secret'));
    const snapshot = await api.snapshot();

    expect(snapshot.ingestStatus.enabled).toBe(true);
    expect(snapshot.torrentStatus.build_available).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://macha:8080/api/v1/ingest/status');
    const options = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(options.headers).toMatchObject({ Authorization: 'Bearer secret', Accept: 'application/json' });
  });

  it("carries a failed placement's reason and code, from server 0.56.0", async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({
      status: 'placement_failed',
      error: { code: 'placement_failed', message: 'node did not accept the torrent', reason: 'node_refused' },
    }, 409)));
    await expect(new MachaAcquisitionApi('http://macha:8080').submitMagnet('magnet:?xt=urn:btih:abc'))
      .rejects.toMatchObject({ status: 409, code: 'placement_failed', reason: 'node_refused', detail: 'node did not accept the torrent' });
  });

  it("reads 0.56.0 job envelopes with the new status key and each job's error_code", async () => {
    const job = { id: 'j1', error: 'no media found', error_code: 'no_supported_media' };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ status: 'ok', enabled: true, staging: { path: '/stage', limit_bytes: 100, disk_bytes: 10, reserved_bytes: 5, accounted_bytes: 15 } }))
      .mockResolvedValueOnce(jsonResponse({ status: 'ok', enabled: true, build_available: true, search_enabled: false }))
      .mockResolvedValueOnce(jsonResponse({ status: 'ok', jobs: [job] }))
      .mockResolvedValueOnce(jsonResponse({ status: 'ok', jobs: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const snapshot = await new MachaAcquisitionApi('http://macha:8080').snapshot();
    expect(snapshot.ingestJobs[0]?.error_code).toBe('no_supported_media');
  });

  it('says which array a job envelope is missing rather than failing at .map', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ enabled: true, staging: { path: '/stage', limit_bytes: 100, disk_bytes: 10, reserved_bytes: 5, accounted_bytes: 15 } }))
      .mockResolvedValueOnce(jsonResponse({ enabled: true, build_available: true, search_enabled: false }))
      .mockResolvedValueOnce(jsonResponse({ items: [] }))
      .mockResolvedValueOnce(jsonResponse({ jobs: [] }));
    vi.stubGlobal('fetch', fetchMock);

    const error = await new MachaAcquisitionApi('http://node.test').snapshot().catch((caught: unknown) => caught);

    expect(error).toMatchObject({ status: 502, code: 'invalid_response' });
    expect((error as Error).message).toContain('jobs');
  });

  it("submits a path and leaves clearing's source rule to the server", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ id: 'ingest-1' }, 202));
    vi.stubGlobal('fetch', fetchMock);

    const api = new MachaAcquisitionApi('');
    await expect(api.submitPath('/media/usb/Movies')).resolves.toEqual({ id: 'ingest-1', nodeId: null });

    expect(fetchMock).toHaveBeenCalledWith('/api/v1/ingest/jobs', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ path: '/media/usb/Movies' }),
    }));
  });

  it('submits magnets and maps controls to the server job actions', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ id: 'torrent-1' }, 202))
      .mockResolvedValueOnce(jsonResponse({ id: 'torrent-1', state: 'paused' }))
      .mockResolvedValueOnce(jsonResponse({ id: 'torrent-1', state: 'queued' }))
      .mockResolvedValueOnce(jsonResponse({ id: 'torrent-1', state: 'importing' }))
      .mockResolvedValueOnce(jsonResponse({ id: 'torrent-1', state: 'cancelled' }))
      .mockResolvedValueOnce(jsonResponse({ cleared: true }))
      .mockResolvedValueOnce(jsonResponse({ cleared: true }));
    vi.stubGlobal('fetch', fetchMock);

    const api = new MachaAcquisitionApi('');
    await api.submitMagnet('magnet:?xt=urn:btih:abc');
    await api.pauseTorrent('torrent-1');
    await api.resumeTorrent('torrent-1');
    await api.retryTorrent('torrent-1');
    await api.cancelTorrent('torrent-1');
    await api.clearTorrent('torrent-1');
    await api.clearIngest('ingest-1');

    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      '/api/v1/torrents/jobs',
      '/api/v1/torrents/jobs/torrent-1/pause',
      '/api/v1/torrents/jobs/torrent-1/resume',
      '/api/v1/torrents/jobs/torrent-1/retry',
      '/api/v1/torrents/jobs/torrent-1/cancel',
      '/api/v1/torrents/jobs/torrent-1/clear',
      '/api/v1/ingest/jobs/ingest-1/clear',
    ]);
  });
});

describe('a clear that asks first (server 0.97.0)', () => {
  afterEach(() => vi.unstubAllGlobals());

  const refusal = {
    status: 'failed_files_present',
    error: { code: 'failed_files_present', message: 'clearing would delete files that failed to import' },
    failed_files: [
      { index: 2, source_path: 'Show/S01E03.mkv', error_code: 'size_mismatch', error: 'size changed' },
      { source_path: 'no index' },
      { index: 5, source_path: 'Show/S01E06.mkv', error_code: null, error: null },
    ],
  };

  it('lists the failed files, through the cluster wrapping too', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(refusal, 409)));
    const error = await new MachaAcquisitionApi('http://node.test').clearTorrent('t-1').catch((e: unknown) => e);
    const expected = [
      { index: 2, source_path: 'Show/S01E03.mkv', error_code: 'size_mismatch', error: 'size changed' },
      { index: 5, source_path: 'Show/S01E06.mkv', error_code: null, error: null },
    ];

    expect(error).toMatchObject({ status: 409, code: FAILED_FILES_PRESENT_CODE });
    expect(clearFailedFiles(error)).toEqual(expected);
    expect(clearFailedFiles(endpointFailure('fi-1', 'http://node.test', error))).toEqual(expected);
  });

  it('reads no failed files from any other refusal', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ ...refusal, error: { code: 'invalid_state', message: 'no' } }, 409)));
    const error = await new MachaAcquisitionApi('http://node.test').clearIngest('i-1').catch((e: unknown) => e);
    expect(clearFailedFiles(error)).toBeUndefined();
  });

  it("sends the person's answer as the body, and no body without one", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse({ cleared: true }));
    vi.stubGlobal('fetch', fetchMock);
    const api = new MachaAcquisitionApi('');

    await api.clearTorrent('t-1');
    await api.clearTorrent('t-1', { source: 'keep' });
    await api.clearIngest('i-1', { source: 'delete' });

    const bodies = fetchMock.mock.calls.map((call) => (call[1] as RequestInit).body);
    expect(bodies).toEqual([undefined, JSON.stringify({ source: 'keep' }), JSON.stringify({ source: 'delete' })]);
    expect((fetchMock.mock.calls[1]?.[1] as RequestInit).headers).toMatchObject({ 'Content-Type': 'application/json' });
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      '/api/v1/torrents/jobs/t-1/clear',
      '/api/v1/torrents/jobs/t-1/clear',
      '/api/v1/ingest/jobs/i-1/clear',
    ]);
  });
});

describe('a torrent a job already holds (server 0.63.0)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('carries the holding job and its node, through the cluster wrapping too', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({
      status: 'torrent_already_added',
      error: { code: 'torrent_already_added', message: 'job j-7 already holds this torrent' },
      id: 'j-7', node_id: 'gbni-1',
    }, 409)));
    const error = await new MachaAcquisitionApi('http://node.test', fixedBearerToken('t')).submitMagnet('magnet:?xt=urn:btih:abc').catch((e: unknown) => e);
    expect(torrentHeldBy(error)).toEqual({ id: 'j-7', nodeId: 'gbni-1' });
    const wrapped = endpointFailure('fi-1', 'http://node.test', error);
    expect(playbackFailureCode(wrapped)).toBe('torrent_already_added');
    expect(acquisitionError(wrapped)).toMatchObject({ status: 409, code: 'torrent_already_added' });
    expect(torrentHeldBy(wrapped)).toEqual({ id: 'j-7', nodeId: 'gbni-1' });
  });

  it('reads no holder from any other refusal', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ error: { code: 'placement_failed', message: 'no', reason: 'add_failed' }, id: 'x' }, 409)));
    const error = await new MachaAcquisitionApi('http://node.test', fixedBearerToken('t')).submitMagnet('magnet:?').catch((e: unknown) => e);
    expect(torrentHeldBy(error)).toBeUndefined();
    // The reason of any refusal, found behind the router's wrapping.
    expect(acquisitionError(endpointFailure('fi-1', 'http://node.test', error))?.reason).toBe('add_failed');
  });
});

describe('cluster torrents (server 0.64.0)', () => {
  afterEach(() => vi.unstubAllGlobals());
  const job = { id: 't-1', name: 'x', info_hash: 'ab', phase: 'awaiting_node', state: 'awaiting_node', desired: 'active', desired_applied: false, node_id: null, pinned_node_id: 'gbni-1', bytes_total: null, bytes_completed: null, download_rate: null, upload_rate: null, uploaded_total: null, peers: null, seeds: null, eta_seconds: null, progress: null, live_as_of_unix_ms: null, ingest_job_id: null, created_unix_ms: 1, updated_unix_ms: 1, error: null };

  it('adds with a pin and a removal delay, and answers with the job', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ status: 'ok', id: 't-1', info_hash: 'ab', node_id: 'gbni-1', job }, 202));
    vi.stubGlobal('fetch', fetchMock);
    const result = await new MachaAcquisitionApi('').submitMagnet('magnet:?', { nodeId: 'gbni-1', removeAfterMs: 0 });
    expect(JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body))).toEqual({ magnet: 'magnet:?', node_id: 'gbni-1', remove_after_ms: 0 });
    expect(result).toMatchObject({ id: 't-1', infoHash: 'ab', pinnedNodeId: 'gbni-1', job: { phase: 'awaiting_node' } });
  });

  it('leaves the pin and the delay to the cluster when not given', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ id: 't-1', node_id: null }, 202));
    vi.stubGlobal('fetch', fetchMock);
    const result = await new MachaAcquisitionApi('').submitMagnet('magnet:?');
    expect(JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body))).toEqual({ magnet: 'magnet:?' });
    expect(result).toEqual({ id: 't-1', infoHash: null, pinnedNodeId: null });
  });

  it('updates the removal delay or the pin with a PATCH', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(job));
    vi.stubGlobal('fetch', fetchMock);
    await new MachaAcquisitionApi('').updateTorrent('t-1', { removeAfterMs: null, nodeId: null });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/torrents/jobs/t-1');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({ remove_after_ms: null, node_id: null });
  });

  it('lists the torrent-capable nodes with the cluster default', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({
      status: 'ok', refresh_interval_ms: 5000, default_remove_after_ms: null,
      nodes: [{ node_id: 'gbni-1', host: 'gbni-1', local: false, reachable: false, as_of_unix_ms: null, max_active: 3, active_jobs: 0, accepting: false, not_accepting_reason: 'unreachable', staging: { limit_bytes: 1, disk_bytes: 1, reserved_bytes: 0, free_bytes: 1 } }],
    })));
    const nodes = await new MachaAcquisitionApi('').torrentNodes();
    expect(nodes).toMatchObject({ refreshIntervalMs: 5000, defaultRemoveAfterMs: null, nodes: [{ node_id: 'gbni-1', accepting: false, not_accepting_reason: 'unreachable' }] });
  });

  it("carries the lists' sources and refresh interval on the snapshot", async () => {
    const sources = [{ node_id: 'fi-1', local: true, reachable: true, as_of_unix_ms: 5 }, { node_id: 'gbni-1', local: false, reachable: false, as_of_unix_ms: null }];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/status')) return jsonResponse({});
      return jsonResponse({ jobs: url.includes('torrents') ? [job] : [], sources, refresh_interval_ms: 5000 });
    }));
    const snapshot = await new MachaAcquisitionApi('').snapshot();
    expect(snapshot).toMatchObject({ refreshIntervalMs: 5000, torrentSources: sources, ingestSources: sources, torrentJobs: [{ id: 't-1', node_id: null }] });
  });
});

describe('a node with no namespace yet (server 0.88.0)', () => {
  // `metadata_unavailable` no longer means every node's metadata is
  // unwritable: only that this node is still joining.
  it('is walked to the next node, which may have one, and charged nothing', async () => {
    const { failureBlamesEndpoint, retryableEndpointFailure } = await import('../cluster/endpointFailure.js');
    const refusal = Object.assign(new Error('metadata snapshot not yet available'), { status: 503, code: 'metadata_unavailable' });
    expect(retryableEndpointFailure(refusal)).toBe(true);
    expect(failureBlamesEndpoint(refusal)).toBe(false);
  });
});

describe('adding a torrent paused (server 0.71.0)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends paused only when asked', async () => {
    // A 0.71.0 node, which records the job paused when asked.
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const paused = JSON.parse(String(init?.body ?? '{}')).paused === true;
      return jsonResponse({ id: 't-1', node_id: null, job: { id: 't-1', desired: paused ? 'paused' : 'active' } }, 202);
    });
    vi.stubGlobal('fetch', fetchMock);
    const api = new MachaAcquisitionApi('');
    await api.submitMagnet('magnet:?', { paused: true });
    await api.submitMagnet('magnet:?', { paused: false });
    const bodies = (fetchMock.mock.calls as Array<[string, RequestInit]>).map(([, init]) => JSON.parse(String(init.body)));
    expect(bodies[0]).toEqual({ magnet: 'magnet:?', paused: true });
    expect(bodies[1]).toEqual({ magnet: 'magnet:?' });
  });
});

describe('a paused add on a node that ignores paused', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('pauses the job at once when the node started it anyway', async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => (url.endsWith('/pause')
      ? jsonResponse({ id: 't-1', desired: 'paused', state: 'queued' }, 202)
      : jsonResponse({ id: 't-1', node_id: null, job: { id: 't-1', desired: 'active', state: 'awaiting_node' } }, 202)));
    vi.stubGlobal('fetch', fetchMock);
    const result = await new MachaAcquisitionApi('').submitMagnet('magnet:?', { paused: true });
    expect((fetchMock.mock.calls as Array<[string]>).map(([url]) => url)).toEqual(['/api/v1/torrents/jobs', '/api/v1/torrents/jobs/t-1/pause']);
    expect(result).toMatchObject({ id: 't-1', pausedAfterAdd: true, job: { desired: 'paused' } });
  });

  it('leaves a job the node recorded paused alone', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse({ id: 't-1', node_id: null, job: { id: 't-1', desired: 'paused', state: 'awaiting_node' } }, 202));
    vi.stubGlobal('fetch', fetchMock);
    const result = await new MachaAcquisitionApi('').submitMagnet('magnet:?', { paused: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.pausedAfterAdd).toBeUndefined();
  });
});

describe('a paused add whose follow-up pause fails', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('answers the add, saying the pause did not take, rather than failing the add', async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => (url.endsWith('/pause')
      ? jsonResponse({ error: { code: 'internal', message: 'boom' } }, 500)
      : jsonResponse({ id: 't-1', node_id: null, job: { id: 't-1', desired: 'active', state: 'awaiting_node' } }, 202)));
    vi.stubGlobal('fetch', fetchMock);
    const result = await new MachaAcquisitionApi('').submitMagnet('magnet:?', { paused: true });
    expect(result).toMatchObject({ id: 't-1', pausedAfterAdd: false, job: { desired: 'active' } });
    expect(result.pauseError).toBeDefined();
  });
});

describe('a torrent job\'s ingest node and swarm (server 0.90.20)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('carries both through the snapshot, and absent on an older node', async () => {
    const swarm = { seeds: 12, peers: null, availability: 0.75 };
    const jobs = [
      { id: 't-1', node_id: 'fi-1', ingest_node_id: 'gbni-1', swarm },
      { id: 't-2', node_id: 'fi-1' },
    ];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/status')) return jsonResponse({});
      return jsonResponse({ jobs: url.includes('torrents') ? jobs : [] });
    }));

    const snapshot = await new MachaAcquisitionApi('').snapshot();

    expect(snapshot.torrentJobs[0]).toMatchObject({ ingest_node_id: 'gbni-1', swarm });
    expect(snapshot.torrentJobs[1]?.ingest_node_id).toBeUndefined();
    expect(snapshot.torrentJobs[1]?.swarm).toBeUndefined();
  });
});

describe('an ingest job on the node it names (server 0.91.1)', () => {
  afterEach(() => vi.unstubAllGlobals());
  const fi1 = 'a3c95e0f7d2b41e8b6c4d0f19e7a2b58';

  it('sends node_id and answers the running node', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ status: 'ok', id: 'ingest-2', node_id: fi1 }, 202));
    vi.stubGlobal('fetch', fetchMock);

    await expect(new MachaAcquisitionApi('').submitPath('/mnt/import/Film', { nodeId: fi1 })).resolves.toEqual({ id: 'ingest-2', nodeId: fi1 });
    expect(JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string)).toEqual({ path: '/mnt/import/Film', node_id: fi1 });
  });

  it('says when a receiving node before 0.91.1 ran the job itself instead', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ id: 'ingest-3' }, 202)));
    await expect(new MachaAcquisitionApi('').submitPath('/mnt/import/Film', { nodeId: fi1 }))
      .resolves.toEqual({ id: 'ingest-3', nodeId: null, placementIgnored: true });
  });

  it('carries each placement refusal as a code, through the cluster wrapping', async () => {
    const refusals = [
      [409, { status: 'placement_failed', error: { code: 'placement_failed', reason: 'node_not_ingest_capable', message: 'node runs a release before 0.91.1' } }],
      [503, { status: 'node_unreachable', error: { code: 'node_unreachable', message: 'node could not be asked' } }],
      [400, { status: 'bad_request', error: { code: 'bad_request', message: 'path is outside ingest.source_roots' } }],
    ] as const;
    const seen = [];
    for (const [status, body] of refusals) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(body, status)));
      const caught = await new MachaAcquisitionApi('http://node.test').submitPath('/x', { nodeId: fi1 }).catch((e: unknown) => e);
      const error = acquisitionError(endpointFailure('fi-1', 'http://node.test', caught));
      seen.push([error?.status, error?.code, error?.reason, error?.detail]);
    }
    expect(seen).toEqual([
      [409, 'placement_failed', 'node_not_ingest_capable', 'node runs a release before 0.91.1'],
      [503, 'node_unreachable', undefined, 'node could not be asked'],
      [400, 'bad_request', undefined, 'path is outside ingest.source_roots'],
    ]);
  });

  it('reads one job, with its files and catalogue items, as its owner answers it', async () => {
    const job = {
      status: 'ok', id: 'ingest-2', node_id: fi1, state: 'cataloguing',
      files: [{ source_path: '/mnt/import/Film/f.mkv', destination_path: '/Movies/Film/f.mkv', size: 10, copied: 10, completed: true, skipped: false, catalogue_candidate: true }],
      catalogue: { total: 1, pending: 1, catalogued: 0, no_match: 0, failed: 0, state: 'processing', items: [] },
    };
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(job));
    vi.stubGlobal('fetch', fetchMock);

    const detail = await new MachaAcquisitionApi('').ingestJob('ingest-2');

    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/v1/ingest/jobs/ingest-2');
    expect(detail).toMatchObject({ node_id: fi1, files: [{ destination_path: '/Movies/Film/f.mkv' }], catalogue: { state: 'processing', items: [] } });
  });

  it('reads a job that completed with a failed file (server 0.93.4)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({
      status: 'ok', id: 'ingest-3', state: 'completed', error_code: null, error: null, files_total: 1, files_completed: 1, files_failed: 1,
      files: [
        { index: 0, state: 'completed', source_path: '/mnt/import/a.mkv', destination_path: '/Movies/a.mkv', size: 10, copied: 10, completed: true, skipped: false, catalogue_candidate: true, error_code: null, error: null },
        { index: 1, state: 'failed', source_path: '/mnt/import/b.mkv', destination_path: '/Movies/b.mkv', size: 10, copied: 0, completed: false, skipped: false, catalogue_candidate: true, error_code: 'destination_conflict', error: 'the destination appeared' },
      ],
    })));

    const detail = await new MachaAcquisitionApi('').ingestJob('ingest-3');
    const failed: IngestFileErrorCode | (string & {}) | null | undefined = detail.files[1]?.error_code;
    const count: number | undefined = detail.files_failed;

    expect(detail.state).toBe('completed');
    expect(detail.error_code).toBeNull();
    expect(count).toBe(1);
    expect(detail.files[0]?.error_code).toBeNull();
    expect(detail.files[1]?.state).toBe('failed');
    expect(failed).toBe('destination_conflict');
  });

  it('reads a job from a node before 0.93.4, with no failed-file fields', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({
      status: 'ok', id: 'ingest-4', state: 'failed', error_code: 'destination_conflict', error: 'conflict', files: [],
    })));

    const detail = await new MachaAcquisitionApi('').ingestJob('ingest-4');

    expect(detail.files_failed).toBeUndefined();
    expect(detail.error_code).toBe('destination_conflict');
  });
});

describe('one file of an ingest job (server 0.91.2)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('posts each action to the file by its index and answers the job', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse({ status: 'ok', id: 'job:1', state: 'importing' }));
    vi.stubGlobal('fetch', fetchMock);
    const api = new MachaAcquisitionApi('');

    await expect(api.pauseIngestFile('job:1', 2)).resolves.toMatchObject({ id: 'job:1' });
    await api.resumeIngestFile('job:1', 2);
    await api.cancelIngestFile('job:1', 0);

    expect(fetchMock.mock.calls.map(([url, init]) => [url, (init as RequestInit).method])).toEqual([
      ['/api/v1/ingest/jobs/job%3A1/files/2/pause', 'POST'],
      ['/api/v1/ingest/jobs/job%3A1/files/2/resume', 'POST'],
      ['/api/v1/ingest/jobs/job%3A1/files/0/cancel', 'POST'],
    ]);
  });

  it('carries a refusal as a code, through the cluster wrapping', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({
      status: 'invalid_state', error: { code: 'invalid_state', message: 'file is completed' },
    }, 409)));
    const caught = await new MachaAcquisitionApi('http://node.test').cancelIngestFile('j', 1).catch((e: unknown) => e);
    expect(acquisitionError(endpointFailure('macnessa', 'http://node.test', caught))).toMatchObject({ status: 409, code: 'invalid_state', detail: 'file is completed' });
  });
});

