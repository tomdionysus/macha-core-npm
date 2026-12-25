import { afterEach, describe, expect, it, vi } from 'vitest';
import { MachaCatalogueApi } from '../api/MachaCatalogueApi.js';
import { MachaPlaybackResolver, reconcileQualityCaps, SESSION_LIVENESS_TIMEOUT_MS, signedCloseUrl, START_NO_PROGRESS_CODE } from './MachaPlaybackResolver.js';
import { MachaConnectionError } from '../api/serverConnection.js';
import { fixedBearerToken } from '../api/SessionManager.js';
import { configureMachaHost, resetMachaHost } from '../runtime/host.js';
import type { MediaSummary, PlaybackCapabilities } from '../types.js';

const media: MediaSummary = {
  id: 'movie:test',
  kind: 'movie',
  title: 'Test',
  mediaIds: ['file:abc'],
};

const capabilities: PlaybackCapabilities = {
  platform: 'web',
  videoCodecs: ['h264'],
  audioCodecs: ['aac', 'mp3'],
  containers: ['mp4', 'webm'],
  hlsFmp4: true,
  dash: false,
  hdr: [],
};

function sessionResponse(overrides: Record<string, unknown> = {}) {
  const base = {
    session_id: 'session-1',
    item_id: 'movie:test',
    media_id: 'file:abc',
    mode: 'remux',
    duration_ms: 5_400_000,
    seek_ms: 0,
    preferences: {
      mode: 'auto',
      max_height: null,
      max_bitrate: null,
      audio_stream: null,
      subtitle_stream: null,
      audio_language: '',
      subtitle_language: '',
    },
    selection: { video_stream: 0, audio_stream: 1, subtitle_stream: -1 },
    source: {
      path: '/Movies/Test.mkv',
      format: 'matroska,webm',
      size: 10_000_000,
      bitrate: 8_000_000,
      streams: [
        { index: 0, type: 'video', codec: 'h264', profile: 'High', language: '', default: true, forced: false, width: 1920, height: 1080, bitrate: 3_700_000 },
        { index: 1, type: 'audio', codec: 'aac', profile: 'LC', language: 'eng', default: true, forced: false, channels: 2, bitrate: 192_000 },
      ],
    },
    output: {
      format: 'mp4',
      video: { source_stream: 0, transform: 'copy', codec: 'h264', profile: 'High', width: 1920, height: 1080 },
      audio: { source_stream: 1, transform: 'copy', codec: 'aac', profile: 'LC', channels: 2 },
    },
    stream: {
      mime_type: 'application/vnd.apple.mpegurl',
      url: '/api/v1/playback/stream/session-1/cap/1/master.m3u8',
      subtitle_url: null,
    },
    options: {
      modes: ['remux', 'transcode'],
      quality_heights: [720, 480, 360],
      media_ids: ['file:abc'],
      audio_streams: [{ index: 1, type: 'audio', codec: 'aac', profile: 'LC', language: 'eng', default: true, forced: false, channels: 2, bitrate: 192_000 }],
      subtitle_streams: [],
      can_seek: true,
      can_change_quality: true,
      can_switch_media: false,
    },
  };
  return { ...base, ...overrides };
}

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('MachaPlaybackResolver', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('creates a playback session with browser capabilities and bearer auth', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(sessionResponse(), 201));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test/', fixedBearerToken('secret'));

    const session = await resolver.resolve(media, capabilities, undefined, { mode: 'direct' });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url.split('?')[0]).toBe('http://node.test/api/v1/playback/sessions');
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer secret');
    // Server 0.58.0 plays files, not titles, and refuses item_id outright.
    expect(JSON.parse(String(init.body))).not.toHaveProperty('item_id');
    expect(JSON.parse(String(init.body))).toMatchObject({ media_id: media.mediaIds[0] });
    // Capabilities are not sent at all. The server never acted on them, so
    // asking implied a check that did not exist; the instruction is now the
    // entire contract.
    expect(JSON.parse(String(init.body))).not.toHaveProperty('capabilities');
    expect(session.mode).toBe('remux');
    expect(session.seekMs).toBe(0);
    expect(session.preferences.mode).toBe('auto');
    expect(session.source.url).toBe('http://node.test/api/v1/playback/stream/session-1/cap/1/master.m3u8');
    expect(session.source.sizeBytes).toBe(10_000_000);
    expect(session.sourceInfo).toEqual(expect.objectContaining({ path: '/Movies/Test.mkv', format: 'matroska,webm', bitrate: 8_000_000 }));
    expect(session.sourceInfo.streams[0]).toEqual(expect.objectContaining({ index: 0, codec: 'h264', width: 1920, height: 1080, bitrate: 3_700_000 }));
    expect(session.output.video).toEqual(expect.objectContaining({ sourceStream: 0, transform: 'copy', codec: 'h264' }));
    expect(session.options.modes).toEqual(['direct', 'remux', 'transcode']);
    expect(session.options.qualityHeights).toEqual([720, 480, 360]);
    expect(session.options.audioStreams[0]).toEqual(expect.objectContaining({ index: 1, language: 'eng', channels: 2, bitrate: 192_000 }));
  });

  it("names the chosen file as media_id, and the item's first when nothing was chosen", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse(sessionResponse(), 201));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test');

    await resolver.resolve(media, capabilities, undefined, { mode: 'direct', mediaId: 'macha:file-2' });
    await resolver.resolve(media, capabilities, undefined, { mode: 'direct' });

    const bodies = fetchMock.mock.calls.map(([, init]) => JSON.parse(String((init as RequestInit).body)) as Record<string, unknown>);
    expect(bodies[0]).toMatchObject({ media_id: 'macha:file-2' });
    expect(bodies[0]).not.toHaveProperty('item_id');
    expect(bodies[0]?.preferences).not.toHaveProperty('media_id');
    // The server is to stop choosing among an item's files, so a create never
    // goes without one.
    expect(bodies[1]).toMatchObject({ media_id: media.mediaIds[0] });
  });

  it('sends the idempotency key as a query parameter, not a header', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(sessionResponse(), 201));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test');

    await resolver.resolve(media, capabilities, undefined, { mode: 'direct' });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const query = new URL(url, 'http://node.test').searchParams;
    expect(query.get('idempotency_key')).toBeTruthy();
    const headers = new Headers(init.headers);
    expect(headers.get('Idempotency-Key')).toBeNull();
    expect(headers.get('Macha-Viewer-Session')).toBeNull();
  });

  it("puts only the server's own sentence in detail, never text core made up", async () => {
    // Core writes no viewer text (Tom, 2026-09-24). The status line and a body
    // dump still reach the log through the message; detail stays empty.
    const reject = async (body: BodyInit | null, contentType = 'application/json') => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(body, { status: 503, statusText: 'Service Unavailable', headers: { 'Content-Type': contentType } })));
      const error: unknown = await new MachaPlaybackResolver('http://node.test').resolve(media, capabilities, undefined, { mode: 'direct' }).then(() => undefined, (caught: unknown) => caught);
      return error as { detail?: string; message: string };
    };
    expect((await reject(JSON.stringify({ error: 'busy', message: 'The node is busy.' }))).detail).toBe('The node is busy.');
    expect((await reject(JSON.stringify({ error: 'Legacy human text' }))).detail).toBe('Legacy human text');
    const bare = await reject(null);
    expect(bare.detail).toBeUndefined();
    expect(bare.message).toContain('503');
    expect((await reject(JSON.stringify({ unexpected: { shape: true } }))).detail).toBeUndefined();
  });

  it('treats a non-conforming session profile_pending response as an endpoint failure without polling', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(
      JSON.stringify({ error: 'profile_pending', message: 'media profile is not available yet' }),
      { status: 425, headers: { 'Content-Type': 'application/json', 'Retry-After': '1' } },
    ));
    vi.stubGlobal('fetch', fetchMock);
    const api = new MachaPlaybackResolver('http://node.test');

    await expect(api.resolve(media, capabilities, undefined, { mode: 'direct' })).rejects.toMatchObject({
      status: 425,
      code: 'profile_pending',
      retryAfterMs: 1_000,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('starts normal session negotiation while an advisory profile request is still pending', async () => {
    let profileRequested = false;
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/catalogue/media/')) {
        profileRequested = true;
        return new Promise<Response>(() => undefined);
      }
      if (url.includes('/playback/sessions')) return Promise.resolve(jsonResponse(sessionResponse(), 201));
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    });
    vi.stubGlobal('fetch', fetchMock);
    const catalogue = new MachaCatalogueApi('http://node.test');
    const playback = new MachaPlaybackResolver('http://node.test');

    void catalogue.mediaProfile('macha:immutable');
    expect(profileRequested).toBe(true);
    await expect(playback.resolve(media, capabilities, undefined, { mode: 'direct' })).resolves.toMatchObject({ sessionId: 'session-1' });
    expect(fetchMock.mock.calls.map(([url]) => (url as string).split('?')[0])).toEqual([
      'http://node.test/api/v1/catalogue/media/macha%3Aimmutable/profile',
      'http://node.test/api/v1/playback/sessions',
    ]);
  });

  it.each([
    ['pending', new Response(JSON.stringify({ error: 'profile_pending', message: 'not available yet' }), {
      status: 202,
      headers: { 'Content-Type': 'application/json', 'Retry-After': '1' },
    })],
    ['missing', new Response(JSON.stringify({ error: 'profile_not_available', message: 'not available yet' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    })],
  ])('keeps an advisory %s profile out of the playback outcome', async (_state, profileResponse) => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(profileResponse)
      .mockResolvedValueOnce(jsonResponse(sessionResponse(), 201));
    vi.stubGlobal('fetch', fetchMock);
    const catalogue = new MachaCatalogueApi('http://node.test');
    const playback = new MachaPlaybackResolver('http://node.test');

    await expect(catalogue.mediaProfile('macha:immutable')).resolves.toBeUndefined();
    await expect(playback.resolve(media, capabilities, undefined, { mode: 'direct' })).resolves.toMatchObject({ sessionId: 'session-1' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });



  it('refuses to create a session without an explicit instruction', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse(sessionResponse(), 201));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test', fixedBearerToken('secret'));

    // There is no `auto` and no server-side default. A silent fallback here
    // would be the worst of both: transcode quietly costs every viewer
    // quality, direct quietly hands a TV a stream it cannot decode.
    await expect(resolver.resolve(media, capabilities)).rejects.toMatchObject({ code: 'mode_required' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('still sends an explicit mode when the viewer chose one', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse(sessionResponse(), 201));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test', fixedBearerToken('secret'));

    // The Mode control must keep meaning what it says: an explicit Direct is
    // the operator's escape hatch when the gate is wrong.
    await resolver.resolve(media, { ...capabilities, platform: 'tizen' }, undefined, { mode: 'direct' });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual(expect.objectContaining({
      preferences: { mode: 'direct' },
    }));
  });

  it('includes the initial resume position in session creation', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(sessionResponse({ seek_ms: 42_000 }), 201));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test', fixedBearerToken('secret'));

    const session = await resolver.resolve(media, capabilities, 42_000, { mode: 'direct' });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual(expect.objectContaining({ seek_ms: 42_000 }));
    expect(session.seekMs).toBe(42_000);
  });

  it('applies explicit initial playback preferences during session creation', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(sessionResponse({
      mode: 'transcode',
      preferences: {
        mode: 'transcode', max_height: 720, max_bitrate: null,
        audio_stream: null, subtitle_stream: null, audio_language: '', subtitle_language: '',
      },
    }), 201));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test', fixedBearerToken('secret'));

    await resolver.resolve(media, capabilities, 42_000, { mode: 'transcode', maxHeight: 720 });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    // A transcode always names its container from server 0.58.0; with none
    // stated, the device's own preference.
    expect(JSON.parse(String(init.body))).toEqual(expect.objectContaining({
      seek_ms: 42_000,
      preferences: { mode: 'transcode', max_height: 720, container: 'fmp4' },
    }));
  });

  it('carries stream level and colour transfer through from the session response', async () => {
    const response = sessionResponse();
    // 0.32.12 reports these alongside bit_depth on each video stream.
    (response as { source: { streams: Record<string, unknown>[] } }).source.streams[0] = {
      index: 0, type: 'video', codec: 'hevc', profile: 'Main 10', language: '',
      default: true, forced: false, width: 3840, height: 2160,
      bit_depth: 10, level: 153, color_transfer: 'smpte2084',
    };
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(response, 201));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test', fixedBearerToken('secret'));

    const session = await resolver.resolve(media, capabilities, undefined, { mode: 'direct' });

    expect(session.sourceInfo.streams[0]).toEqual(expect.objectContaining({
      bitDepth: 10,
      level: 153,
      colorTransfer: 'smpte2084',
    }));
  });

  it('leaves level and colour transfer undefined on a server that does not report them', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(sessionResponse(), 201));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test', fixedBearerToken('secret'));

    const session = await resolver.resolve(media, capabilities, undefined, { mode: 'direct' });

    expect(session.sourceInfo.streams[0].level).toBeUndefined();
    expect(session.sourceInfo.streams[0].colorTransfer).toBeUndefined();
  });

  it('reports what the source carries and what was served', async () => {
    const response = sessionResponse();
    const typed = response as {
      source: { streams: Record<string, unknown>[] };
      output: { video: Record<string, unknown> };
    };
    typed.source.streams[0] = {
      index: 0, type: 'video', codec: 'hevc', profile: 'Main 10', language: '',
      default: true, forced: false, width: 3840, height: 2160,
      bit_depth: 10, level: 153, color_transfer: 'smpte2084',
      dolby_vision_profile: 5, dolby_vision_compatibility: 0,
    };
    // 0.32.12's downconvert: the encoder emits 8-bit bt709 regardless of source.
    typed.output.video = {
      source_stream: 0, transform: 'transcode', codec: 'h264', profile: 'High',
      width: 1920, height: 1080, bit_depth: 8, level: 40, color_transfer: 'bt709',
    };
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(response, 201));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test', fixedBearerToken('secret'));

    const session = await resolver.resolve(media, { ...capabilities, videoBitDepth: 10, dolbyVision: [5, 8] }, undefined, { mode: 'direct' });

    // Source: PQ, 10-bit, Dolby Vision profile 5.
    expect(session.sourceInfo.streams[0]).toEqual(expect.objectContaining({
      bitDepth: 10, colorTransfer: 'smpte2084', dolbyVisionProfile: 5, dolbyVisionCompatibility: 0,
    }));
    // Served: downconverted. The disagreement is the diagnostic.
    expect(session.output.video).toEqual(expect.objectContaining({
      transform: 'transcode', bitDepth: 8, colorTransfer: 'bt709', level: 40,
    }));
  });

  it('carries the container actually served, which the request could never tell us', async () => {
    const response = sessionResponse();
    const typed = response as { source: Record<string, unknown>; output: Record<string, unknown> };
    typed.source.container = 'matroska';
    typed.output.container = 'mpegts';
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(response, 201));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test', fixedBearerToken('secret'));

    const session = await resolver.resolve(media, capabilities, undefined, { mode: 'remux', container: 'mpegts' });

    // Asking for a segment container and never seeing what came back was the
    // one instruction with no confirmation anywhere in the response.
    expect(session.output.container).toBe('mpegts');
    expect(session.sourceInfo.container).toBe('matroska');
  });

  it('treats a container the server could not name as absent, not as empty', async () => {
    const response = sessionResponse();
    const typed = response as { source: Record<string, unknown>; output: Record<string, unknown> };
    typed.source.container = '';
    typed.output.container = '';
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(response, 201));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test', fixedBearerToken('secret'));

    const session = await resolver.resolve(media, capabilities, undefined, { mode: 'direct' });

    expect(session.output.container).toBeUndefined();
    expect(session.sourceInfo.container).toBeUndefined();
  });

  it('declares whether the source is a manifest, so a native player need not sniff', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(sessionResponse(), 201));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test', fixedBearerToken('secret'));

    const session = await resolver.resolve(media, capabilities, undefined, { mode: 'direct' });

    // The fixture serves application/vnd.apple.mpegurl.
    expect(session.source.isManifest).toBe(true);
  });

  it('declares progressive media as not a manifest', async () => {
    const response = sessionResponse();
    (response as { stream: Record<string, unknown> }).stream = {
      mime_type: 'video/mp4', url: '/api/v1/playback/stream/session-1', subtitle_url: null,
    };
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(response, 201));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test', fixedBearerToken('secret'));

    const session = await resolver.resolve(media, capabilities, undefined, { mode: 'direct' });

    expect(session.source.isManifest).toBe(false);
  });

  it('keeps a configured reverse-proxy prefix on returned capability URLs', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(sessionResponse(), 201));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('/macha', fixedBearerToken('secret'));

    const session = await resolver.resolve(media, capabilities, undefined, { mode: 'direct' });

    expect((fetchMock.mock.calls[0][0] as string).split('?')[0]).toBe('/macha/api/v1/playback/sessions');
    expect(session.source.url).toBe('/macha/api/v1/playback/stream/session-1/cap/1/master.m3u8');
  });

  it('sends seek-only PATCHes without preferences so the server can use its fast path', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(sessionResponse({ seek_ms: 42000 })));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test', fixedBearerToken('secret'));

    const session = await resolver.update('session-1', { seekMs: 42_000 });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://node.test/api/v1/playback/sessions/session-1');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({ seek_ms: 42_000 });
    expect(session.seekMs).toBe(42_000);
  });

  it('makes playback PATCH requests cancellable', async () => {
    let requestSignal: AbortSignal | undefined;
    const fetchMock = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
      requestSignal = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        requestSignal?.addEventListener('abort', () => reject(requestSignal?.reason), { once: true });
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test', fixedBearerToken('secret'));
    const controller = new AbortController();

    const request = resolver.update('session-1', { seekMs: 42_000 }, controller.signal);
    controller.abort(new DOMException('superseded', 'AbortError'));

    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    expect(requestSignal).toBe(controller.signal);
  });

  it('sends subtitle-only PATCHes without an implicit seek', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(sessionResponse({
      stream: {
        mime_type: 'application/vnd.apple.mpegurl',
        url: '/api/v1/playback/stream/session-1/cap/1/master.m3u8',
        subtitle_url: '/api/v1/playback/stream/session-1/cap/1/subtitle-5/manifest.json',
      },
      selection: { video_stream: 0, audio_stream: 1, subtitle_stream: 5 },
    })));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test', fixedBearerToken('secret'));

    await resolver.update('session-1', {
      preferences: { subtitleStream: 5, subtitleLanguage: '' },
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      preferences: { subtitle_stream: 5, subtitle_language: '' },
    });
  });

  it('sends an explicit Direct preference even when the server options omitted Direct', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(sessionResponse({
      mode: 'direct',
      preferences: {
        mode: 'direct', max_height: null, max_bitrate: null,
        audio_stream: null, subtitle_stream: null, audio_language: '', subtitle_language: '',
      },
      stream: {
        mime_type: 'video/x-matroska',
        url: '/api/v1/playback/stream/session-1/direct',
        subtitle_url: null,
      },
      options: {
        ...sessionResponse().options,
        modes: ['remux', 'transcode'],
      },
    })));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test', fixedBearerToken('secret'));

    const session = await resolver.update('session-1', { preferences: { mode: 'direct' } });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ preferences: { mode: 'direct' } });
    expect(session.preferences.mode).toBe('direct');
    expect(session.mode).toBe('direct');
  });

  it('maps PATCH controls to the server field names', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(sessionResponse({
      mode: 'transcode',
      stream: {
        mime_type: 'application/vnd.apple.mpegurl',
        url: '/api/v1/playback/stream/session-1/cap/2/master.m3u8',
        subtitle_url: '/api/v1/playback/stream/session-1/cap/2/subtitle-5/manifest.json',
      },
      selection: { video_stream: 0, audio_stream: 2, subtitle_stream: 5 },
      preferences: {
        mode: 'transcode', max_height: 720, max_bitrate: 4_000_000,
        audio_stream: 2, subtitle_stream: 5, audio_language: '', subtitle_language: '',
      },
    })));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test', fixedBearerToken('secret'));

    const session = await resolver.update('session-1', {
      seekMs: 5_040_000,
      mediaId: 'file:def',
      preferences: {
        mode: 'transcode',
        maxHeight: 720,
        maxBitrate: 4_000_000,
        audioStream: 2,
        subtitleStream: 5,
      },
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://node.test/api/v1/playback/sessions/session-1');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({
      preferences: {
        mode: 'transcode',
        max_height: 720,
        max_bitrate: 4_000_000,
        audio_stream: 2,
        subtitle_stream: 5,
      },
      seek_ms: 5_040_000,
      media_id: 'file:def',
    });
    expect(session.source.subtitleUrl).toBe('http://node.test/api/v1/playback/stream/session-1/cap/2/subtitle-5/manifest.json');
  });

  it('deletes the playback session explicitly', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test', fixedBearerToken('secret'));

    await resolver.stop('session-1');

    expect(fetchMock).toHaveBeenCalledWith(
      'http://node.test/api/v1/playback/sessions/session-1',
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('can keep the DELETE alive during browser navigation teardown', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test', fixedBearerToken('secret'));

    await resolver.stop('session-1', { keepalive: true });

    expect(fetchMock).toHaveBeenCalledWith(
      'http://node.test/api/v1/playback/sessions/session-1',
      expect.objectContaining({ method: 'DELETE', keepalive: true }),
    );
  });

  it('surfaces structured server playback errors without object coercion', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({
      error: {
        code: 'media_unavailable',
        message: 'No playable media source',
      },
    }, 409));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test', fixedBearerToken('secret'));

    await expect(resolver.resolve(media, capabilities, undefined, { mode: 'direct' })).rejects.toMatchObject({
      message: 'Macha playback request failed: No playable media source',
      status: 409,
      code: 'media_unavailable',
    });
  });

});

