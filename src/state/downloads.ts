import { withoutAvailability } from '../api/availability.js';
import { machaClientKey } from '../runtime/storageKeys.js';
import type { MediaSummary } from '../types.js';
import { ParsedRow, parsedObject } from './parsedRow.js';
import { savedRow } from './savedTitle.js';
import type { StorageLike } from './storage.js';

const STATES = ['queued', 'downloading', 'complete', 'failed'] as const;

export type DownloadState = typeof STATES[number];

/**
 * Why a download failed, for the client to word:
 * - `not-playable`: this device cannot play the file as it is, and a download
 *   is always the file as it is;
 * - `session`: the cluster would not serve it; `code` is the server's own,
 *   where it gave one;
 * - `transfer`: the bytes did not all arrive or could not be saved;
 * - `unknown`: recorded before core kept a reason.
 */
export interface DownloadFailure {
  kind: 'not-playable' | 'session' | 'transfer' | 'unknown';
  code?: string;
}

export interface DownloadRecord {
  /** The record's key: the file the viewer chose, else the title's first. Not always the file fetched; see `fileId`. */
  mediaId: string;
  /** Catalogue id of the title. */
  itemId: string;
  /** The viewer chose this file; otherwise the download takes the one playback would pick. */
  fileChosen?: boolean;
  /** The file fetched, once complete. Absent from a copy made before core kept it. */
  fileId?: string;
  state: DownloadState;
  /** Where the host stored the copy, once complete. */
  localUri?: string;
  /** Where the host stored the cover, if it could be had. */
  artworkUri?: string;
  /** The copy's size, once complete. Bytes so far are the queue's `live`. */
  bytesTotal?: number;
  failure?: DownloadFailure;
  /** Unix milliseconds. */
  updatedAt: number;
  /** The title as it was, so it can be browsed with no node reachable. */
  media: MediaSummary;
}

export type DownloadChange = Partial<Omit<DownloadRecord, 'mediaId' | 'itemId' | 'updatedAt' | 'media'>>;

interface Index {
  /** Record keys, in the order they were asked for. */
  ids: readonly string[];
  /** A record was lost, so a file no record names may still be somebody's download. */
  incomplete: boolean;
}

function indexIn(raw: string | null): Index {
  if (raw === null) return { ids: [], incomplete: false };
  const value = parsedObject(raw);
  if (!Array.isArray(value?.ids)) return { ids: [], incomplete: true };
  const ids = value.ids.filter((id): id is string => typeof id === 'string');
  return { ids, incomplete: value.incomplete === true || ids.length !== value.ids.length };
}

function validRecord(value: unknown): DownloadRecord | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Partial<DownloadRecord>;
  const valid = typeof record.mediaId === 'string'
    && typeof record.itemId === 'string'
    && STATES.includes(record.state as DownloadState)
    && Number.isFinite(record.updatedAt)
    && Boolean(record.media) && typeof record.media === 'object';
  return valid ? record as DownloadRecord : undefined;
}

/** One of the phone client's own records, whose failure was words and whose bytes so far were saved. */
function phoneRecord(value: unknown): DownloadRecord | undefined {
  const record = validRecord(value) as (DownloadRecord & { error?: unknown; bytesWritten?: unknown }) | undefined;
  if (!record) return undefined;
  const { error: _error, bytesWritten: _written, ...rest } = record;
  return { ...rest, media: withoutAvailability(rest.media), ...(rest.state === 'failed' ? { failure: { kind: 'unknown' as const } } : {}) };
}

/** The phone client's store before this one: one row for every record. */
function phoneRecordsIn(raw: string | null): { records: DownloadRecord[]; incomplete: boolean } | undefined {
  const records = parsedObject(raw)?.records;
  if (!records || typeof records !== 'object' || Array.isArray(records)) return undefined;
  const found = Object.values(records).map(phoneRecord);
  const good = found.filter((record) => record !== undefined).sort((a, b) => a.updatedAt - b.updatedAt);
  return { records: good, incomplete: good.length !== found.length };
}

function fileName(uri: string): string {
  return uri.slice(uri.lastIndexOf('/') + 1);
}

/**
 * What this device has downloaded and is to download. Per device and not per
 * account, as the files are. `DownloadQueue` makes the changes; a host reads
 * the queue's snapshot, and this for the copy of a title.
 *
 * A row for each record and one for their order, because Android cannot read
 * back a large row; see `SAVED_ROW_LIMIT_BYTES`. A file no record names is
 * deleted (`DownloadQueue`), so a record that cannot be read is never taken
 * for one that is not there: `fileNames` then answers undefined.
 */
export class DownloadStore {
  private readonly index: ParsedRow<Index>;
  private readonly phoneRow: ParsedRow<ReturnType<typeof phoneRecordsIn>>;
  private readonly rows = new Map<string, ParsedRow<DownloadRecord | undefined>>();

  /** `now` is Unix milliseconds, as `Date.now` gives. */
  constructor(
    private readonly clientId: string,
    private readonly storage: StorageLike,
    private readonly now: () => number,
  ) {
    this.index = new ParsedRow(storage, machaClientKey(clientId, 'downloads.index'), indexIn);
    this.phoneRow = new ParsedRow(storage, `macha.downloads.v1.${clientId}`, phoneRecordsIn);
  }

