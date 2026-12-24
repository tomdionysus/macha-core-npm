import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClusterPlaybackFactsApi } from '../api/ClusterPlaybackFactsApi.js';
import { bootstrapEndpoints, EndpointRegistry } from '../cluster/EndpointRegistry.js';
import type { MediaSummary, PlaybackCapabilities } from '../types.js';
import { ClusterPlaybackResolver } from './ClusterPlaybackResolver.js';
import { MachaPlaybackResolver } from './MachaPlaybackResolver.js';

/**
 * No playback control call may wait for ever on a node that does not answer.
 * The silent node here also ignores the abort signal, as some platforms do.
 */

const media = { id: 'movie:1', type: 'movie', title: 'One', mediaIds: ['macha:media'], images: {} } as unknown as MediaSummary;
const capabilities = { platform: 'test', videoCodecs: ['h264'], audioCodecs: ['aac'], containers: ['mp4'], hlsFmp4: true, hdr: [] } as unknown as PlaybackCapabilities;
const LONG_MS = 60_000;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function wire(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    session_id: id, generation: 1, mode: 'transcode', media_id: 'macha:media', seek_ms: 0, duration_ms: 1_000_000,
    source: { format: 'matroska', duration_ms: 1_000_000, streams: [] },
    output: { container: 'fmp4' },
    stream: { url: `/api/v1/playback/stream/${id}/cap/1/master.m3u8`, mime_type: 'application/vnd.apple.mpegurl' },
    preferences: { mode: 'transcode' },
    selection: { video_stream: 0, audio_stream: 1, subtitle_stream: -1 },
    options: { modes: ['transcode'], can_seek: true, can_change_quality: true, can_switch_media: false, audio_streams: [], subtitle_streams: [] },
    ...extra,
  };
}

const silence = (): Promise<Response> => new Promise<Response>(() => undefined);
type Handler = (url: string, method: string) => Promise<Response> | Response;
const calls: string[] = [];

function serve(handler: Handler): void {
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    calls.push(`${method} ${url.replace(/\?.*/, '')}`);
    return handler(url, method);
  }));
}

/** How a promise stands after `LONG_MS`, without waiting on it. */
async function after<T>(promise: Promise<T>, ms = LONG_MS): Promise<{ state: 'pending' | 'done' | 'failed'; value?: T; error?: unknown }> {
  let result: { state: 'pending' | 'done' | 'failed'; value?: T; error?: unknown } = { state: 'pending' };
  promise.then((value) => { result = { state: 'done', value }; }, (error: unknown) => { result = { state: 'failed', error }; });
  await vi.advanceTimersByTimeAsync(ms);
  return result;
}

function registry(urls: string[], async: boolean): EndpointRegistry {
  const made = new EndpointRegistry(bootstrapEndpoints(urls));
  for (const url of urls) made.recordPlaybackBudgets(url, { startupTimeoutMs: 15_000, ...(async ? { startupNoProgressMs: 15_000 } : {}) });
  return made;
}