describe('quality caps and copy instructions', () => {
  it('upgrades a copy to a transcode when the viewer caps quality', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse(sessionResponse(), 201));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test', fixedBearerToken('secret'));

    // Copy passes the encoded stream through untouched, so there is no step
    // at which a cap could apply; the server returns 400 rather than ignore
    // one. Asking to cap quality is asking to re-encode.
    await resolver.resolve(media, capabilities, undefined, {
      mode: 'remux', video: 'copy', audio: 'copy', maxHeight: 720,
    });

    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body)) as { preferences: Record<string, unknown> };
    expect(body.preferences).toMatchObject({ mode: 'transcode', video: 'transcode', audio: 'copy', max_height: 720 });
  });

  describe('reconcileQualityCaps', () => {
    // The node's rules, from `playback.cpp`: direct refuses any cap; a remux
    // refuses any re-encode, which a bitrate cap always is and a height cap
    // only below the source's height.
    it('makes a remux with a bitrate cap a transcode that still copies the audio', () => {
      expect(reconcileQualityCaps({ mode: 'remux', maxBitrate: 4_000_000 }, { sourceHeight: 720 }))
        .toEqual({ mode: 'transcode', video: 'transcode', audio: 'copy', maxBitrate: 4_000_000 });
    });

    it('makes a remux capped below the source a transcode, and leaves one capped at or above it', () => {
      expect(reconcileQualityCaps({ mode: 'remux', maxHeight: 720 }, { sourceHeight: 1080 }))
        .toMatchObject({ mode: 'transcode', video: 'transcode', audio: 'copy' });
      const legal = { mode: 'remux', video: 'copy', maxHeight: 1080 } as const;
      expect(reconcileQualityCaps(legal, { sourceHeight: 1080 })).toBe(legal);
      expect(reconcileQualityCaps({ ...legal, maxBitrate: 1 }, { sourceHeight: 1080 })).toMatchObject({ mode: 'transcode' });
      expect(reconcileQualityCaps({ ...legal, mode: 'direct' }, { sourceHeight: 1080 })).toMatchObject({ mode: 'transcode' });
    });

    it('leaves a remux with a height cap alone when the source height is not known', () => {
      // A recovery restates a session's preferences, and the node accepted
      // these: re-encoding would cost the viewer quality for nothing.
      const restated = { mode: 'remux', maxHeight: 1080 } as const;
      expect(reconcileQualityCaps(restated)).toBe(restated);
    });

    it('keeps an audio instruction the caller gave', () => {
      expect(reconcileQualityCaps({ mode: 'remux', audio: 'transcode', maxBitrate: 1 })).toMatchObject({ audio: 'transcode' });
    });

    it('reads what is playing for an update that names no mode', () => {
      expect(reconcileQualityCaps({ maxHeight: 720 }, { mode: 'direct', video: 'copy', sourceHeight: 1080 }))
        .toEqual({ mode: 'transcode', video: 'transcode', maxHeight: 720 });
      // A transcode that copies the video keeps its audio instruction, so no mode is named.
      expect(reconcileQualityCaps({ maxHeight: 720 }, { mode: 'transcode', video: 'copy', sourceHeight: 1080 }))
        .toEqual({ video: 'transcode', maxHeight: 720 });
      const already = { maxHeight: 720 };
      expect(reconcileQualityCaps(already, { mode: 'transcode', video: 'transcode', sourceHeight: 1080 })).toBe(already);
    });

    it('does nothing where a cap is lifted', () => {
      const lifted = { maxHeight: null, maxBitrate: null };
      expect(reconcileQualityCaps(lifted, { mode: 'remux', video: 'copy', sourceHeight: 1080 })).toBe(lifted);
    });
  });

  it('turns a capped direct instruction into a transcode', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse(sessionResponse(), 201));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test', fixedBearerToken('secret'));

    await resolver.resolve(media, capabilities, undefined, { mode: 'direct', maxBitrate: 4_000_000 });

    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body)) as { preferences: Record<string, unknown> };
    expect(body.preferences).toMatchObject({ mode: 'transcode', video: 'transcode' });
  });

  it('leaves an uncapped copy instruction alone', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse(sessionResponse(), 201));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test', fixedBearerToken('secret'));

    await resolver.resolve(media, capabilities, undefined, { mode: 'direct', video: 'copy', audio: 'copy' });

    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body)) as { preferences: Record<string, unknown> };
    expect(body.preferences).toMatchObject({ mode: 'direct', video: 'copy', audio: 'copy' });
  });
});

