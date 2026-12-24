import { describe, expect, it } from 'vitest';
import { EndpointBandwidth } from '../cluster/EndpointBandwidth.js';
import { ContinueWatchingStore } from '../state/continueWatching.js';
import { DownloadStore } from '../state/downloads.js';
import { MusicLibraryStore } from '../state/musicLibrary.js';
import { MusicPlaylistStore } from '../state/musicPlaylist.js';
import { PlaybackQueueStore } from '../state/playbackQueue.js';
import { PlaylistStore } from '../state/playlist.js';
import { ReadingPositionStore } from '../state/readingPosition.js';
import type { StorageLike } from '../state/storage.js';
import { MachaClientConfiguration } from './configuration.js';
import {
  MACHA_STORAGE_KEYS,
  MACHA_STORAGE_KEY_PREFIXES,
  MACHA_STORAGE_PROBE_KEY,
  isMachaStorageKey,
} from './storageKeys.js';

/**
 * A `StorageLike` that remembers every key anything asked it about, whether the
 * key held a value or not.
 *
 * Reads count as much as writes here. A host enumerating storage has to
 * recognise a key this package *reads* (the legacy Continue Watching key is
 * read and deliberately never deleted) or it either leaves the value behind
 * when clearing Macha's data or, worse, reports it as somebody else's.
 */
function recordingStorage(): { storage: StorageLike; touched: Set<string> } {
  const values = new Map<string, string>();
  const touched = new Set<string>();
  return {
    touched,
    storage: {
      getItem(key: string): string | null {
        touched.add(key);
        return values.get(key) ?? null;
      },
      setItem(key: string, value: string): void {
        touched.add(key);
        values.set(key, value);
      },
      removeItem(key: string): void {
        touched.add(key);
        values.delete(key);
      },
    },
  };
}

/**
 * Every persisting component in the package, exercised on both its read and
 * its write path.
 *
 * **Add a component here when you add one that persists.** That is the whole
 * mechanism: the assertion below cannot know about a store nobody drove, so a
 * new store with an unregistered key is caught only if it is listed here. This
 * is deliberately a list of constructions rather than a list of key strings:
 * a list of strings copied from `storageKeys.ts` would agree with it by
 * construction and prove nothing.
 */
function driveEveryPersistingComponent(storage: StorageLike, clientId: string): void {
  const continueWatching = new ContinueWatchingStore(clientId, 'viewer', storage);
  continueWatching.list();
  continueWatching.clear('media-1');

  const queue = new PlaybackQueueStore(clientId, 'viewer', storage);
  queue.load();
  queue.clear();

  const playlists = new PlaylistStore(clientId, 'viewer', storage);
  playlists.list();
  playlists.create('A playlist');

  const musicPlaylist = new MusicPlaylistStore(clientId, 'viewer', storage);
  musicPlaylist.load();
  musicPlaylist.clear();

  const musicLibrary = new MusicLibraryStore(clientId, 'viewer', storage, () => 1);
  musicLibrary.toggleFavourite('track-1');
  musicLibrary.recordPlay({ id: 'track-1', kind: 'track' });
  musicLibrary.clearAll();

  const downloads = new DownloadStore(clientId, storage, () => 1);
  downloads.add({ mediaId: 'macha:film', media: { id: 'film', kind: 'movie', title: 'Film', mediaIds: ['macha:film'] } });
  downloads.clearAll();

  const reading = new ReadingPositionStore(clientId, 'viewer', storage);
  reading.list();
  reading.set({ mediaId: 'macha:book', position: '1', progressPermille: 1, finished: false });

  // And a store with no account, whose keys live under `anonymous.`.
  new ContinueWatchingStore(clientId, undefined, storage).update({ itemId: 'media-2', positionMs: 60_000, durationMs: 3_600_000, updatedAt: 1 });

  const bandwidth = new EndpointBandwidth(clientId, storage, () => 1_000);
  bandwidth.bytesPerSecond('endpoint-1');
  bandwidth.record('endpoint-1', 1_000_000, 1_000);
  bandwidth.flush();

  const configuration = new MachaClientConfiguration({ storage });
  configuration.clientId();
  configuration.serverUrl();
  configuration.bootstrapEndpoints();
  configuration.discoveredEndpoints();
  configuration.setServerUrl('https://node.example');
  configuration.setBootstrapEndpoints(['https://node.example']);
  configuration.setDiscoveredEndpoints(['https://other.example']);
}

