import { describe, expect, it, vi } from 'vitest';
import type { PlaybackMediaFacts } from '../api/PlaybackFactsApi.js';
import { MachaConnectionError } from '../api/serverConnection.js';
import { MachaPlaybackError } from '../playback/MachaPlaybackResolver.js';
import type { PlaybackSession } from '../playback/PlaybackResolver.js';
import { memoryStorage } from '../runtime/host.js';
import { DownloadStore } from '../state/downloads.js';
import type { MediaSummary } from '../types.js';
import { DownloadQueue, type DownloadFile, type DownloadTransferOptions, type DownloadedFile } from './DownloadQueue.js';

const film = (id: string, mediaIds = [`macha:${id}`]): MediaSummary => ({ id, kind: 'movie', title: id, mediaIds });

/** Facts for a file this device plays direct, or cannot. */
const file = (mediaId: string, codec = 'h264'): PlaybackMediaFacts => ({
  mediaId,
  profile: {
    container: 'mov,mp4', durationMs: 60_000, bitrate: 1_000_000,
    streams: [
      { index: 0, type: 'video', codec, default: true, width: 1920, height: 1080 },
      { index: 1, type: 'audio', codec: 'aac', default: true, channels: 2 },
    ],
  } as unknown as PlaybackMediaFacts['profile'],
  operations: {
    direct: true, copyIntoFmp4: { video: true, audio: true }, copyIntoMpegts: { video: true, audio: true },
    transcodeVideo: true, transcodeAudio: true,
  },
});

interface Transfer {
  url: string;
  file: DownloadFile;
  options: DownloadTransferOptions;
  finish(result?: Partial<DownloadedFile>): void;
  fail(error?: unknown): void;
}

function fixture(options: { otherFiles?: () => ReadonlySet<string> | undefined; storage?: ReturnType<typeof memoryStorage> } = {}) {
  const storage = options.storage ?? memoryStorage();
  const clock = { now: 0 };
  let wall = 0;
  const store = new DownloadStore('c', storage, () => (wall += 1));
  const disk = new Map<string, DownloadFile>();
  const transfers: Transfer[] = [];
  const calls: string[] = [];
  const cluster = { facts: undefined as PlaybackMediaFacts[] | undefined, down: false, refuse: undefined as unknown };
  const timers: Array<{ run: () => void; ms: number; live: boolean }> = [];
  const after = (ms: number, run: () => void) => {
    const timer = { run, ms, live: true };
    timers.push(timer);
    return () => { timer.live = false; };
  };
  /** The one timer that is set goes off. */
  const ring = () => {
    const [timer, ...others] = timers.filter(({ live }) => live);
    expect(others).toEqual([]);
    timer!.live = false;
    timer!.run();
  };
  const files = {
    fetch: (url: string, target: DownloadFile, transfer: DownloadTransferOptions) => {
      disk.set(target.name, target);
      if (target.kind === 'artwork') return Promise.resolve({ uri: `file:///artwork/${target.name}` });
      return new Promise<DownloadedFile>((resolve, reject) => {
        transfer.signal.addEventListener('abort', () => reject(new Error('aborted')));
        transfers.push({
          url, file: target, options: transfer,
          finish: (result) => resolve({ uri: `file:///media/${target.name}`, bytes: 100, ...result }),
          fail: (error = new Error('broke')) => reject(error),
        });
      });
    },
    list: async () => { calls.push('list'); return [...disk.values()]; },
    remove: async (target: DownloadFile) => { disk.delete(target.name); },
  };
  const facts = vi.fn(async ({ itemId }: { itemId?: string }) => {
    if (cluster.down) throw new MachaConnectionError();
    return cluster.facts ?? [file(`macha:${itemId}`)];
  });
  const resolve = vi.fn(async (media: MediaSummary, _capabilities: unknown, _seek?: number, preferences?: { mediaId?: string }) => {
    calls.push(`create ${media.id}`);
    if (cluster.down) throw new MachaConnectionError();
    if (cluster.refuse) throw cluster.refuse;
    return {
      sessionId: `s-${media.id}`,
      mediaId: preferences?.mediaId ?? media.mediaIds[0],
      source: { url: `http://n/${media.id}`, sizeBytes: 100 },
      sourceInfo: { path: `/films/${media.id}.MKV` },
    } as unknown as PlaybackSession;
  });
  const stop = vi.fn(async (id: string) => { calls.push(`stop ${id}`); });
  const recordTransfer = vi.fn();
  const queue = new DownloadQueue({
    store, files, facts: { facts }, sessions: { resolve, stop },
    artworkUrls: (ref) => [{ url: `http://n/art/${ref.id}`, requiresAuthorization: false }] as never,
    capabilities: () => ({ containers: ['mp4'], videoCodecs: ['h264'], audioCodecs: ['aac'] }) as never,
    otherFiles: options.otherFiles ?? (() => new Set()),
    recordTransfer,
    now: () => clock.now,
    after,
  });
  const settle = async () => { for (let turn = 0; turn < 40; turn += 1) await Promise.resolve(); };
  const state = (id: string) => store.get(`macha:${id}`)?.state;
  return { storage, clock, store, disk, transfers, calls, cluster, facts, resolve, stop, recordTransfer, queue, settle, state, timers, ring };
}