describe('asking a node whether a session is alive', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('gives up after its own bound on a node that never answers, as could-not-tell', async () => {
    // It sits in front of a failover. Unbounded, a node that dropped off the
    // network held the question for as long as the platform let the connection
    // hang, and that wait was the viewer's.
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    })));
    const resolver = new MachaPlaybackResolver('http://node.test');

    const asked = resolver.sessionAlive('s1');
    const settled = expect(asked).rejects.toBeInstanceOf(MachaConnectionError);
    await vi.advanceTimersByTimeAsync(SESSION_LIVENESS_TIMEOUT_MS);
    await settled;
  });

  it('answers gone on 404 and alive on 200, untouched by the bound', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: 'not_found', message: 'gone' } }), { status: 404, headers: { 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify(sessionResponse()), { status: 200, headers: { 'Content-Type': 'application/json' } })));
    const resolver = new MachaPlaybackResolver('http://node.test');
    expect(await resolver.sessionAlive('s1')).toBe(false);
    expect(await resolver.sessionAlive('s1')).toBe(true);
  });

  it('abandons the question on its signal, as an abort and never as gone', async () => {
    let requestSignal: AbortSignal | undefined;
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      requestSignal = init?.signal ?? undefined;
      init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    })));
    const resolver = new MachaPlaybackResolver('http://node.test');
    const controller = new AbortController();

    const asked = resolver.sessionAlive('s1', controller.signal);
    await vi.waitFor(() => expect(requestSignal).toBeDefined());
    controller.abort();

    await expect(asked).rejects.toMatchObject({ name: 'AbortError' });
    expect(requestSignal?.aborted).toBe(true);
  });
});

