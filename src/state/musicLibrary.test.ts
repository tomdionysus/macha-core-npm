import { describe, expect, it, vi } from 'vitest';
import { memoryStorage } from '../runtime/host.js';
import { isMachaStorageKey, machaAccountKey, machaStorageKeyClientId } from '../runtime/storageKeys.js';
import type { MediaSummary } from '../types.js';
import {
  MUSIC_MOST_PLAYED_KEPT,
  MUSIC_PLAY_THRESHOLD_MS,
  MUSIC_RECENT_PLAYS_KEPT,
  MusicLibraryStore,
  MusicPlayCounter,
  orderByIds,
} from './musicLibrary.js';
import { MachaSavedRowLimitError } from './savedTitle.js';

const track = (id: string) => ({ id, kind: 'track' as const });
const LEGACY_KEY = 'macha.musicLibrary.v1.c';
const PLAYS_KEY = `${machaAccountKey('c', 'alice', 'musicLibrary')}.plays`;

function fixture(account: string | undefined = 'alice', storage = memoryStorage()) {
  const clock = { now: 1_000 };
  const store = new MusicLibraryStore('c', account, storage, () => clock.now);
  const play = (id: string, at: number) => {
    clock.now = at;
    store.recordPlay(track(id));
  };
  return { clock, storage, store, play };
}

const legacy = (value: object) => JSON.stringify({ version: 1, favourites: [], plays: {}, recent: [], ...value });