describe('playback calls to a node that does not answer', () => {
  beforeEach(() => { calls.length = 0; vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('a start=async create moves to the next node', async () => {
    serve((url) => (url.startsWith('http://a') ? silence() : json(wire('s-b'), 201)));
    const outcome = await after(new ClusterPlaybackResolver(registry(['http://a', 'http://b'], true)).resolve(media, capabilities, 0, { mode: 'transcode' }));
    expect(outcome.state).toBe('done');
    expect(outcome.value?.endpoint?.id).toBe('http://b');
  });

  it('a start=async create admitted after that is closed', async () => {
    let answer!: (response: Response) => void;
    serve((url, method) => {
      if (method === 'DELETE') return new Response(null, { status: 204 });
      return url.startsWith('http://a') ? new Promise<Response>((resolve) => { answer = resolve; }) : json(wire('s-b'), 201);
    });
    await after(new ClusterPlaybackResolver(registry(['http://a', 'http://b'], true)).resolve(media, capabilities, 0, { mode: 'transcode' }));
    answer(json(wire('s-late', { start: { stage: 'planning', progress_seq: 1, elapsed_ms: 1 } }), 202));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toContain('DELETE http://a/api/v1/playback/sessions/s-late');
  });

  it.each([['start=async', true], ['blocking', false]])('a %s change fails', async (_name, async) => {
    serve((_url, method) => (method === 'PATCH' ? silence() : json(wire('s-1'), 201)));
    const resolver = new ClusterPlaybackResolver(registry(['http://a'], async));
    const session = await resolver.resolve(media, capabilities, 0, { mode: 'transcode' });
    const outcome = await after(resolver.update(session.sessionId, { seekMs: 5_000 }));
    expect(outcome.state).toBe('failed');
  });

  it('a start=async change admitted after that is dropped, leaving the session', async () => {
    let answer!: (response: Response) => void;
    serve((_url, method) => {
      if (method === 'PATCH') return new Promise<Response>((resolve) => { answer = resolve; });
      return method === 'DELETE' ? new Response(null, { status: 204 }) : json(wire('s-1'), 201);
    });
    const resolver = new ClusterPlaybackResolver(registry(['http://a'], true));
    const session = await resolver.resolve(media, capabilities, 0, { mode: 'transcode' });
    await after(resolver.update(session.sessionId, { seekMs: 5_000 }));
    answer(json(wire('s-1', { pending: { start: { stage: 'planning', progress_seq: 1, elapsed_ms: 1 } } }), 202));
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.filter((call) => call.startsWith('DELETE'))).toEqual(['DELETE http://a/api/v1/playback/sessions/s-1/pending']);
  });

  it('a late answer to an older change drops nothing once a newer one is asked', async () => {
    const answers: Array<(response: Response) => void> = [];
    serve((_url, method) => {
      if (method === 'PATCH') return new Promise<Response>((resolve) => { answers.push(resolve); });
      return method === 'DELETE' ? new Response(null, { status: 204 }) : json(wire('s-1'), 201);
    });
    const resolver = new ClusterPlaybackResolver(registry(['http://a'], true));
    const session = await resolver.resolve(media, capabilities, 0, { mode: 'transcode' });
    await after(resolver.update(session.sessionId, { seekMs: 5_000 }));
    const newer = after(resolver.update(session.sessionId, { seekMs: 9_000 }), 1_000);
    answers[0]!(json(wire('s-1', { pending: { start: { stage: 'planning', progress_seq: 1, elapsed_ms: 1 } } }), 202));
    await newer;
    expect(answers).toHaveLength(2);
    expect(calls.filter((call) => call.startsWith('DELETE'))).toEqual([]);
  });

  it('a close fails', async () => {
    serve(silence);
    expect((await after(new MachaPlaybackResolver('http://a').stop('s-1'))).state).toBe('failed');
  });

  it('a session check and a session read fail', async () => {
    serve(silence);
    const resolver = new MachaPlaybackResolver('http://a');
    const [alive, read] = await Promise.all([after(resolver.sessionAlive('s-1')), after(resolver.read('s-1'))]);
    expect([alive.state, read.state]).toEqual(['failed', 'failed']);
  });

  it('a start that goes quiet after it was admitted fails, its close unanswered too', async () => {
    serve((_url, method) => (method === 'POST'
      ? json(wire('s-1', { start: { stage: 'planning', progress_seq: 1, elapsed_ms: 1 } }), 202)
      : silence()));
    const start = new MachaPlaybackResolver('http://a').resolve(media, capabilities, 0, { mode: 'transcode' }, { asyncStart: { noProgressMs: 15_000 } });
    expect((await after(start)).state).toBe('failed');
  });

  it('a facts lookup asks the next node', async () => {
    serve((url) => (url.startsWith('http://a') ? silence() : json({ item_id: 'movie:1', media: [{ media_id: 'macha:media', streams: [] }] })));
    const outcome = await after(new ClusterPlaybackFactsApi(registry(['http://a', 'http://b'], true)).facts({ itemId: 'movie:1' }));
    expect(outcome.state).toBe('done');
    expect(outcome.value?.map((file) => file.mediaId)).toEqual(['macha:media']);
  });

  it('a facts lookup whose body stops asks the next node', async () => {
    const stalled = () => new Response(new ReadableStream<Uint8Array>({ start() { /* never sends */ } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    serve((url) => (url.startsWith('http://a') ? stalled() : json({ item_id: 'movie:1', media: [{ media_id: 'macha:media', streams: [] }] })));
    const outcome = await after(new ClusterPlaybackFactsApi(registry(['http://a', 'http://b'], true)).facts({ itemId: 'movie:1' }));
    expect(outcome.state).toBe('done');
  });
});