describe('MachaPlaybackResolver against a node that chooses nothing (server 0.58.0)', () => {
  afterEach(() => vi.unstubAllGlobals());

  const choiceRequired = (choice: string, choices: Array<number | string>) => jsonResponse({
    error: { code: 'choice_required', message: `name a ${choice}`, choice, choices },
  }, 400);

  it('answers an open choice once with the first the node offers, as a new request', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(choiceRequired('audio_stream', [1, 2]))
      .mockResolvedValueOnce(jsonResponse(sessionResponse(), 201));
    vi.stubGlobal('fetch', fetchMock);

    await new MachaPlaybackResolver('http://node.test').resolve(media, capabilities, undefined, { mode: 'remux' });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [first, second] = fetchMock.mock.calls as Array<[string, RequestInit]>;
    expect(JSON.parse(String(second![1].body)).preferences).toMatchObject({ mode: 'remux', audio_stream: 1 });
    const key = (url: string) => new URL(url, 'http://node.test').searchParams.get('idempotency_key');
    expect(key(second![0])).toBeTruthy();
    expect(key(second![0])).not.toBe(key(first![0]));
  });

  it('asks each kind of choice once, and gives the error up rather than loop', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(choiceRequired('audio_stream', [1, 2]))
      .mockResolvedValueOnce(choiceRequired('audio_stream', [1, 2]));
    vi.stubGlobal('fetch', fetchMock);

    await expect(new MachaPlaybackResolver('http://node.test').resolve(media, capabilities, undefined, { mode: 'remux' }))
      .rejects.toMatchObject({ code: 'choice_required', choice: 'audio_stream', choices: [1, 2] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('drops a language the media lacks and asks again, rather than fail the play', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ error: { code: 'choice_not_available', message: 'no audio stream in language jpn', choice: 'audio_stream', choices: [1, 2] } }, 400))
      .mockResolvedValueOnce(jsonResponse(sessionResponse(), 201));
    vi.stubGlobal('fetch', fetchMock);

    await new MachaPlaybackResolver('http://node.test').resolve(media, capabilities, undefined, { mode: 'remux', audioLanguage: 'jpn', subtitleLanguage: 'eng' });

    const second = JSON.parse(String((fetchMock.mock.calls[1] as [string, RequestInit])[1].body));
    expect(second.preferences).not.toHaveProperty('audio_language');
    expect(second.preferences).toMatchObject({ subtitle_language: 'eng' });
  });

  it('answers an open choice on a PATCH too', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ error: { code: 'choice_required', message: 'name one', choice: 'container', choices: ['fmp4', 'mpegts'] } }, 400))
      .mockResolvedValueOnce(jsonResponse(sessionResponse(), 200));
    vi.stubGlobal('fetch', fetchMock);

    await new MachaPlaybackResolver('http://node.test').update('session-1', { preferences: { mode: 'transcode' } });

    const second = JSON.parse(String((fetchMock.mock.calls[1] as [string, RequestInit])[1].body));
    expect(second.preferences).toMatchObject({ mode: 'transcode', container: 'fmp4' });
  });

  it('reads a session that no longer carries item_id, media_ids or can_switch_media', async () => {
    const wire = sessionResponse() as Record<string, any>;
    delete wire.item_id;
    const { media_ids: _ids, can_switch_media: _switch, ...options } = wire.options;
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ ...wire, options }, 201)));

    const session = await new MachaPlaybackResolver('http://node.test').resolve(media, capabilities, undefined, { mode: 'remux' });

    expect(session.options.mediaIds).toEqual([]);
    expect(session.options.canSwitchMedia).toBe(false);
    expect(session.mediaId).toBe('file:abc');
  });
});

