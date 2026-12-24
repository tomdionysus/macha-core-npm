import { describe, expect, it } from 'vitest';
import { memoryStorage } from '../runtime/host.js';
import { isMachaStorageKey, machaClientKey, machaStorageKeyClientId } from '../runtime/storageKeys.js';
import type { MediaSummary } from '../types.js';
import { DownloadStore, type DownloadRecord } from './downloads.js';
import { SAVED_ROW_LIMIT_BYTES } from './savedTitle.js';

const OLD_KEY = 'macha.downloads.v1.c';
const INDEX_KEY = machaClientKey('c', 'downloads.index');

const film = (id: string, mediaIds = [`macha:${id}`]): MediaSummary => ({ id, kind: 'movie', title: id, mediaIds });

function fixture(storage = memoryStorage()) {
  const clock = { now: 1_000 };
  const open = () => new DownloadStore('c', storage, () => clock.now);
  const store = open();
  const add = (id: string, change: Partial<DownloadRecord> = {}, mediaIds?: string[]) => {
    clock.now += 1;
    const media = film(id, mediaIds);
    store.add({ mediaId: media.mediaIds[0]!, media });
    return store.patch(media.mediaIds[0]!, change)!;
  };
  return { clock, storage, store, open, add };
}

const oldRecord = (id: string, change: object = {}) => ({
  mediaId: `macha:${id}`, itemId: id, state: 'complete', localUri: `file:///m/${id}.mkv`, bytesTotal: 10, updatedAt: 5, media: film(id), ...change,
});
const oldRow = (...records: { mediaId: string }[]) =>
  JSON.stringify({ version: 1, records: Object.fromEntries(records.map((record) => [record.mediaId, record])) });

describe('DownloadStore', () => {
  it('keeps a record across a restart, queued, with the title but not its availability', () => {
    const { store, open } = fixture();
    store.add({ mediaId: 'macha:a', fileChosen: true, media: { ...film('a'), synopsis: 'words', availability: 'available' } as MediaSummary });
    const [record] = open().all();
    expect(record).toMatchObject({ mediaId: 'macha:a', itemId: 'a', fileChosen: true, state: 'queued', updatedAt: 1_000 });
    expect(record!.media).toEqual({ ...film('a'), synopsis: 'words' });
  });

  it('lists the last changed first, and what is waiting in the order it was asked for', () => {
    const { store, add, clock } = fixture();
    for (const id of ['a', 'b', 'c']) add(id);
    clock.now += 1;
    store.patch('macha:a', { state: 'downloading' });
    expect(store.all().map((record) => record.itemId)).toEqual(['a', 'c', 'b']);
    expect(store.pending().map((record) => record.itemId)).toEqual(['a', 'b', 'c']);
    store.add({ mediaId: 'macha:a', media: film('a') });
    expect(store.pending().map((record) => record.itemId)).toEqual(['b', 'c', 'a']);
  });

  it('finds the copy of a title by its key, the file fetched, or the title', () => {
    const { store, add } = fixture();
    add('a', { state: 'complete', localUri: 'file:///m/a', fileId: 'macha:a2' });
    add('b', { state: 'downloading' });
    expect(store.localFor({ id: 'x', mediaIds: ['macha:a'] })?.itemId).toBe('a');
    expect(store.localFor({ id: 'x', mediaIds: ['macha:a2'] })?.itemId).toBe('a');
    expect(store.localFor({ id: 'a', mediaIds: ['macha:new'] })?.itemId).toBe('a');
    expect(store.localFor({ id: 'b', mediaIds: ['macha:b'] })).toBeUndefined();
  });

  it('adds up only what is complete', () => {
    const { store, add } = fixture();
    add('a', { state: 'complete', localUri: 'file:///m/a', bytesTotal: 7 });
    add('b', { state: 'failed', bytesTotal: 100 });
    expect(store.complete().map((record) => record.itemId)).toEqual(['a']);
    expect(store.storedBytes()).toBe(7);
  });

  it('writes one row per record, each a key of core\'s that names its client', () => {
    const { storage, add } = fixture();
    const written: string[] = [];
    const set = storage.setItem.bind(storage);
    storage.setItem = (key, value) => { written.push(key); set(key, value); };
    add('a.b');
    add('c');
    const rows = [...new Set(written)];
    expect(rows).toHaveLength(3);
    for (const key of rows) {
      expect(isMachaStorageKey(key)).toBe(true);
      expect(machaStorageKeyClientId(key)).toBe('c');
    }
  });

  it('names the files its records hold, and says when it cannot', () => {
    const { store, storage, add } = fixture();
    add('a', { state: 'complete', localUri: 'file:///m/a.mkv', artworkUri: 'file:///art/a.img' });
    expect(store.fileNames()).toEqual(new Set(['a.mkv', 'a.img']));
    storage.setItem(INDEX_KEY, '{broken');
    expect(store.fileNames()).toBeUndefined();
    add('b');
    expect(store.fileNames()).toBeUndefined();
    store.clearAll();
    expect(store.fileNames()).toEqual(new Set());
  });

  it('cannot name its files when a record the index lists is gone or broken', () => {
    const { store, storage, add } = fixture();
    let row = '';
    const set = storage.setItem.bind(storage);
    storage.setItem = (key, value) => { if (key !== INDEX_KEY) row = key; set(key, value); };
    add('a');
    storage.removeItem(row);
    expect(store.all()).toEqual([]);
    expect(store.fileNames()).toBeUndefined();
  });

  it('forgets a removed record and its row', () => {
    const { store, open, add } = fixture();
    add('a');
    store.remove('macha:a');
    expect(open().all()).toEqual([]);
    expect(store.patch('macha:a', { state: 'failed' })).toBeUndefined();
    expect(store.fileNames()).toEqual(new Set());
  });
});

