import type { MediaSummary } from '../types.js';
import { machaAccountKey } from '../runtime/storageKeys.js';
import { savedRow } from './savedTitle.js';
import type { StorageLike } from './storage.js';

/** How much of a track must actually be played before it counts as a play. */
export const MUSIC_PLAY_THRESHOLD_MS = 20_000;

/** Play records kept for being the most played, however long ago that was. */
export const MUSIC_MOST_PLAYED_KEPT = 200;

/**
 * Play records kept besides those, the most recently played first. One row
 * holds them all, and Android cannot read back a large one; see
 * `SAVED_ROW_LIMIT_BYTES`.
 */
export const MUSIC_RECENT_PLAYS_KEPT = 5_000;

const DEFAULT_LIST_LIMIT = 50;

/** What a play is recorded against. Only a `track` counts. */
export type MusicPlayItem = Pick<MediaSummary, 'id' | 'kind'>;

interface PlayRecord {
  count: number;
  /** Unix milliseconds. */
  lastPlayedAt: number;
}

type Plays = ReadonlyMap<string, PlayRecord>;

/** What a screen may do with the listening state. */
export interface MusicLibraryView {
  /** Catalogue ids, the newest favourite first. */
  favourites(): readonly string[];
  isFavourite(itemId: string): boolean;
  /** Whether it is a favourite now. Throws `MachaSavedRowLimitError`, saving nothing, past the row limit. */
  toggleFavourite(itemId: string): boolean;
  playCount(itemId: string): number;
  /** Catalogue ids, most recently played first; 50 unless told otherwise. */
  recentIds(limit?: number): string[];
  /** Catalogue ids, most played first, a tie going to the later played; 50 unless told otherwise. */
  mostPlayedIds(limit?: number): string[];
}

/** The phone client's own store before this one: one row, for the whole device. */
function phoneKey(clientId: string): string {
  return `macha.musicLibrary.v1.${clientId}`;
}

function parsedObject(raw: string | null): Record<string, unknown> | undefined {
  if (raw === null) return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}

function favouritesIn(raw: string | null): readonly string[] {
  const favourites = parsedObject(raw)?.favourites;
  return Array.isArray(favourites) ? favourites.filter((id): id is string => typeof id === 'string') : [];
}

function isPlayRecord(value: unknown): value is PlayRecord {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<PlayRecord>;
  return Number.isFinite(record.count) && record.count! > 0 && Number.isFinite(record.lastPlayedAt);
}

function playsIn(raw: string | null): Plays {
  const plays = parsedObject(raw)?.plays;
  if (!plays || typeof plays !== 'object' || Array.isArray(plays)) return new Map();
  return new Map(Object.entries(plays).filter((entry): entry is [string, PlayRecord] => isPlayRecord(entry[1])));
}

function byRecency(a: [string, PlayRecord], b: [string, PlayRecord]): number {
  return b[1].lastPlayedAt - a[1].lastPlayedAt;
}

function byCount(a: [string, PlayRecord], b: [string, PlayRecord]): number {
  return b[1].count - a[1].count || byRecency(a, b);
}

/** The most played, then the most recent of the rest, up to both limits. */
function keptPlays(plays: Plays): Plays {
  if (plays.size <= MUSIC_MOST_PLAYED_KEPT + MUSIC_RECENT_PLAYS_KEPT) return plays;
  const ranked = [...plays].sort(byCount);
  const recent = ranked.slice(MUSIC_MOST_PLAYED_KEPT).sort(byRecency).slice(0, MUSIC_RECENT_PLAYS_KEPT);
  return new Map([...ranked.slice(0, MUSIC_MOST_PLAYED_KEPT), ...recent]);
}

/** A row's parsed value, parsed again only when the stored text is different. */
class ParsedRow<T> {
  private last?: { raw: string | null; value: T };

  constructor(private readonly storage: StorageLike, readonly key: string, private readonly parse: (raw: string | null) => T) {}

  read(): T {
    const raw = this.storage.getItem(this.key);
    if (this.last?.raw !== raw || !this.last) this.last = { raw, value: this.parse(raw) };
    return this.last.value;
  }
}

/**
 * One account's listening state on this device: favourites, play counts and
 * recently played, by catalogue id. Macha holds no per-viewer state, so it
 * is local only.
 *
 * Two rows, so that a long list of favourites can never stop a play being
 * recorded. Recently played is read from the play records.
 */
export class MusicLibraryStore {
  private readonly listeners = new Set<() => void>();
  private readonly favouritesRow: ParsedRow<readonly string[]>;
  private readonly playsRow: ParsedRow<Plays>;
  private readonly phoneKey: string;
  private view?: MusicLibraryView;

  /**
   * `account` is the session's `username`, undefined for none; see
   * `machaAccountKey`. `now` is Unix milliseconds, as `Date.now` gives:
   * `machaHost().now()` is a duration clock and cannot order plays across
   * sessions.
   */
  constructor(
    clientId: string,
    private readonly account: string | undefined,
    private readonly storage: StorageLike,
    private readonly now: () => number,
  ) {
    const key = machaAccountKey(clientId, account, 'musicLibrary');
    this.favouritesRow = new ParsedRow(storage, `${key}.favourites`, favouritesIn);
    this.playsRow = new ParsedRow(storage, `${key}.plays`, playsIn);
    this.phoneKey = phoneKey(clientId);
  }