describe('closing by the signed stream URL on a page exit', () => {
  afterEach(() => vi.unstubAllGlobals());
  const streamUrl = 'http://node.test/api/v1/playback/sessions/s-1/stream/tok-9/master.m3u8';

  it('finds the close route under a signed stream URL, and nothing under any other', () => {
    expect(signedCloseUrl(streamUrl)).toBe('http://node.test/api/v1/playback/sessions/s-1/stream/tok-9/close');
    expect(signedCloseUrl('http://node.test/api/v1/playback/sessions/s-1/stream/tok-9/seg/3.m4s?x=1')).toBe('http://node.test/api/v1/playback/sessions/s-1/stream/tok-9/close');
    expect(signedCloseUrl('http://node.test/movie.mkv')).toBeUndefined();
  });

  it('sends a close with no Authorization beside the signed-in DELETE, only on a page exit', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test', fixedBearerToken('secret'));

    await resolver.stop('s-1', { keepalive: true, streamUrl });
    const calls = fetchMock.mock.calls as Array<[string, RequestInit]>;
    const close = calls.find(([url]) => url.endsWith('/close'));
    expect(close?.[1]).toMatchObject({ method: 'POST', keepalive: true });
    expect(new Headers(close?.[1].headers).get('Authorization')).toBeNull();
    expect(close?.[1].body).toBeUndefined();
    const del = calls.find(([, init]) => init.method === 'DELETE');
    expect(new Headers(del?.[1].headers).get('Authorization')).toBe('Bearer secret');

    fetchMock.mockClear();
    await resolver.stop('s-1', { streamUrl });
    expect((fetchMock.mock.calls as Array<[string]>).some(([url]) => url.endsWith('/close'))).toBe(false);
  });
});

