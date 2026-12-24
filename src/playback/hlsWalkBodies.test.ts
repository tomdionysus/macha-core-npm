import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlaybackSource } from '../types.js';
import { HLS_WALK_TIMEOUT_MS, firstVariantUri, preflightHlsSource, probeHlsReadiness, resolveUrl } from './hlsWalk.js';
import { SERVER_SEGMENT_HOLD_MS } from './streamProtocol.js';

const URL_ = 'http://node/stream/index.m3u8';
const source: PlaybackSource = { mediaId: 'm', url: URL_, isManifest: true, mode: 'transcode' };
const MASTER = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv0.m3u8\n';
const MEDIA = '#EXTM3U\n#EXTINF:6,\nseg1.m4s\n';

/** Headers, then a body that never arrives and does not end on the signal, as on some hosts. */
function stalled(): Response {
  return new Response(new ReadableStream({}), { status: 200 });
}

function routes(answers: Record<string, () => Response>) {
  return async (url: string) => answers[url.slice('http://node/stream/'.length)]!();
}

function outcome(call: Promise<unknown>): () => unknown {
  let value: unknown = 'waiting';
  call.then((result) => { value = result; }, (error: unknown) => { value = error; });
  return () => value;
}

describe('a walk whose answer stops after the headers', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const cases: [string, Record<string, () => Response>][] = [
    ['the playlist', { 'index.m3u8': stalled }],
    ['the variant playlist', { 'index.m3u8': () => new Response(MASTER), 'v0.m3u8': stalled }],
  ];

  it.each(cases)('ends when %s stalls', async (_name, answers) => {
    const preflight = outcome(preflightHlsSource(source, { fetch: routes(answers) }));
    const readiness = outcome(probeHlsReadiness(source, { fetch: routes(answers) }));
    await vi.advanceTimersByTimeAsync(HLS_WALK_TIMEOUT_MS - 1);
    expect([preflight(), readiness()]).toEqual(['waiting', 'waiting']);
    await vi.advanceTimersByTimeAsync(1);
    expect(preflight()).toBe(false);
    expect(readiness()).toMatchObject({ state: 'unavailable', detail: expect.stringContaining('exceeded') });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ends when the fragment stalls', async () => {
    const ended = outcome(preflightHlsSource(source, {
      fetch: routes({ 'index.m3u8': () => new Response(MEDIA), 'seg1.m4s': stalled }),
    }));
    await vi.advanceTimersByTimeAsync(HLS_WALK_TIMEOUT_MS);
    expect(ended()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('gives the body its own time after a node that held the headers', async () => {
    const ended = outcome(preflightHlsSource(source, {
      fetch: async (url) => {
        if (url === URL_) return new Response(MEDIA);
        await new Promise((resolve) => { setTimeout(resolve, SERVER_SEGMENT_HOLD_MS); });
        return new Response(new ReadableStream({
          start(stream) { setTimeout(() => { stream.enqueue(new Uint8Array(4)); }, 3_000); },
        }), { status: 206 });
      },
    }));
    await vi.advanceTimersByTimeAsync(SERVER_SEGMENT_HOLD_MS + 3_000);
    expect(ended()).toBe(true);
  });

  it('ends when the caller leaves', async () => {
    const controller = new AbortController();
    const ended = outcome(preflightHlsSource(source, { fetch: routes({ 'index.m3u8': stalled }), signal: controller.signal }));
    await vi.advanceTimersByTimeAsync(10);
    controller.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(ended()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not leave a rejection behind when the fragment breaks off', async () => {
    // Vitest fails the run on an unhandled rejection; nothing here need look for one.
    const broken = () => new Response(new ReadableStream({ start(stream) { stream.error(new Error('reset')); } }), { status: 206 });
    const ended = outcome(preflightHlsSource(source, {
      fetch: routes({ 'index.m3u8': () => new Response(MEDIA), 'seg1.m4s': broken }),
    }));
    await vi.advanceTimersByTimeAsync(0);
    expect(ended()).toBe(true);
  });
});

describe('resolveUrl', () => {
  // RFC 3986 section 5.4, against its own base; fragments are dropped here.
  it.each([
    ['g:h', 'g:h'], ['g', 'http://a/b/c/g'], ['./g', 'http://a/b/c/g'], ['g/', 'http://a/b/c/g/'],
    ['/g', 'http://a/g'], ['//g', 'http://g'], ['?y', 'http://a/b/c/d;p?y'], ['g?y', 'http://a/b/c/g?y'],
    ['#s', 'http://a/b/c/d;p?q'], ['g#s', 'http://a/b/c/g'], [';x', 'http://a/b/c/;x'], ['', 'http://a/b/c/d;p?q'],
    ['.', 'http://a/b/c/'], ['./', 'http://a/b/c/'], ['..', 'http://a/b/'], ['../', 'http://a/b/'], ['../g', 'http://a/b/g'],
    ['../..', 'http://a/'], ['../../g', 'http://a/g'], ['../../../g', 'http://a/g'], ['/./g', 'http://a/g'], ['/../g', 'http://a/g'],
    ['g.', 'http://a/b/c/g.'], ['..g', 'http://a/b/c/..g'], ['./../g', 'http://a/b/g'], ['./g/.', 'http://a/b/c/g/'],
    ['g/./h', 'http://a/b/c/g/h'], ['g/../h', 'http://a/b/c/h'], ['g?y/../x', 'http://a/b/c/g?y/../x'],
  ])('resolves %j as the standard does', (reference, expected) => {
    expect(resolveUrl('http://a/b/c/d;p?q', reference)).toBe(expected);
  });

  it('resolves against a base with no path, and a base with no host', () => {
    expect(resolveUrl('http://a', 'g')).toBe('http://a/g');
    expect(resolveUrl('index.m3u8', 'seg1.m4s')).toBe('seg1.m4s');
  });
});

describe('reading what a node states', () => {
  it('passes over comments between a variant and its address, and finds none where there is none', () => {
    expect(firstVariantUri('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n# note\nv0.m3u8')).toBe('v0.m3u8');
    expect(firstVariantUri('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1')).toBeUndefined();
  });

  it.each([
    ['a date', () => new Date(Date.now() + 10_000).toUTCString(), 10_000],
    ['a date gone by', () => new Date(Date.now() - 10_000).toUTCString(), 0],
    ['nothing readable', () => 'soon', SERVER_SEGMENT_HOLD_MS],
  ])('reads a Retry-After that is %s', async (_name, header, expected) => {
    vi.useFakeTimers({ now: Date.UTC(2026, 0, 1) });
    try {
      expect(await probeHlsReadiness(source, {
        fetch: routes({
          'index.m3u8': () => new Response(MEDIA),
          'seg1.m4s': () => new Response(null, { status: 500, headers: { 'Retry-After': header() } }),
        }),
      })).toEqual({ state: 'holding', retryAfterMs: expected });
    } finally {
      vi.useRealTimers();
    }
  });
});