describe('MusicLibraryStore', () => {
  it('toggles favourites, newest first, and says which way it went', () => {
    const { store } = fixture();
    expect(store.toggleFavourite('a')).toBe(true);
    expect(store.toggleFavourite('b')).toBe(true);
    expect(store.favourites()).toEqual(['b', 'a']);
    expect(store.toggleFavourite('b')).toBe(false);
    expect(store.favourites()).toEqual(['a']);
    expect(store.isFavourite('a')).toBe(true);
    expect(store.isFavourite('b')).toBe(false);
  });

  it('counts plays, and orders by count and by when last played', () => {
    const { store, play } = fixture();
    play('a', 1);
    play('b', 2);
    play('c', 3);
    play('a', 4);
    expect(store.playCount('a')).toBe(2);
    expect(store.playCount('never')).toBe(0);
    expect(store.recentIds()).toEqual(['a', 'c', 'b']);
    // b and c tie on count: the later played comes first.
    expect(store.mostPlayedIds()).toEqual(['a', 'c', 'b']);
    expect(store.recentIds(1)).toEqual(['a']);
    expect(store.mostPlayedIds(2)).toEqual(['a', 'c']);
  });

  it('gives fifty of each by default', () => {
    const { store, play } = fixture();
    for (let index = 0; index < 60; index += 1) play(`t${index}`, index + 1);
    expect(store.recentIds()).toHaveLength(50);
    expect(store.mostPlayedIds()).toHaveLength(50);
  });

  it('counts tracks only', () => {
    const { store } = fixture();
    store.recordPlay({ id: 'film', kind: 'movie' });
    store.recordPlay({ id: 'episode', kind: 'episode' });
    expect(store.recentIds()).toEqual([]);
  });

  it('reads an id that names an object member as never played', () => {
    const { store, play } = fixture();
    expect(store.playCount('constructor')).toBe(0);
    play('__proto__', 5);
    expect(store.playCount('__proto__')).toBe(1);
  });

  it('drops the least recently played past the limit, but never one of the most played', () => {
    const storage = memoryStorage();
    const plays: Record<string, { count: number; lastPlayedAt: number }> = {};
    // The oldest are the most played, so recency alone would lose them.
    for (let index = 0; index < MUSIC_MOST_PLAYED_KEPT; index += 1) plays[`loved${index}`] = { count: 200, lastPlayedAt: index + 1 };
    for (let index = 0; index < MUSIC_RECENT_PLAYS_KEPT; index += 1) plays[`once${index}`] = { count: 1, lastPlayedAt: 10_000 + index };
    storage.setItem(PLAYS_KEY, JSON.stringify({ version: 1, plays }));
    const { store, play } = fixture('alice', storage);

    play('new', 1_000_000);

    expect(store.playCount('new')).toBe(1);
    expect(store.playCount('once0')).toBe(0);
    expect(store.playCount('once1')).toBe(1);
    expect(store.playCount('loved0')).toBe(200);
    const kept = JSON.parse(storage.getItem(PLAYS_KEY)!).plays;
    expect(Object.keys(kept)).toHaveLength(MUSIC_RECENT_PLAYS_KEPT + MUSIC_MOST_PLAYED_KEPT);
  });

  it('refuses a favourite its row could not hold, keeps what was there, and still counts plays', () => {
    const { store, play } = fixture();
    store.toggleFavourite('a');
    expect(() => store.toggleFavourite('x'.repeat(1024 * 1024))).toThrow(MachaSavedRowLimitError);
    expect(store.favourites()).toEqual(['a']);
    play('a', 5);
    expect(store.playCount('a')).toBe(1);
  });

  it('keeps each account its own', () => {
    const storage = memoryStorage();
    const alice = fixture('alice', storage);
    alice.store.toggleFavourite('a');
    alice.play('a', 1);
    for (const other of ['bob', undefined]) {
      const store = new MusicLibraryStore('c', other, storage, () => 1);
      expect(store.favourites()).toEqual([]);
      expect(store.recentIds()).toEqual([]);
    }
  });

  it('adopts the phone\'s row for the first named account, once, and never for no account', () => {
    const storage = memoryStorage();
    storage.setItem(LEGACY_KEY, legacy({
      favourites: ['f'],
      plays: { a: { count: 3, lastPlayedAt: 10 }, b: { count: 1, lastPlayedAt: 20 }, bad: { count: 'x' } },
      recent: ['b', 'a'],
    }));
    expect(new MusicLibraryStore('c', undefined, storage, () => 1).favourites()).toEqual([]);

    const alice = new MusicLibraryStore('c', 'alice', storage, () => 1);
    expect(alice.recentIds()).toEqual(['b', 'a']);
    expect(alice.mostPlayedIds()).toEqual(['a', 'b']);
    expect(alice.favourites()).toEqual(['f']);
    expect(storage.getItem(LEGACY_KEY)).toBeNull();
    expect(new MusicLibraryStore('c', 'bob', storage, () => 1).favourites()).toEqual([]);
  });

  it('finishes an adoption that was cut short, without undoing what was written since', () => {
    const storage = memoryStorage();
    storage.setItem(PLAYS_KEY, JSON.stringify({ version: 1, plays: { a: { count: 9, lastPlayedAt: 9 } } }));
    storage.setItem(LEGACY_KEY, legacy({ favourites: ['f'], plays: { a: { count: 3, lastPlayedAt: 3 } } }));
    const { store } = fixture('alice', storage);
    expect(store.favourites()).toEqual(['f']);
    expect(store.playCount('a')).toBe(9);
  });

  it('discards a row that does not read back', () => {
    const storage = memoryStorage();
    storage.setItem(LEGACY_KEY, 'not json');
    storage.setItem(PLAYS_KEY, '{"version":1,"plays":[]}');
    const { store } = fixture('alice', storage);
    expect(store.favourites()).toEqual([]);
    expect(store.recentIds()).toEqual([]);
  });

  it('clears everything, the phone\'s old row included', () => {
    const { store, storage, play } = fixture();
    store.toggleFavourite('a');
    play('a', 1);
    storage.setItem(LEGACY_KEY, legacy({ favourites: ['old'] }));
    store.clearAll();
    expect(store.favourites()).toEqual([]);
    expect(store.recentIds()).toEqual([]);
  });

  it('tells subscribers of a change, with a snapshot that is stable between changes', () => {
    const { store, play } = fixture();
    const listener = vi.fn();
    const stop = store.subscribe(listener);
    const before = store.getSnapshot();
    expect(store.getSnapshot()).toBe(before);
    store.toggleFavourite('a');
    const after = store.getSnapshot();
    expect(after).not.toBe(before);
    expect(after.favourites()).toEqual(['a']);
    play('a', 1);
    store.clearAll();
    expect(listener).toHaveBeenCalledTimes(3);
    stop();
    store.toggleFavourite('b');
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it('sees what another store on the same row wrote', () => {
    const { store, storage } = fixture();
    expect(store.favourites()).toEqual([]);
    new MusicLibraryStore('c', 'alice', storage, () => 1).toggleFavourite('a');
    expect(store.favourites()).toEqual(['a']);
  });

  it('owns the phone\'s old key as well as its own', () => {
    expect(isMachaStorageKey(LEGACY_KEY)).toBe(true);
    expect(isMachaStorageKey(PLAYS_KEY)).toBe(true);
    expect(machaStorageKeyClientId(LEGACY_KEY)).toBe('c');
  });
});

describe('MusicPlayCounter', () => {
  function counting() {
    const clock = { now: 500 };
    const played: string[] = [];
    const counter = new MusicPlayCounter((item) => played.push(item.id), () => clock.now);
    const run = (ms: number, playing = true) => {
      clock.now += ms;
      counter.sample(playing);
    };
    return { counter, played, run };
  }

  it('counts once when the threshold has actually been played', () => {
    const { counter, played, run } = counting();
    counter.started(track('a'));
    counter.sample(true);
    run(MUSIC_PLAY_THRESHOLD_MS - 1);
    expect(played).toEqual([]);
    run(1);
    expect(played).toEqual(['a']);
    run(60_000);
    expect(played).toEqual(['a']);
  });

  it('leaves out time paused or loading', () => {
    const { counter, played, run } = counting();
    counter.started(track('a'));
    run(60_000);
    run(10_000, false);
    run(60_000);
    expect(played).toEqual([]);
    run(10_000);
    expect(played).toEqual(['a']);
  });

  it('starts again from nothing for each start, a repeat of the same track included', () => {
    const { counter, played, run } = counting();
    counter.started(track('a'));
    counter.sample(true);
    run(15_000);
    counter.started(track('b'));
    counter.sample(true);
    run(15_000);
    expect(played).toEqual([]);
    run(5_000);
    counter.started(track('b'));
    counter.sample(true);
    run(20_000);
    expect(played).toEqual(['b', 'b']);
  });

  it('counts nothing before a start or after a stop', () => {
    const { counter, played, run } = counting();
    counter.sample(true);
    run(30_000);
    counter.started(track('a'));
    counter.sample(true);
    run(10_000);
    counter.stopped();
    run(30_000);
    run(30_000);
    expect(played).toEqual([]);
  });
});

describe('orderByIds', () => {
  it('follows the ids and drops what the catalogue no longer has', () => {
    const items = ['a', 'b', 'c'].map((id) => track(id) as unknown as MediaSummary);
    expect(orderByIds(items, ['c', 'gone', 'a']).map((item) => item.id)).toEqual(['c', 'a']);
  });
});
