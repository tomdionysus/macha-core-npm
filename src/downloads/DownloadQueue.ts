import type { MediaApi } from '../api/MediaApi.js';
import type { PlaybackFactsApi, PlaybackMediaFacts } from '../api/PlaybackFactsApi.js';
import { requestNotSent } from '../api/serverConnection.js';
import { playbackFailureCode, playbackFailureStatus, unreachableEndpointFailure } from '../cluster/endpointFailure.js';
import { chooseAmongFiles, choosePlaybackInstruction, type ChooseInstructionOptions } from '../playback/choosePlaybackInstruction.js';
import type { PlaybackResolver, PlaybackSession } from '../playback/PlaybackResolver.js';
import type { DownloadChange, DownloadFailure, DownloadRecord, DownloadStore } from '../state/downloads.js';
import type { MediaSummary, PlaybackCapabilities } from '../types.js';

/** How often byte counts are announced, unless the host says otherwise. */
const DEFAULT_NOTIFY_INTERVAL_MS = 400;

/**
 * A silence between two progress reports longer than this voids the
 * throughput sample: reports pause while an app is in the background though
 * bytes still arrive, and no sample is better than a wrong one.
 */
const MAX_PROGRESS_GAP_MS = 10_000;

/**
 * How long until a cluster that had no room is asked again. Nothing says when
 * a session there ends, and a download must finish however busy the viewers
 * keep the cluster (law 2).
 */
const BUSY_RETRY_MS = 60_000;

/** A file of the host's download folders: the media itself, or its cover. */
export interface DownloadFile {
  kind: 'media' | 'artwork';
  /** A name safe on any file system, unique within its kind. */
  name: string;
}

export interface DownloadedFile {
  /** Where it is, ending in the file's `name`. */
  uri: string;
  bytes?: number;
}

export interface DownloadTransferOptions {
  /** Bytes written so far, and the length the response stated, if it did. */
  onProgress(bytesWritten: number, bytesTotal?: number): void;
  /** Aborted when the download is cancelled or the queue stops; reject then too. */
  signal: AbortSignal;
}

/** The host's disk and its bulk transfer. */
export interface DownloadFiles {
  /**
   * Save the body at `url` as `file`, replacing what is there. Rejects unless
   * the response was a success and all of it was saved. It need not clean up:
   * the queue removes what a failure leaves.
   */
  fetch(url: string, file: DownloadFile, options: DownloadTransferOptions): Promise<DownloadedFile>;
  /** Every file in the download folders. */
  list(): Promise<readonly DownloadFile[]>;
  /** Delete a file; one that is not there is no error. */
  remove(file: DownloadFile): Promise<void>;
}

export interface DownloadQueueDependencies {
  store: DownloadStore;
  files: DownloadFiles;
  facts: Pick<PlaybackFactsApi, 'facts'>;
  sessions: Pick<PlaybackResolver, 'resolve' | 'stop'>;
  artworkUrls: MediaApi['artworkUrls'];
  capabilities(): PlaybackCapabilities;
  overrides?(): ChooseInstructionOptions['overrides'];
  /**
   * Names of files that other records of the host's hold, such as those under
   * an earlier client id; undefined when it cannot tell, and then no file is
   * deleted for being unnamed.
   */
  otherFiles(): ReadonlySet<string> | undefined;
  /** Where a measured transfer goes: `EndpointRegistry.recordTransferByUrl`. */
  recordTransfer?(url: string, bytes: number, durationMs: number): void;
  /** A duration clock, as `machaHost().now()` is. */
  now(): number;
  /** Run something once, `ms` from now, as `setTimeout` does; answers what cancels it. */
  after(ms: number, run: () => void): () => void;
  notifyIntervalMs?: number;
}

export interface DownloadProgress {
  bytesWritten: number;
  bytesTotal?: number;
}

/**
 * Why nothing is being fetched though something is queued. It stays so until
 * `resume`, or until something is queued or retried:
 * - `unreachable`: no node answered;
 * - `busy`: the cluster had no room for the session (429); the queue also asks
 *   again by itself, every minute;
 * - `signed-out`: there was no session to ask with;
 * - `storage`: the device would not save a record. The queue does not ask again
 *   by itself, since each attempt may fetch the whole file.
 */
export type DownloadHold = 'unreachable' | 'busy' | 'signed-out' | 'storage';

export interface DownloadSnapshot {
  /** Every record, the last changed first. */
  records: readonly DownloadRecord[];
  /** The key of the download under way. */
  active?: string;
  held?: DownloadHold;
  /** Bytes so far, by record key. */
  live: ReadonlyMap<string, DownloadProgress>;
}

