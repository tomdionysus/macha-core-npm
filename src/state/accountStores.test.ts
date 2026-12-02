import { describe, expect, it } from 'vitest';
import { memoryStorage } from '../runtime/host.js';
import { machaAccountKey, machaClientKey, machaStorageKeyClientId } from '../runtime/storageKeys.js';
import { ContinueWatchingStore } from './continueWatching.js';
import { ReadingPositionStore } from './readingPosition.js';
import { PlaylistStore } from './playlist.js';
import { PlaybackQueueStore } from './playbackQueue.js';
import type { MediaSummary, PlaybackProgress } from '../types.js';

/**
 * The viewer's own stores are per account (Tom, 2026-12-01). The Android TV
 * client measured that sign-out cleared only the session, so the next account
 * on the set saw the last one's Continue Watching.
 */

const progress = (itemId: string, updatedAt = 1): PlaybackProgress => ({
  itemId, positionMs: 60_000, durationMs: 3_600_000, updatedAt,
});

const movie = (id: string) => ({ id, kind: 'movie', title: id, mediaIds: [`macha:${id}`] }) as unknown as MediaSummary;

describe('stores kept per account', () => {
  it('shows each account only its own Continue Watching, and keeps it across a switch back', () => {
    const storage = memoryStorage();
    new ContinueWatchingStore('c', 'alice', storage).update(progress('movie:alice'));
    new ContinueWatchingStore('c', 'bob', storage).update(progress('movie:bob'));

    expect(new ContinueWatchingStore('c', 'bob', storage).list().map((entry) => entry.itemId)).toEqual(['movie:bob']);
    expect(new ContinueWatchingStore('c', 'alice', storage).list().map((entry) => entry.itemId)).toEqual(['movie:alice']);
    expect(new ContinueWatchingStore('c', undefined, storage).list()).toEqual([]);
  });

  it('gives the device-wide history to the first named account to read it, once, and never to a store with no account', () => {
    const storage = memoryStorage();
    storage.setItem(machaClientKey('c', 'continueWatching'), JSON.stringify([progress('movie:before')]));

    // A store built before sign-in must not claim it.
    expect(new ContinueWatchingStore('c', undefined, storage).list()).toEqual([]);
    expect(new ContinueWatchingStore('c', 'alice', storage).list().map((entry) => entry.itemId)).toEqual(['movie:before']);
    expect(storage.getItem(machaClientKey('c', 'continueWatching'))).toBeNull();
    expect(new ContinueWatchingStore('c', 'bob', storage).list()).toEqual([]);
  });

  it('keeps reading positions and the play queue per account too', () => {
    const storage = memoryStorage();
    new ReadingPositionStore('c', 'alice', storage).set({ mediaId: 'macha:book', position: '7', progressPermille: 70, finished: false });
    expect(new ReadingPositionStore('c', 'bob', storage).list()).toEqual([]);
    expect(new ReadingPositionStore('c', 'alice', storage).get('macha:book')?.position).toBe('7');

    new PlaybackQueueStore('c', 'alice', storage).replace([movie('one')]);
    expect(new PlaybackQueueStore('c', 'bob', storage).load()).toBeUndefined();
    expect(new PlaybackQueueStore('c', 'alice', storage).load()?.items.map((item) => item.id)).toEqual(['one']);
  });

  it('moves the device-wide playlists, every row with its index, to the first account', () => {
    const storage = memoryStorage();
    // Written under an account, then renamed to the device-wide keys this
    // store used before 2026-12-01.
    const made = new PlaylistStore('c', 'seed', storage).create('Road trip', [movie('one'), movie('two')]);
    const seedIndex = machaAccountKey('c', 'seed', 'playlists');
    const deviceIndex = machaClientKey('c', 'playlists');
    storage.setItem(deviceIndex, storage.getItem(seedIndex)!);
    storage.setItem(`${deviceIndex}.${made.id}`, storage.getItem(`${seedIndex}.${made.id}`)!);
    storage.removeItem(seedIndex);
    storage.removeItem(`${seedIndex}.${made.id}`);

    const adopted = new PlaylistStore('c', 'alice', storage).list();

    expect(adopted.map((playlist) => [playlist.name, playlist.items.map((item) => item.id)])).toEqual([['Road trip', ['one', 'two']]]);
    expect(storage.getItem(deviceIndex)).toBeNull();
    expect(storage.getItem(`${deviceIndex}.${made.id}`)).toBeNull();
    expect(new PlaylistStore('c', 'bob', storage).list()).toEqual([]);
  });

  it('encodes the account so no username reaches another key, and the client id stays readable', () => {
    expect(machaAccountKey('c', 'a.b', 'continueWatching')).toBe('macha.core.client.c.account.a%2Eb.continueWatching');
    expect(machaAccountKey('c', 'a/b c', 'playlists')).toBe('macha.core.client.c.account.a%2Fb%20c.playlists');
    expect(machaAccountKey('c', undefined, 'playlists')).toBe('macha.core.client.c.anonymous.playlists');
    // A username cannot pose as the anonymous scope or as a row.
    expect(machaAccountKey('c', 'anonymous', 'playlists')).not.toBe(machaAccountKey('c', undefined, 'playlists'));
    expect(machaStorageKeyClientId(machaAccountKey('client-1', 'alice', 'playlists'))).toBe('client-1');
  });
});