  /** The same object until the state changes through this store, as `useSyncExternalStore` requires. */
  getSnapshot = (): MusicLibraryView => {
    this.view ??= {
      favourites: () => this.favourites(),
      isFavourite: (itemId) => this.isFavourite(itemId),
      toggleFavourite: (itemId) => this.toggleFavourite(itemId),
      playCount: (itemId) => this.playCount(itemId),
      recentIds: (limit) => this.recentIds(limit),
      mostPlayedIds: (limit) => this.mostPlayedIds(limit),
    };
    return this.view;
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  favourites(): readonly string[] {
    this.adopt();
    return this.favouritesRow.read();
  }

  isFavourite(itemId: string): boolean {
    return this.favourites().includes(itemId);
  }

  toggleFavourite(itemId: string): boolean {
    const favourites = this.favourites();
    const had = favourites.includes(itemId);
    this.writeFavourites(had ? favourites.filter((id) => id !== itemId) : [itemId, ...favourites]);
    this.changed();
    return !had;
  }

  playCount(itemId: string): number {
    return this.plays().get(itemId)?.count ?? 0;
  }

  recentIds(limit = DEFAULT_LIST_LIMIT): string[] {
    return [...this.plays()].sort(byRecency).slice(0, limit).map(([id]) => id);
  }

  mostPlayedIds(limit = DEFAULT_LIST_LIMIT): string[] {
    return [...this.plays()].sort(byCount).slice(0, limit).map(([id]) => id);
  }

  /** Record one play of a track; anything else is ignored. `MusicPlayCounter` decides when. */
  recordPlay(item: MusicPlayItem): void {
    if (item.kind !== 'track') return;
    const plays = new Map(this.plays());
    plays.set(item.id, { count: (plays.get(item.id)?.count ?? 0) + 1, lastPlayedAt: this.now() });
    this.writePlays(plays);
    this.changed();
  }

  clearAll(): void {
    for (const key of [this.favouritesRow.key, this.playsRow.key]) this.storage.removeItem(key);
    if (this.account !== undefined) this.storage.removeItem(this.phoneKey);
    this.changed();
  }

  private plays(): Plays {
    this.adopt();
    return this.playsRow.read();
  }

  /**
   * Move the phone's row into these two, at read time as `readAdopted` does
   * and for a named account only. A row already here wins, so an adoption
   * cut short is finished without undoing anything written since.
   */
  private adopt(): void {
    if (this.account === undefined) return;
    const raw = this.storage.getItem(this.phoneKey);
    if (raw === null) return;
    if (this.storage.getItem(this.favouritesRow.key) === null) {
      // Not held to the row limit: it was read back from a larger row just now.
      this.storage.setItem(this.favouritesRow.key, JSON.stringify({ version: 1, favourites: favouritesIn(raw) }));
    }
    if (this.storage.getItem(this.playsRow.key) === null) this.writePlays(playsIn(raw));
    this.storage.removeItem(this.phoneKey);
  }

  private writeFavourites(favourites: readonly string[]): void {
    this.storage.setItem(this.favouritesRow.key, savedRow(this.favouritesRow.key, { version: 1, favourites }));
  }

  private writePlays(plays: Plays): void {
    const kept = Object.fromEntries(keptPlays(plays));
    this.storage.setItem(this.playsRow.key, savedRow(this.playsRow.key, { version: 1, plays: kept }));
  }

  private changed(): void {
    this.view = undefined;
    for (const listener of this.listeners) listener();
  }
}

/**
 * Decides when a track has been played enough to count: once per start, after
 * `MUSIC_PLAY_THRESHOLD_MS` of actual playing. Position is not consulted, so
 * a resume or a seek past the threshold counts nothing by itself.
 *
 * The host calls `started` for every start, a repeat of the same track
 * included, and `sample` with whether sound is playing at each time update
 * and each change of play state. The time since the last sample counts if it
 * was playing then, so a gap in the updates while it plays on is counted.
 */
export class MusicPlayCounter {
  private item?: MusicPlayItem;
  private playedMs = 0;
  private playingSince?: number;

  /** `now` is a duration clock, as `machaHost().now()` is. */
  constructor(private readonly onPlay: (item: MusicPlayItem) => void, private readonly now: () => number) {}

  started(item: MusicPlayItem): void {
    this.item = item;
    this.playedMs = 0;
    this.playingSince = undefined;
  }

  sample(playing: boolean): void {
    if (!this.item) return;
    const now = this.now();
    if (this.playingSince !== undefined) this.playedMs += now - this.playingSince;
    this.playingSince = playing ? now : undefined;
    if (this.playedMs < MUSIC_PLAY_THRESHOLD_MS) return;
    const item = this.item;
    this.stopped();
    this.onPlay(item);
  }

  /** Playback was given up; nothing more counts until the next start. */
  stopped(): void {
    this.item = undefined;
    this.playingSince = undefined;
  }
}

/** The items the ids name, in the ids' order, dropping any the catalogue no longer has. */
export function orderByIds(items: readonly MediaSummary[], ids: readonly string[]): MediaSummary[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}