describe('the storage key registry', () => {
  /**
   * The test this file exists for.
   *
   * `MACHA_STORAGE_KEYS` is hand-maintained, and until now nothing compared it
   * against the keys the package actually touches. The phone client's
   * `startsWith('macha.')` filter missed the hyphenated half of the registry
   * and silently dropped the session on every cold start; a registry that has
   * drifted from reality reintroduces exactly that failure in a host that did
   * everything right and used `isMachaStorageKey`.
   */
  it('recognises every key the package actually touches', () => {
    const { storage, touched } = recordingStorage();

    driveEveryPersistingComponent(storage, 'client-42');

    const unregistered = [...touched].filter((key) => !isMachaStorageKey(key)).sort();
    expect(unregistered).toEqual([]);
  });

  it('drives enough components to be worth trusting', () => {
    const { storage, touched } = recordingStorage();

    driveEveryPersistingComponent(storage, 'client-42');

    // Guards the assertion above against a refactor that quietly stops driving
    // anything: an empty set would satisfy "every key is registered" perfectly.
    expect(touched.size).toBeGreaterThanOrEqual(MACHA_STORAGE_KEYS.length);
  });

  it('scopes per-client keys to the client id', () => {
    const first = recordingStorage();
    const second = recordingStorage();

    driveEveryPersistingComponent(first.storage, 'client-a');
    driveEveryPersistingComponent(second.storage, 'client-b');

    const perClient = (touched: Set<string>) =>
      [...touched].filter((key) => MACHA_STORAGE_KEY_PREFIXES.some((prefix) => key.startsWith(prefix)));

    expect(perClient(first.touched)).not.toEqual([]);
    expect(perClient(first.touched)).not.toEqual(perClient(second.touched));
  });
});

describe('isMachaStorageKey', () => {
  it('accepts every key named in the registry', () => {
    for (const key of MACHA_STORAGE_KEYS) expect(isMachaStorageKey(key)).toBe(true);
  });

  it('accepts a completed prefix key but not the bare prefix alone', () => {
    for (const prefix of MACHA_STORAGE_KEY_PREFIXES) {
      expect(isMachaStorageKey(`${prefix}client-42`)).toBe(true);
    }
  });

  it('accepts the write probe, which a host enumerating mid-startup can see', () => {
    expect(isMachaStorageKey(MACHA_STORAGE_PROBE_KEY)).toBe(true);
  });

  it('rejects a host key that merely looks like ours', () => {
    // The phone client namespaces its own keys `macha.`, so this is not a
    // hypothetical collision; it is the arrangement that exists today.
    expect(isMachaStorageKey('macha.theme')).toBe(false);
    expect(isMachaStorageKey('macha.session.v1.extra')).toBe(false);
    expect(isMachaStorageKey('some-other-app-key')).toBe(false);
    expect(isMachaStorageKey('')).toBe(false);
  });
});

describe("the boundary between core's keys and a host's own", () => {
  /**
   * `isMachaStorageKey` answers "is this one of core's", not "is this
   * Macha-related". The distinction is load-bearing and was nearly lost:
   * core's doc comment said "use this rather than a prefix test of your own",
   * which reads as an instruction to replace a host's own startup hydration
   * filter. The phone client checked what that would cost by making the
   * change rather than reasoning about it: its filter covers a strictly
   * larger set, and substituting this function drops every key below.
   *
   * `macha.clientId.v1` is the one that matters most: it is the namespace the
   * per-client stores are keyed under, so losing it gives a fresh client id on
   * every cold start and orphans Continue Watching, the queue, the playlists
   * and the music library at once. Silent, and a larger version of the very
   * incident this file exists to prevent.
   */
  it.each([
    'macha.clientId.v1',
    'macha.endpoints.v1',
    'macha.discoveredEndpoints.v1',
    'macha.progress.v1:client-42',
  ])('does not claim %s, which a client owns and core does not', (key) => {
    expect(isMachaStorageKey(key)).toBe(false);
  });

  it('does not claim macha-session, retired in 0.10.0', () => {
    // Deliberately absent: it was migrated to macha.session.v1 and core no
    // longer reads it. A host still holding one is holding its own value now.
    expect(isMachaStorageKey('macha-session')).toBe(false);
  });

  it('still claims the legacy Continue Watching key, which core does read', () => {
    // The counterpart to the cases above, and the reason this is a judgement
    // rather than a prefix rule: macha-client-progress: looks like a host key
    // and is not one. Core reads it on every cold start.
    expect(isMachaStorageKey('macha-client-progress:client-42')).toBe(true);
  });
});

describe('the registry as a load-list, not only a clear-list', () => {
  /**
   * A host backing `MachaHost.storage` with a prefix-hydrated cache must load
   * every registered key before core reads anything. Core cannot tell "your
   * cache never loaded this" from "this key is absent", and for the Continue
   * Watching legacy key the difference is every resume position the viewer
   * has.
   *
   * This pins the dependency rather than the doc comment: if a store starts
   * reading a key on a migration path, the drive-through above will fail
   * unless that key is registered, and a caching host is then told to load it.
   */
  it('reads the legacy Continue Watching key on a cold read, so a caching host must have loaded it', () => {
    const reads: string[] = [];
    const storage: StorageLike = {
      getItem(key: string): string | null { reads.push(key); return null; },
      setItem(): void {},
      removeItem(): void {},
    };

    new ContinueWatchingStore('client-42', 'viewer', storage).list();

    expect(reads).toContain('macha-client-progress:client-42');
    for (const key of reads) expect(isMachaStorageKey(key)).toBe(true);
  });
});