describe('DownloadStore, taking over the phone\'s row', () => {
  it('moves every record, oldest first in the queue, and removes the old row', () => {
    const { store, storage, open } = fixture();
    storage.setItem(OLD_KEY, oldRow(
      oldRecord('late', { state: 'queued', localUri: undefined, updatedAt: 9 }),
      oldRecord('early', { state: 'downloading', localUri: undefined, updatedAt: 2 }),
      oldRecord('done'),
    ));
    expect(store.complete()).toMatchObject([{ itemId: 'done', localUri: 'file:///m/done.mkv', updatedAt: 5 }]);
    expect(store.pending().map((record) => record.itemId)).toEqual(['early', 'late']);
    expect(storage.getItem(OLD_KEY)).toBeNull();
    expect(open().all()).toHaveLength(3);
    expect(store.fileNames()).toEqual(new Set(['done.mkv']));
  });

  it('gives an old failure as a kind, never its words', () => {
    const { store, storage } = fixture();
    storage.setItem(OLD_KEY, oldRow(oldRecord('a', { state: 'failed', error: 'The download did not finish.' })));
    const [record] = store.all();
    expect(record!.failure).toEqual({ kind: 'unknown' });
    expect(record).not.toHaveProperty('error');
  });

  it('takes a record too large for a row of its own', () => {
    const { store, storage } = fixture();
    storage.setItem(OLD_KEY, oldRow(oldRecord('a', { media: { ...film('a'), synopsis: 'x'.repeat(SAVED_ROW_LIMIT_BYTES) } })));
    expect(store.complete()).toHaveLength(1);
  });

  it('keeps a row it cannot read, and does not claim to know the files', () => {
    const { store, storage } = fixture();
    storage.setItem(OLD_KEY, '{broken');
    expect(store.all()).toEqual([]);
    expect(store.fileNames()).toBeUndefined();
    expect(storage.getItem(OLD_KEY)).toBe('{broken');
  });

  it('takes the good records beside a bad one, and does not claim to know the files', () => {
    const { store, storage } = fixture();
    storage.setItem(OLD_KEY, oldRow(oldRecord('a'), { mediaId: 'macha:bad' }));
    expect(store.complete()).toHaveLength(1);
    expect(store.fileNames()).toBeUndefined();
  });

  it('finishes a move cut short without undoing what was written since', () => {
    const { store, storage } = fixture();
    const row = oldRow(oldRecord('a'));
    storage.setItem(OLD_KEY, row);
    store.all();
    store.patch('macha:a', { bytesTotal: 99 });
    storage.setItem(OLD_KEY, row);
    expect(store.get('macha:a')?.bytesTotal).toBe(99);
    expect(storage.getItem(OLD_KEY)).toBeNull();
  });
});