describe('DownloadQueue', () => {
  it('fetches the original through a direct session, saves it, and closes the session', async () => {
    const f = fixture();
    const media = { ...film('a'), artwork: { poster: { id: 'p', mimeType: 'image/jpeg' } } } as MediaSummary;
    expect(f.queue.enqueue([media])).toBe(1);
    await f.settle();
    expect(f.resolve.mock.calls[0]![3]).toEqual({ mode: 'direct', video: 'copy', audio: 'copy', mediaId: 'macha:a' });
    expect(f.transfers[0]).toMatchObject({ url: 'http://n/a', file: { kind: 'media', name: 'macha_a.mkv' } });
    expect(f.queue.getSnapshot().active).toBe('macha:a');
    f.transfers[0]!.finish();
    await f.settle();
    expect(f.store.get('macha:a')).toMatchObject({
      state: 'complete', fileId: 'macha:a', localUri: 'file:///media/macha_a.mkv', artworkUri: 'file:///artwork/macha_a.img', bytesTotal: 100,
    });
    expect(f.stop).toHaveBeenCalledExactlyOnceWith('s-a');
    expect(f.queue.getSnapshot().active).toBeUndefined();
  });

  it('runs one at a time, in order', async () => {
    const f = fixture();
    f.queue.enqueue([film('a'), film('b')]);
    await f.settle();
    expect(f.transfers).toHaveLength(1);
    f.transfers[0]!.finish();
    await f.settle();
    expect(f.transfers.map((transfer) => transfer.url)).toEqual(['http://n/a', 'http://n/b']);
    expect(f.calls.indexOf('stop s-a')).toBeLessThan(f.calls.indexOf('create b'));
  });

  it('asks again by itself when the cluster had no room, as often as it takes', async () => {
    const f = fixture();
    f.cluster.refuse = new MachaPlaybackError('full', 429, 'session_limit');
    f.queue.enqueue([film('a')]);
    await f.settle();
    expect(f.queue.getSnapshot().held).toBe('busy');
    expect(f.timers.map(({ ms }) => ms)).toEqual([60_000]);
    f.ring();
    await f.settle();
    expect(f.queue.getSnapshot().held).toBe('busy');
    f.cluster.refuse = undefined;
    f.ring();
    await f.settle();
    expect(f.queue.getSnapshot()).toMatchObject({ active: 'macha:a', held: undefined });
    expect(f.timers.filter(({ live }) => live)).toEqual([]);
  });

  it('sets no such timer when stopped, or for a hold that something else ends', async () => {
    const f = fixture();
    f.cluster.refuse = new MachaPlaybackError('full', 429, 'session_limit');
    f.queue.enqueue([film('a')]);
    await f.settle();
    f.queue.stop();
    expect(f.timers.map(({ live }) => live)).toEqual([false]);
    f.cluster.down = true;
    f.queue.resume();
    await f.settle();
    expect(f.queue.getSnapshot().held).toBe('unreachable');
    expect(f.timers).toHaveLength(1);
  });

  it.each([
    ['as it starts', 1],
    ['when it is complete', 2],
  ])('holds when the device will not save the record %s, and goes on at resume', async (_when, refusedAt) => {
    const f = fixture();
    const patch = f.store.patch.bind(f.store);
    let patches = 0;
    let full = true;
    vi.spyOn(f.store, 'patch').mockImplementation((...change) => {
      patches += 1;
      if (full && patches >= refusedAt) throw new Error('QuotaExceededError');
      return patch(...change);
    });
    f.queue.enqueue([film('a')]);
    await f.settle();
    f.transfers[0]?.finish();
    await f.settle();
    expect(f.queue.getSnapshot()).toMatchObject({ active: undefined, held: 'storage' });
    expect([...f.disk.keys()]).toEqual([]);
    full = false;
    f.queue.resume();
    await f.settle();
    f.transfers.at(-1)!.finish();
    await f.settle();
    expect(f.state('a')).toBe('complete');
    expect(f.queue.getSnapshot().held).toBeUndefined();
  });

  it('sweeps again at resume when the first sweep could not read the records', async () => {
    const f = fixture();
    vi.spyOn(f.store, 'fileNames').mockImplementationOnce(() => { throw new Error('QuotaExceededError'); });
    f.queue.enqueue([film('a')]);
    await f.settle();
    expect(f.queue.getSnapshot().held).toBe('storage');
    f.queue.resume();
    await f.settle();
    expect(f.calls).toEqual(['list', 'create a']);
  });

  it('takes a title once, whichever of its files it was', async () => {
    const f = fixture();
    expect(f.queue.enqueue([film('a', ['macha:a', 'macha:a2'])], { mediaId: 'macha:a2' })).toBe(1);
    expect(f.queue.enqueue([film('a', ['macha:a', 'macha:a2']), film('none', [])])).toBe(0);
  });

  it('fetches the file the viewer chose, and records which', async () => {
    const f = fixture();
    f.cluster.facts = [file('macha:a'), file('macha:a2')];
    f.queue.enqueue([film('a', ['macha:a', 'macha:a2'])], { mediaId: 'macha:a2' });
    await f.settle();
    expect(f.resolve.mock.calls[0]![3]).toMatchObject({ mediaId: 'macha:a2' });
  });

  it('otherwise fetches the file playback would pick, and records that one, not the key', async () => {
    const f = fixture();
    f.cluster.facts = [file('macha:a', 'av1'), file('macha:a2')];
    f.queue.enqueue([film('a', ['macha:a', 'macha:a2'])]);
    await f.settle();
    f.transfers[0]!.finish();
    await f.settle();
    expect(f.store.get('macha:a')).toMatchObject({ state: 'complete', fileId: 'macha:a2' });
  });

  it('refuses a file this device cannot play as it is, opening no session', async () => {
    const f = fixture();
    f.cluster.facts = [file('macha:a', 'av1')];
    f.queue.enqueue([film('a')]);
    await f.settle();
    expect(f.store.get('macha:a')).toMatchObject({ state: 'failed', failure: { kind: 'not-playable' } });
    expect(f.resolve).not.toHaveBeenCalled();
  });

  it('keeps everything queued while nothing answers, and goes on at resume', async () => {
    const f = fixture();
    f.cluster.down = true;
    f.queue.enqueue([film('a'), film('b')]);
    await f.settle();
    expect([f.state('a'), f.state('b')]).toEqual(['queued', 'queued']);
    expect(f.queue.getSnapshot().held).toBe('unreachable');
    expect(f.facts).toHaveBeenCalledTimes(1);
    expect(f.resolve).not.toHaveBeenCalled();
    f.cluster.down = false;
    f.queue.resume();
    expect(f.queue.getSnapshot().held).toBeUndefined();
    await f.settle();
    expect(f.transfers.map((transfer) => transfer.url)).toEqual(['http://n/a']);
  });

  it('waits, and says why, when the cluster has no room or no session to ask with', async () => {
    for (const [error, held] of [
      [Object.assign(new Error('full'), { status: 429, code: 'account_session_limit' }), 'busy'],
      [Object.assign(new Error('signed out'), { notSent: true }), 'signed-out'],
    ] as const) {
      const f = fixture();
      f.cluster.refuse = error;
      f.queue.enqueue([film('a')]);
      await f.settle();
      expect(f.state('a')).toBe('queued');
      expect(f.queue.getSnapshot().held).toBe(held);
    }
  });

  it('fails a title the cluster refuses, with its code, and goes on to the next', async () => {
    const f = fixture();
    f.cluster.refuse = Object.assign(new Error('words'), { status: 422, code: 'source_gone' });
    f.queue.enqueue([film('a')]);
    await f.settle();
    expect(f.store.get('macha:a')).toMatchObject({ state: 'failed', failure: { kind: 'session', code: 'source_gone' } });
    f.cluster.refuse = undefined;
    f.queue.enqueue([film('b')]);
    await f.settle();
    expect(f.state('b')).toBe('downloading');
  });

  it('fails a transfer that broke with the cluster still there, leaving no partial', async () => {
    const f = fixture();
    f.queue.enqueue([film('a')]);
    await f.settle();
    f.transfers[0]!.fail();
    await f.settle();
    expect(f.store.get('macha:a')).toMatchObject({ state: 'failed', failure: { kind: 'transfer' } });
    expect(f.disk.size).toBe(0);
    expect(f.stop).toHaveBeenCalledTimes(1);
  });

  it('keeps a transfer that broke because the connection went', async () => {
    const f = fixture();
    f.queue.enqueue([film('a')]);
    await f.settle();
    f.cluster.down = true;
    f.transfers[0]!.fail();
    await f.settle();
    expect(f.state('a')).toBe('queued');
    expect(f.queue.getSnapshot().held).toBe('unreachable');
    expect(f.disk.size).toBe(0);
  });

  it('cancels at once, leaves no partial, and lets the title be asked for again', async () => {
    const f = fixture();
    f.queue.enqueue([film('a')]);
    await f.settle();
    f.queue.cancel('macha:a');
    expect(f.state('a')).toBeUndefined();
    expect(f.queue.enqueue([film('a')])).toBe(1);
    await f.settle();
    expect(f.stop).toHaveBeenCalledTimes(1);
    expect(f.transfers).toHaveLength(2);
    f.transfers[1]!.finish();
    await f.settle();
    expect(f.state('a')).toBe('complete');
    expect(f.disk.has('macha_a.mkv')).toBe(true);
  });

  it('cancel leaves a finished download alone; remove deletes it and its files', async () => {
    const f = fixture();
    f.queue.enqueue([{ ...film('a'), artwork: { poster: { id: 'p', mimeType: 'image/jpeg' } } } as MediaSummary]);
    await f.settle();
    f.transfers[0]!.finish();
    await f.settle();
    f.queue.cancel('macha:a');
    expect(f.state('a')).toBe('complete');
    await f.queue.remove('macha:a');
    expect(f.state('a')).toBeUndefined();
    expect(f.disk.size).toBe(0);
  });

  it('removes everything, the transfer under way included', async () => {
    const f = fixture();
    f.queue.enqueue([film('a'), film('b')]);
    await f.settle();
    f.transfers[0]!.finish();
    await f.settle();
    await f.queue.removeAll();
    await f.settle();
    expect(f.store.all()).toEqual([]);
    expect(f.disk.size).toBe(0);
  });

  it('retries a failure', async () => {
    const f = fixture();
    f.queue.enqueue([film('a')]);
    await f.settle();
    f.transfers[0]!.fail();
    await f.settle();
    f.queue.retry('macha:a');
    await f.settle();
    expect(f.store.get('macha:a')).toMatchObject({ state: 'downloading' });
    expect(f.store.get('macha:a')!.failure).toBeUndefined();
    expect(f.transfers).toHaveLength(2);
  });

  it('starts an interrupted download again after a restart, but not the one under way', async () => {
    const before = fixture();
    before.queue.enqueue([film('a')]);
    await before.settle();
    const f = fixture({ storage: before.storage });
    expect(f.state('a')).toBe('downloading');
    f.queue.resume();
    await f.settle();
    expect(f.transfers).toHaveLength(1);
    f.queue.resume();
    await f.settle();
    expect(f.transfers).toHaveLength(1);
    expect(f.state('a')).toBe('downloading');
  });

  it('stops without losing the item, and takes it up again', async () => {
    const f = fixture();
    f.queue.enqueue([film('a')]);
    await f.settle();
    f.queue.stop();
    await f.settle();
    expect(f.state('a')).toBe('queued');
    expect(f.stop).toHaveBeenCalledTimes(1);
    f.queue.resume();
    await f.settle();
    expect(f.transfers).toHaveLength(2);
  });

  it('deletes files nothing names, once, before the first download', async () => {
    const f = fixture({ otherFiles: () => new Set(['older.mkv']) });
    for (const name of ['orphan.mkv', 'older.mkv']) f.disk.set(name, { kind: 'media', name });
    f.queue.enqueue([film('a')]);
    await f.settle();
    expect([...f.disk.keys()]).toEqual(['older.mkv', 'macha_a.mkv']);
    f.transfers[0]!.finish();
    await f.settle();
    f.queue.resume();
    await f.settle();
    expect(f.calls.filter((call) => call === 'list')).toHaveLength(1);
    expect(f.calls.indexOf('list')).toBeLessThan(f.calls.indexOf('create a'));
  });

  it('deletes nothing when the host or the store cannot say what is named', async () => {
    const host = fixture({ otherFiles: () => undefined });
    host.disk.set('orphan.mkv', { kind: 'media', name: 'orphan.mkv' });
    host.queue.resume();
    await host.settle();
    expect(host.disk.size).toBe(1);

    const storage = memoryStorage();
    storage.setItem('macha.downloads.v1.c', '{broken');
    const store = fixture({ storage });
    store.disk.set('orphan.mkv', { kind: 'media', name: 'orphan.mkv' });
    store.queue.resume();
    await store.settle();
    expect(store.disk.size).toBe(1);
  });

  it('reports live bytes, notifying no more often than every 400 ms, from a stable snapshot', async () => {
    const f = fixture();
    f.queue.enqueue([film('a')]);
    await f.settle();
    const listener = vi.fn();
    f.queue.subscribe(listener);
    const { onProgress } = f.transfers[0]!.options;
    f.clock.now = 1_000;
    onProgress(10);
    f.clock.now = 1_399;
    onProgress(20);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(f.queue.progressFor('macha:a')).toEqual({ bytesWritten: 20, bytesTotal: 100 });
    f.clock.now = 1_400;
    onProgress(30, 90);
    expect(listener).toHaveBeenCalledTimes(2);
    const snapshot = f.queue.getSnapshot();
    expect(snapshot.live.get('macha:a')).toEqual({ bytesWritten: 30, bytesTotal: 90 });
    expect(f.queue.getSnapshot()).toBe(snapshot);
  });

  it('measures the transfer from its first bytes to its last, unless it fell silent', async () => {
    for (const [gap, samples] of [[10_000, 1], [10_001, 0]] as const) {
      const f = fixture();
      f.queue.enqueue([film('a')]);
      await f.settle();
      const { onProgress } = f.transfers[0]!.options;
      f.clock.now = 500;
      onProgress(10);
      f.clock.now = 500 + gap;
      onProgress(90);
      f.transfers[0]!.finish();
      await f.settle();
      expect(f.recordTransfer).toHaveBeenCalledTimes(samples);
      if (samples) expect(f.recordTransfer).toHaveBeenCalledWith('http://n/a', 80, 10_000);
    }
  });
});
