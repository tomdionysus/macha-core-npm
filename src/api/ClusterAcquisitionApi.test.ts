import { afterEach, describe, expect, it, vi } from 'vitest';
import { bootstrapEndpoints, EndpointRegistry } from '../cluster/EndpointRegistry.js';
import { ClusterEndpointRouter } from '../cluster/endpointRouting.js';
import { ClusterAcquisitionApi } from './ClusterAcquisitionApi.js';

describe('ClusterAcquisitionApi', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('loads import status through the first working node and makes it authoritative', async () => {
    const fetchMock = vi.fn(async (urlValue: string | URL | Request) => {
      const url = String(urlValue);
      if (url.startsWith('http://200')) throw new TypeError('node 200 unavailable');
      if (url.endsWith('/api/v1/ingest/status')) return new Response(JSON.stringify({
        enabled: true,
        staging: { path: '/stage', limit_bytes: 1, disk_bytes: 1, reserved_bytes: 0, accounted_bytes: 0 },
      }), { status: 200 });
      if (url.endsWith('/api/v1/torrents/status')) return new Response(JSON.stringify({ enabled: true, build_available: true, search_enabled: false }), { status: 200 });
      return new Response(JSON.stringify({ jobs: [] }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const registry = new EndpointRegistry(bootstrapEndpoints(['http://200', 'http://50']));
    const api = new ClusterAcquisitionApi(new ClusterEndpointRouter(registry));

    await expect(api.snapshot()).resolves.toMatchObject({ ingestStatus: { enabled: true }, ingestJobs: [], torrentJobs: [] });
    expect(registry.candidates()[0]?.endpoint.id).toBe('http://50');
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('http://50'))).toBe(true);
  });

  const changes: [string, (api: ClusterAcquisitionApi) => Promise<unknown>, string, string, unknown?][] = [
    ['submitPath', (api) => api.submitPath('/in', { nodeId: 'n' }), 'POST', 'ingest/jobs', { path: '/in', node_id: 'n' }],
    ['submitMagnet', (api) => api.submitMagnet('magnet:x', { nodeId: 'n' }), 'POST', 'torrents/jobs', { magnet: 'magnet:x', node_id: 'n' }],
    ['pauseIngest', (api) => api.pauseIngest('j'), 'POST', 'ingest/jobs/j/pause'],
    ['resumeIngest', (api) => api.resumeIngest('j'), 'POST', 'ingest/jobs/j/resume'],
    ['cancelIngest', (api) => api.cancelIngest('j'), 'POST', 'ingest/jobs/j/cancel'],
    ['pauseIngestFile', (api) => api.pauseIngestFile('j', 2), 'POST', 'ingest/jobs/j/files/2/pause'],
    ['resumeIngestFile', (api) => api.resumeIngestFile('j', 2), 'POST', 'ingest/jobs/j/files/2/resume'],
    ['cancelIngestFile', (api) => api.cancelIngestFile('j', 2), 'POST', 'ingest/jobs/j/files/2/cancel'],
    ['clearIngest', (api) => api.clearIngest('j', { source: 'keep' }), 'POST', 'ingest/jobs/j/clear', { source: 'keep' }],
    ['pauseTorrent', (api) => api.pauseTorrent('j'), 'POST', 'torrents/jobs/j/pause'],
    ['resumeTorrent', (api) => api.resumeTorrent('j'), 'POST', 'torrents/jobs/j/resume'],
    ['retryTorrent', (api) => api.retryTorrent('j'), 'POST', 'torrents/jobs/j/retry'],
    ['cancelTorrent', (api) => api.cancelTorrent('j'), 'POST', 'torrents/jobs/j/cancel'],
    ['clearTorrent', (api) => api.clearTorrent('j', { source: 'keep' }), 'POST', 'torrents/jobs/j/clear', { source: 'keep' }],
    ['updateTorrent', (api) => api.updateTorrent('j', { removeAfterMs: 5 }), 'PATCH', 'torrents/jobs/j', { remove_after_ms: 5 }],
  ];

  it.each(changes)('sends %s to one node, once, though it fails', async (_name, call, method, path, body) => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit): Promise<Response> => { throw new TypeError('connection lost'); });
    vi.stubGlobal('fetch', fetchMock);
    const api = new ClusterAcquisitionApi(new ClusterEndpointRouter(new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b']))));

    await expect(call(api)).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect([init?.method, url]).toEqual([method, `http://a/api/v1/${path}`]);
    expect(init?.body === undefined ? undefined : JSON.parse(String(init.body))).toEqual(body);
  });

  it.each([
    ['ingestJob', (api: ClusterAcquisitionApi) => api.ingestJob('j'), 'ingest/jobs/j', { id: 'j' }],
    ['torrentNodes', (api: ClusterAcquisitionApi) => api.torrentNodes(), 'torrents/nodes', { nodes: [] }],
  ])('asks the next node for %s where the first fails', async (_name, call, path, answer) => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith('http://a')) throw new TypeError('connection lost');
      return new Response(JSON.stringify(answer));
    });
    vi.stubGlobal('fetch', fetchMock);
    const api = new ClusterAcquisitionApi(new ClusterEndpointRouter(new EndpointRegistry(bootstrapEndpoints(['http://a', 'http://b']))));

    await expect(call(api)).resolves.toMatchObject(answer);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([`http://a/api/v1/${path}`, `http://b/api/v1/${path}`]);
  });
});