/** The download under way. */
interface Job {
  mediaId: string;
  abort: AbortController;
}

function holdFor(error: unknown): DownloadHold | undefined {
  if (requestNotSent(error)) return 'signed-out';
  if (playbackFailureStatus(error) === 429) return 'busy';
  return unreachableEndpointFailure(error) ? 'unreachable' : undefined;
}

/** `AbortSignal.throwIfAborted`, which not every host has. */
function stopIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new Error('The download was stopped.');
}

/** Media ids such as `macha:<hash>` are not legal file names everywhere. */
function safeName(mediaId: string): string {
  return mediaId.replace(/[^a-zA-Z0-9._-]/g, '_');
}

/** The original's extension where the server shows its path, else its format, else `.bin`. */
function extensionFor({ sourceInfo }: PlaybackSession): string {
  const match = /\.([a-zA-Z0-9]{1,5})$/.exec(sourceInfo.path ?? '');
  if (match) return `.${match[1]!.toLowerCase()}`;
  const format = (sourceInfo.format ?? '').split(',')[0]!.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  return format ? `.${format}` : '.bin';
}

/** Times a transfer from its first bytes to its last, so that starting the session is not in it. */
class TransferTimer {
  private first?: { at: number; bytes: number };
  private last = { at: 0, bytes: 0 };
  private longestGapMs = 0;

  constructor(private readonly now: () => number) {}

  progress(bytes: number): void {
    const at = this.now();
    if (this.first) this.longestGapMs = Math.max(this.longestGapMs, at - this.last.at);
    this.first ??= { at, bytes };
    this.last = { at, bytes };
  }

  sample(): { bytes: number; durationMs: number } | undefined {
    if (!this.first || this.longestGapMs > MAX_PROGRESS_GAP_MS) return undefined;
    const bytes = this.last.bytes - this.first.bytes;
    const durationMs = this.last.at - this.first.at;
    return bytes > 0 && durationMs > 0 ? { bytes, durationMs } : undefined;
  }
}

/**
 * Fetches original files to the device for playing with no node reachable.
 *
 * One at a time: a download holds a playback session on a node (Macha serves
 * a file only through one), and several at once would take sessions from
 * people watching. Each is a `direct` session, streamed to disk and closed.
 *
 * The host calls `resume` when it first has a session, when a node comes back
 * and when the app becomes active, and `stop` when it is done with the queue.
 */
export class DownloadQueue {
  private readonly listeners = new Set<() => void>();
  private readonly live = new Map<string, DownloadProgress>();
  private snapshot?: DownloadSnapshot;
  private job?: Job;
  private held?: DownloadHold;
  private cancelRetry?: () => void;
  private running = false;
  private stopped = false;
  private swept = false;
  private lastNotifiedAt?: number;

  constructor(private readonly deps: DownloadQueueDependencies) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** The same object until something changes, as `useSyncExternalStore` requires. */
  getSnapshot = (): DownloadSnapshot => {
    this.snapshot ??= { records: this.deps.store.all(), active: this.job?.mediaId, held: this.held, live: new Map(this.live) };
    return this.snapshot;
  };

  /** Bytes so far of a download under way, as of now and not of the last announcement. */
  progressFor(mediaId: string): DownloadProgress | undefined {
    return this.live.get(mediaId);
  }

  /**
   * Queue titles, and say how many were added: one that is here or on its way
   * already, in any of its files, is not. `mediaId` is the file the viewer
   * chose, for a title that has it; otherwise the download takes the file
   * playback would pick.
   */
  enqueue(items: readonly MediaSummary[], { mediaId: chosen }: { mediaId?: string } = {}): number {
    let added = 0;
    for (const media of items) {
      const fileChosen = chosen !== undefined && media.mediaIds.includes(chosen);
      const mediaId = fileChosen ? chosen : media.mediaIds[0];
      if (mediaId === undefined || this.has(media)) continue;
      this.deps.store.add({ mediaId, media, fileChosen });
      added += 1;
    }
    this.start();
    return added;
  }

  /** Go on with what is queued, an interrupted download from its beginning. */
  resume(): void {
    for (const record of this.deps.store.pending()) {
      if (record.state === 'downloading' && record.mediaId !== this.job?.mediaId) this.deps.store.patch(record.mediaId, { state: 'queued' });
    }
    this.start();
  }

  /** Queue a failed download again, last. */
  retry(mediaId: string): void {
    const record = this.deps.store.get(mediaId);
    if (record?.state === 'failed') this.deps.store.add(record);
    this.start();
  }

  /** Give up a download that has not finished. */
  cancel(mediaId: string): void {
    const record = this.deps.store.get(mediaId);
    if (!record || record.state === 'complete') return;
    this.forget(mediaId);
    this.changed();
  }