  /** Every record, the last changed first. */
  all(): DownloadRecord[] {
    return this.inOrder().reverse().sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** The ones that can be played with no node reachable. */
  complete(): DownloadRecord[] {
    return this.all().filter((record) => record.state === 'complete' && record.localUri);
  }

  /** The ones waiting or under way, in the order they were asked for. */
  pending(): DownloadRecord[] {
    return this.inOrder().filter((record) => record.state === 'queued' || record.state === 'downloading');
  }

  get(mediaId: string): DownloadRecord | undefined {
    return this.readIndex().ids.includes(mediaId) ? this.row(mediaId).read() : undefined;
  }

  /** The finished copy of a title: by one of its files, else by the title, whose files a rescan may have changed. */
  localFor(item: Pick<MediaSummary, 'id' | 'mediaIds'>): DownloadRecord | undefined {
    const complete = this.complete();
    return complete.find((record) => item.mediaIds.includes(record.fileId ?? record.mediaId) || item.mediaIds.includes(record.mediaId))
      ?? complete.find((record) => record.itemId === item.id);
  }

  /** Bytes the finished copies take. */
  storedBytes(): number {
    return this.complete().reduce((total, record) => total + (record.bytesTotal ?? 0), 0);
  }

  /** The names of the files the records hold, or undefined when some record could not be read. */
  fileNames(): ReadonlySet<string> | undefined {
    const { ids, incomplete } = this.readIndex();
    const records = this.inOrder();
    if (incomplete || records.length !== ids.length || this.storage.getItem(this.phoneRow.key) !== null) return undefined;
    return new Set(records.flatMap((record) => [record.localUri, record.artworkUri]).filter((uri) => uri !== undefined).map(fileName));
  }

  /** Put a title at the end of the queue, replacing any record under the same key. */
  add(download: Pick<DownloadRecord, 'mediaId' | 'media' | 'fileChosen'>): DownloadRecord {
    const { mediaId, media, fileChosen } = download;
    const { ids, incomplete } = this.readIndex();
    const record: DownloadRecord = {
      mediaId, itemId: media.id, ...(fileChosen ? { fileChosen } : {}), state: 'queued', updatedAt: this.now(), media: withoutAvailability(media),
    };
    this.write(record);
    this.writeIndex({ ids: [...ids.filter((id) => id !== mediaId), mediaId], incomplete });
    return record;
  }

  /** Undefined, changing nothing, when there is no such record. */
  patch(mediaId: string, change: DownloadChange): DownloadRecord | undefined {
    const existing = this.get(mediaId);
    if (!existing) return undefined;
    const record = { ...existing, ...change, updatedAt: this.now() };
    this.write(record);
    return record;
  }

  remove(mediaId: string): void {
    const { ids, incomplete } = this.readIndex();
    if (!ids.includes(mediaId)) return;
    this.writeIndex({ ids: ids.filter((id) => id !== mediaId), incomplete });
    this.storage.removeItem(this.row(mediaId).key);
    this.rows.delete(mediaId);
  }

  /** Forget everything, what could not be read included. */
  clearAll(): void {
    for (const id of this.readIndex().ids) this.storage.removeItem(this.row(id).key);
    this.rows.clear();
    this.storage.removeItem(this.index.key);
    this.storage.removeItem(this.phoneRow.key);
  }

  private inOrder(): DownloadRecord[] {
    return this.readIndex().ids.flatMap((id) => this.row(id).read() ?? []);
  }

  private row(mediaId: string): ParsedRow<DownloadRecord | undefined> {
    let row = this.rows.get(mediaId);
    if (!row) {
      const encoded = encodeURIComponent(mediaId).replace(/\./g, '%2E');
      row = new ParsedRow(this.storage, machaClientKey(this.clientId, `downloads.record.${encoded}`), (raw) => validRecord(parsedObject(raw)));
      this.rows.set(mediaId, row);
    }
    return row;
  }

  /**
   * The index, once the phone's row has been moved into rows of our own. A
   * record already here wins, so a move cut short is finished without
   * undoing anything written since. A row that cannot be read stays.
   */
  private readIndex(): Index {
    if (this.storage.getItem(this.phoneRow.key) === null) return this.index.read();
    const phone = this.phoneRow.read();
    const here = this.index.read();
    if (!phone) return here;
    const moved = phone.records.filter((record) => !here.ids.includes(record.mediaId));
    for (const record of moved) {
      // Not held to the row limit: it was read back from a larger row just now.
      this.storage.setItem(this.row(record.mediaId).key, JSON.stringify(record));
    }
    this.writeIndex({ ids: [...moved.map((record) => record.mediaId), ...here.ids], incomplete: here.incomplete || phone.incomplete });
    this.storage.removeItem(this.phoneRow.key);
    return this.index.read();
  }

  private write(record: DownloadRecord): void {
    const { key } = this.row(record.mediaId);
    this.storage.setItem(key, savedRow(key, record));
  }

  private writeIndex({ ids, incomplete }: Index): void {
    this.storage.setItem(this.index.key, savedRow(this.index.key, { version: 1, ids, ...(incomplete ? { incomplete } : {}) }));
  }
}
