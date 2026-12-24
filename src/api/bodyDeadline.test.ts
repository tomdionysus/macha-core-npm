import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_REQUEST_TIMEOUT_MS, LIST_BODY_TIMEOUT_MS } from './httpCompat.js';
import { MachaAcquisitionApi } from './MachaAcquisitionApi.js';
import { MachaCatalogueApi } from './MachaCatalogueApi.js';
import { MachaClusterStatusApi } from './ClusterStatusApi.js';
import { MachaManageApi } from './MachaManageApi.js';
import { MachaServerApi } from './MachaServerApi.js';
import { MachaUsersApi } from './MachaUsersApi.js';
import { mintSession, renewSessionAnyNode, revokeSessionAnyNode, validateSession } from './SessionAuth.js';
import { fixedBearerToken } from './SessionManager.js';
import { MachaRequestTimeoutError } from './serverConnection.js';
import { bootstrapEndpoints, EndpointRegistry } from '../cluster/EndpointRegistry.js';

/** Headers at once, then a body that says nothing more, on a platform that does not end it when the request is aborted. */
const stalled = (status = 200) => async () => new Response(new ReadableStream({}), { status });

/** How a call ended, or `waiting` while it has not. */
function outcome(call: Promise<unknown>): () => unknown {
  let seen: unknown = 'waiting';
  call.then((value) => { seen = value; }, (error: unknown) => { seen = error; });
  return () => seen;
}

describe('a body that stops arriving', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  const auth = (status?: number) => fixedBearerToken('t', stalled(status) as unknown as typeof fetch);
  const registry = () => new EndpointRegistry(bootstrapEndpoints(['http://a']));

  it.each([
    ['status', () => new MachaClusterStatusApi('http://a', auth()).status()],
    ['server', () => new MachaServerApi('http://a', auth()).status()],
    ['users', () => new MachaUsersApi('http://a', auth()).list()],
    ['mint', () => mintSession('http://a')],
    ['validate', () => validateSession('http://a', 't')],
    ['revoke', () => revokeSessionAnyNode(registry(), 't')],
    ['renew', () => renewSessionAnyNode(registry(), 't')],
  ])('ends a %s call at the request timeout', async (_name, call) => {
    vi.stubGlobal('fetch', stalled());
    const ended = outcome(call());
    await vi.advanceTimersByTimeAsync(DEFAULT_REQUEST_TIMEOUT_MS - 1);
    expect(ended()).toBe('waiting');
    await vi.advanceTimersByTimeAsync(1);
    expect(ended()).toBeInstanceOf(MachaRequestTimeoutError);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ['catalogue', 200, () => new MachaCatalogueApi('http://a', auth()).search('x')],
    ['refused catalogue', 503, () => new MachaCatalogueApi('http://a', auth(503)).search('x')],
    ['manage', 200, () => new MachaManageApi('http://a', auth()).browse('/')],
    ['acquisition', 200, () => new MachaAcquisitionApi('http://a', auth()).snapshot()],
  ])('gives a %s answer longer, from its headers, then ends it', async (_name, _status, call) => {
    const ended = outcome(call());
    await vi.advanceTimersByTimeAsync(LIST_BODY_TIMEOUT_MS - 1);
    expect(ended()).toBe('waiting');
    await vi.advanceTimersByTimeAsync(1);
    expect(ended()).toBeInstanceOf(MachaRequestTimeoutError);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('lets a file go on arriving, and stops it when the caller leaves', async () => {
    const leave = new AbortController();
    const ended = outcome(new MachaCatalogueApi('http://a', auth()).content('m', { signal: leave.signal }));
    await vi.advanceTimersByTimeAsync(LIST_BODY_TIMEOUT_MS * 10);
    expect(ended()).toBe('waiting');
    leave.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(ended()).toMatchObject({ name: 'AbortError' });
  });

  it.each([
    ['file', () => new MachaCatalogueApi('http://a', auth(503)).content('m')],
    ['artwork', () => new MachaCatalogueApi('http://a', auth(503)).artwork('m')],
  ])('ends a refused %s, whose body is no file', async (_name, call) => {
    const ended = outcome(call());
    await vi.advanceTimersByTimeAsync(DEFAULT_REQUEST_TIMEOUT_MS);
    expect(ended()).toBeInstanceOf(MachaRequestTimeoutError);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops a list when the caller leaves while it is arriving', async () => {
    const leave = new AbortController();
    const ended = outcome(new MachaCatalogueApi('http://a', auth()).search('x', 50, leave.signal));
    await vi.advanceTimersByTimeAsync(1);
    leave.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(ended()).toMatchObject({ name: 'AbortError' });
    expect(vi.getTimerCount()).toBe(0);
  });
});