describe('a start that reports progress (server 0.69.0, start=async)', () => {
  afterEach(() => { vi.unstubAllGlobals(); resetMachaHost(); });
  const start = (stage: string, seq: number, extra: Record<string, unknown> = {}) => ({ stage, progress_seq: seq, elapsed_ms: seq * 1000, ...extra });
  const pending = (seq: number, stage = 'preroll') => ({ ...sessionResponse(), start: start(stage, seq, { preroll_decoded_ms: seq * 100, preroll_total_ms: 5005 }), stream: { url: null, close_url: '/api/v1/playback/sessions/session-1/stream/tok/close', mime_type: 'application/vnd.apple.mpegurl' } });
  const ready = () => ({ ...sessionResponse(), start: start('ready', 9) });

  it('follows the start to ready, reporting each step, without an elapsed budget', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(pending(1, 'planning'), 202))
      .mockResolvedValueOnce(jsonResponse(pending(2)))
      .mockResolvedValueOnce(jsonResponse(ready()));
    vi.stubGlobal('fetch', fetchMock);
    const seen: string[] = [];
    const session = await new MachaPlaybackResolver('http://node.test').resolve(media, capabilities, 2_008_000, { mode: 'transcode' }, {
      asyncStart: { noProgressMs: 15_000, waitMaxMs: 25_000 },
      onStartProgress: (progress) => seen.push(`${progress.kind}:${progress.stage}:${progress.progressSeq}`),
    });
    expect(session.source.url).toBe('http://node.test/api/v1/playback/stream/session-1/cap/1/master.m3u8');
    expect(seen).toEqual(['start:planning:1', 'start:preroll:2', 'start:ready:9']);
    const urls = (fetchMock.mock.calls as Array<[string]>).map(([url]) => url);
    expect(urls[0]).toContain('start=async');
    // Long-polls ask for at most 15 s, under the node's 25 s cap.
    expect(urls[1]).toContain('after=1');
    expect(urls[1]).toContain('wait_ms=15000');
  });

  it('abandons a start whose progress has stopped, freeing its slot', async () => {
    let clock = 0;
    configureMachaHost({ now: () => clock });
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'DELETE') return new Response(null, { status: 204 });
      if (init?.method === 'POST') return jsonResponse(pending(3), 202);
      clock += 10_000; // each long-poll answers unchanged, ten seconds on
      return jsonResponse(pending(3));
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(new MachaPlaybackResolver('http://node.test').resolve(media, capabilities, 0, { mode: 'transcode' }, {
      asyncStart: { noProgressMs: 15_000 },
    })).rejects.toMatchObject({ status: 504, code: START_NO_PROGRESS_CODE });
    expect(fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'DELETE')).toBe(true);
  });

  it('keeps waiting on a slow start that is still progressing', async () => {
    let clock = 0;
    configureMachaHost({ now: () => clock });
    let seq = 1;
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return jsonResponse(pending(1), 202);
      clock += 10_000;
      seq += 1;
      return jsonResponse(seq >= 5 ? ready() : pending(seq)); // 40 s, far past any elapsed budget
    });
    vi.stubGlobal('fetch', fetchMock);
    const session = await new MachaPlaybackResolver('http://node.test').resolve(media, capabilities, 0, { mode: 'transcode' }, { asyncStart: { noProgressMs: 15_000 } });
    expect(session.sessionId).toBe('session-1');
  });

  it('throws a failed start as the error a blocking start would have', async () => {
    const failed = { ...pending(4), start: start('failed', 4, { error: { code: 'playback_pipeline_start_failed', message: 'timed out', start_stage: 'encoding' } }) };
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(jsonResponse(pending(1), 202))
      .mockResolvedValueOnce(jsonResponse(failed)));
    await expect(new MachaPlaybackResolver('http://node.test').resolve(media, capabilities, 0, { mode: 'transcode' }, { asyncStart: { noProgressMs: 15_000 } }))
      .rejects.toMatchObject({ status: 503, code: 'playback_pipeline_start_failed', detail: 'timed out' });
  });

  it('follows a change while the current generation plays, and answers the new one when ready', async () => {
    const changing = { ...sessionResponse(), pending: { start: start('encoding', 1) } };
    const changed = { ...sessionResponse(), stream: { ...sessionResponse().stream, url: '/api/v1/playback/stream/session-1/cap/2/master.m3u8' } };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(changing, 202))
      .mockResolvedValueOnce(jsonResponse(changed));
    vi.stubGlobal('fetch', fetchMock);
    const seen: string[] = [];
    const session = await new MachaPlaybackResolver('http://node.test').update('session-1', { preferences: { mode: 'transcode' } }, undefined, {
      asyncStart: { noProgressMs: 15_000 }, onStartProgress: (progress) => seen.push(`${progress.kind}:${progress.stage}`),
    });
    expect((fetchMock.mock.calls[0] as [string])[0]).toContain('start=async');
    expect(session.source.url).toContain('/cap/2/');
    expect(seen).toEqual(['change:encoding', 'change:ready']);
  });

  it('abandons a pending change when the caller gives it up, leaving the old one playing', async () => {
    const changing = { ...sessionResponse(), pending: { start: start('encoding', 1) } };
    const controller = new AbortController();
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') return jsonResponse(changing, 202);
      if (init?.method === 'DELETE') return new Response(null, { status: 204 });
      controller.abort();
      throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(new MachaPlaybackResolver('http://node.test').update('session-1', { preferences: { mode: 'transcode' } }, controller.signal, { asyncStart: { noProgressMs: 15_000 } }))
      .rejects.toBeTruthy();
    const deleted = (fetchMock.mock.calls as Array<[string, RequestInit?]>).find(([, init]) => init?.method === 'DELETE');
    expect(deleted?.[0]).toMatch(/\/sessions\/session-1\/pending$/);
  });

  /** A node that accepts a start (or change), then answers each long-poll in turn; the last repeats. */
  const pollsAnswer = (accepted: unknown, polls: Array<() => Response>) => {
    let asked = 0;
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST' || init?.method === 'PATCH') return jsonResponse(accepted, 202);
      if (init?.method === 'DELETE') return new Response(null, { status: 204 });
      asked += 1;
      return polls[Math.min(asked, polls.length) - 1]!();
    });
    vi.stubGlobal('fetch', fetchMock);
    return {
      asked: () => asked,
      deleted: () => (fetchMock.mock.calls as Array<[string, RequestInit?]>).filter(([, init]) => init?.method === 'DELETE').map(([url]) => url),
    };
  };
  const dropped = (): Response => { throw new TypeError('Failed to fetch'); };
  const gateway = () => new Response('<html>Gateway Time-out</html>', { status: 504 });

  it.each([['a dropped connection', dropped], ['a proxy that gave up on it', gateway]])('asks a long-poll cut by %s again', async (_name, cut) => {
    const node = pollsAnswer(pending(1), [cut, () => jsonResponse(pending(2)), cut, () => jsonResponse(ready())]);
    const session = await new MachaPlaybackResolver('http://node.test').resolve(media, capabilities, 0, { mode: 'transcode' }, { asyncStart: { noProgressMs: 15_000 } });
    expect(session.sessionId).toBe('session-1');
    expect(node.asked()).toBe(4);
    expect(node.deleted()).toEqual([]);
  });

  it('gives a start up when two long-polls in a row get no answer, and drops it on the node', async () => {
    const node = pollsAnswer(pending(1), [dropped]);
    await expect(new MachaPlaybackResolver('http://node.test').resolve(media, capabilities, 0, { mode: 'transcode' }, { asyncStart: { noProgressMs: 15_000 } }))
      .rejects.toMatchObject({ name: 'MachaConnectionError' });
    expect(node.asked()).toBe(2);
    expect(node.deleted()).toEqual(['http://node.test/api/v1/playback/sessions/session-1']);
  });

  it('drops a pending change the node answers with an error, and only the change', async () => {
    const node = pollsAnswer({ ...sessionResponse(), pending: { start: start('encoding', 1) } }, [() => jsonResponse({ error: { code: 'internal', message: 'no' } }, 500)]);
    await expect(new MachaPlaybackResolver('http://node.test').update('session-1', { preferences: { mode: 'transcode' } }, undefined, { asyncStart: { noProgressMs: 15_000 } }))
      .rejects.toMatchObject({ status: 500 });
    expect(node.asked()).toBe(1);
    expect(node.deleted()).toEqual(['http://node.test/api/v1/playback/sessions/session-1/pending']);
  });

  it('sends no close for a start the node no longer has', async () => {
    const node = pollsAnswer(pending(1), [() => jsonResponse({ error: { code: 'not_found', message: 'gone' } }, 404)]);
    await expect(new MachaPlaybackResolver('http://node.test').resolve(media, capabilities, 0, { mode: 'transcode' }, { asyncStart: { noProgressMs: 15_000 } }))
      .rejects.toMatchObject({ status: 404 });
    expect(node.deleted()).toEqual([]);
  });

  it('closes a pending start by its signed URL on a page exit', async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST' && !url.endsWith('/close')) return jsonResponse(pending(1), 202);
      if (url.endsWith('/close') || init?.method === 'DELETE') return new Response(null, { status: 204 });
      await held;
      return jsonResponse(ready());
    });
    vi.stubGlobal('fetch', fetchMock);
    const resolver = new MachaPlaybackResolver('http://node.test');
    const starting = resolver.resolve(media, capabilities, 0, { mode: 'transcode' }, { asyncStart: { noProgressMs: 15_000 } });
    await vi.waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2));
    resolver.closePendingForPageExit();
    const close = (fetchMock.mock.calls as Array<[string, RequestInit?]>).find(([url]) => url.endsWith('/close'));
    expect(close?.[0]).toBe('http://node.test/api/v1/playback/sessions/session-1/stream/tok/close');
    expect(close?.[1]).toMatchObject({ method: 'POST', keepalive: true });
    release();
    await starting;
  });
});