  /** Delete a download, whatever its state, and its files. */
  async remove(mediaId: string): Promise<void> {
    const record = this.deps.store.get(mediaId);
    if (!record) return;
    this.forget(mediaId);
    this.changed();
    await this.removeFiles(record);
  }

  async removeAll(): Promise<void> {
    const records = this.deps.store.all();
    this.job?.abort.abort();
    this.deps.store.clearAll();
    this.changed();
    for (const record of records) await this.removeFiles(record);
  }

  /** Stop fetching. What was under way is queued again, for `resume`. */
  stop(): void {
    this.stopped = true;
    this.cancelRetry?.();
    this.job?.abort.abort();
  }

  private has(media: MediaSummary): boolean {
    return this.deps.store.all().some((record) => record.state !== 'failed'
      && (record.itemId === media.id || media.mediaIds.includes(record.mediaId)));
  }

  private forget(mediaId: string): void {
    if (this.job?.mediaId === mediaId) this.job.abort.abort();
    this.deps.store.remove(mediaId);
  }

  private start(): void {
    this.stopped = false;
    this.held = undefined;
    this.cancelRetry?.();
    this.changed();
    void this.run();
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      // Before the first download, whose file no record names until it is complete.
      if (!this.swept) await this.sweep();
      this.swept = true;
      while (!this.stopped && !this.held) {
        // With none under way, one that says `downloading` was interrupted.
        const [next] = this.stored(() => this.deps.store.pending());
        if (!next) break;
        await this.download(next);
      }
    } catch (error) {
      if (this.held !== 'storage') throw error;
      this.changed();
    } finally {
      this.running = false;
    }
  }

  /** Use the store, and hold the queue if the device refuses. */
  private stored<T>(use: () => T): T {
    try {
      return use();
    } catch (error) {
      this.held = 'storage';
      throw error;
    }
  }

  private save(mediaId: string, change: DownloadChange): void {
    this.stored(() => this.deps.store.patch(mediaId, change));
  }

  private async download(record: DownloadRecord): Promise<void> {
    const { mediaId } = record;
    const job: Job = { mediaId, abort: new AbortController() };
    const { signal } = job.abort;
    this.job = job;
    const partials: DownloadFile[] = [];
    let session: PlaybackSession | undefined;
    let failure: DownloadFailure = { kind: 'session' };
    try {
      this.save(mediaId, { state: 'downloading', failure: undefined });
      this.changed();
      const file = await this.fileFor(record, signal);
      if (file.playable) {
        session = await this.deps.sessions.resolve(record.media, this.deps.capabilities(), 0, {
          mode: 'direct', video: 'copy', audio: 'copy', ...(file.mediaId ? { mediaId: file.mediaId } : {}),
        }, { signal });
        stopIfAborted(signal);
        failure = { kind: 'transfer' };
        const media: DownloadFile = { kind: 'media', name: `${safeName(mediaId)}${extensionFor(session)}` };
        partials.push(media);
        const saved = await this.transfer(session, media, mediaId, signal);
        stopIfAborted(signal);
        const cover: DownloadFile = { kind: 'artwork', name: `${safeName(mediaId)}.img` };
        partials.push(cover);
        const artworkUri = await this.saveCover(record.media, cover, signal);
        stopIfAborted(signal);
        this.save(mediaId, {
          state: 'complete', fileId: session.mediaId, localUri: saved.uri, artworkUri, bytesTotal: saved.bytes ?? session.source.sizeBytes,
        });
        partials.length = 0;
      } else {
        this.save(mediaId, { state: 'failed', failure: { kind: 'not-playable' } });
      }
    } catch (error) {
      await this.failed(record, failure, error, signal);
    } finally {
      for (const file of partials) await this.deps.files.remove(file).catch(() => undefined);
      if (session) await this.deps.sessions.stop(session.sessionId).catch(() => undefined);
      this.live.delete(mediaId);
      this.job = undefined;
      this.changed();
    }
  }

  /**
   * Which file to fetch, and whether this device plays it as it is. The
   * node's operations do not come into that: the copy is played off the disk.
   * Facts that could not be read, though a node answered, stop nothing.
   */
  private async fileFor(record: DownloadRecord, signal: AbortSignal): Promise<{ mediaId?: string; playable: boolean }> {
    let files: readonly PlaybackMediaFacts[] = [];
    try {
      files = await this.deps.facts.facts({ itemId: record.itemId }, signal);
    } catch (error) {
      if (signal.aborted || holdFor(error)) throw error;
    }
    stopIfAborted(signal);
    const { mediaIds } = record.media;
    const capabilities = this.deps.capabilities();
    const options = { overrides: this.deps.overrides?.() };
    const mediaId = record.fileChosen
      ? record.mediaId
      : chooseAmongFiles(files, capabilities, options, mediaIds)?.mediaId ?? (mediaIds.length === 1 ? mediaIds[0] : undefined);
    const facts = files.find((file) => file.mediaId === mediaId);
    return { mediaId, playable: !facts || choosePlaybackInstruction(facts.profile, capabilities, options).mode === 'direct' };
  }

  private async transfer(session: PlaybackSession, file: DownloadFile, mediaId: string, signal: AbortSignal): Promise<DownloadedFile> {
    const { url, sizeBytes } = session.source;
    const timer = new TransferTimer(this.deps.now);
    const saved = await this.deps.files.fetch(url, file, {
      signal,
      onProgress: (bytesWritten, bytesTotal = sizeBytes) => {
        if (signal.aborted) return;
        timer.progress(bytesWritten);
        this.live.set(mediaId, { bytesWritten, bytesTotal });
        this.progressed();
      },
    });
    const sample = timer.sample();
    if (sample) this.deps.recordTransfer?.(url, sample.bytes, sample.durationMs);
    return saved;
  }

  /** The cover beside the media. Its failure does not fail the download. */
  private async saveCover({ artwork, musicContext }: MediaSummary, file: DownloadFile, signal: AbortSignal): Promise<string | undefined> {
    const ref = artwork?.poster ?? artwork?.thumbnail ?? musicContext?.artwork ?? artwork?.backdrop;
    // A host's file transfer sends no Authorization header, so only a signed URL will do.
    const source = ref && this.deps.artworkUrls(ref).find((candidate) => !candidate.requiresAuthorization);
    if (!source) return undefined;
    try {
      return (await this.deps.files.fetch(source.url, file, { signal, onProgress: () => undefined })).uri;
    } catch {
      await this.deps.files.remove(file).catch(() => undefined);
      return undefined;
    }
  }

  /**
   * An aborted download is queued again if it still has a record: `stop`
   * leaves one, and a cancelled title may have been asked for anew. With no node to be
   * had the queue holds, so that one lost connection does not fail every item.
   * A record the device would not save is left as it was, to be taken up again.
   */
  private async failed(record: DownloadRecord, failure: DownloadFailure, error: unknown, signal: AbortSignal): Promise<void> {
    if (this.held === 'storage') return;
    const hold = signal.aborted ? undefined : failure.kind === 'transfer' ? await this.holdAfterTransfer(record, signal) : holdFor(error);
    if (signal.aborted || hold) {
      this.held = hold;
      if (hold === 'busy' && !this.stopped) this.cancelRetry = this.deps.after(BUSY_RETRY_MS, () => this.start());
      this.save(record.mediaId, { state: 'queued' });
      return;
    }
    const code = failure.kind === 'session' ? playbackFailureCode(error) : undefined;
    this.save(record.mediaId, { state: 'failed', failure: { ...failure, ...(code ? { code } : {}) } });
  }

  /** A host's transfer error does not say whether the connection went, so ask the cluster something. */
  private async holdAfterTransfer(record: DownloadRecord, signal: AbortSignal): Promise<DownloadHold | undefined> {
    try {
      await this.deps.facts.facts({ itemId: record.itemId }, signal);
      return undefined;
    } catch (error) {
      return holdFor(error);
    }
  }

  private async removeFiles(record: DownloadRecord): Promise<void> {
    for (const [kind, uri] of [['media', record.localUri], ['artwork', record.artworkUri]] as const) {
      if (uri) await this.deps.files.remove({ kind, name: uri.slice(uri.lastIndexOf('/') + 1) }).catch(() => undefined);
    }
  }

  /** Delete what a killed app left: files that no record names, if every record could be read. */
  private async sweep(): Promise<void> {
    const others = this.deps.otherFiles();
    const own = this.stored(() => this.deps.store.fileNames());
    if (!others || !own) return;
    const files = await this.deps.files.list().catch(() => []);
    for (const file of files) {
      if (!own.has(file.name) && !others.has(file.name)) await this.deps.files.remove(file).catch(() => undefined);
    }
  }

  private progressed(): void {
    const now = this.deps.now();
    const interval = this.deps.notifyIntervalMs ?? DEFAULT_NOTIFY_INTERVAL_MS;
    this.snapshot = undefined;
    if (this.lastNotifiedAt !== undefined && now - this.lastNotifiedAt < interval) return;
    this.lastNotifiedAt = now;
    this.changed();
  }

  private changed(): void {
    this.snapshot = undefined;
    for (const listener of this.listeners) listener();
  }
}
