export type IngestJobState = 'queued' | 'scanning' | 'importing' | 'cataloguing' | 'paused' | 'blocked' | 'completed' | 'cancelled' | 'failed';
/**
 * `verify_queued` (server 0.61.0) is waiting to check the pieces already on
 * disk while another torrent is checked, which libtorrent does one at a time;
 * not terminal, and it takes pause and cancel as `queued` does. Before 0.61.0
 * it read as `verifying` with no progress, which looked like a stall.
 * `verifying` is a check in progress on this job, with `eta_seconds` from
 * 0.61.0. `awaiting_node` (0.64.0) is a cluster request no node has claimed
 * yet, and coincides with phase `awaiting_node`. A claimed job whose owner
 * has no live view reports its phase's name here (`downloading`,
 * `importing`, ...).
 *
 * `failed` is not final from server 0.62.0 while the job's linked ingest can
 * still be resumed: resuming that ingest by any route brings the torrent job
 * back to `importing`, then `cataloguing` and `completed`. Before, only the
 * torrent's own retry did.
 */
export type TorrentJobState = 'awaiting_node' | 'queued' | 'metadata' | 'downloading' | 'verify_queued' | 'verifying' | 'downloaded' | 'importing' | 'cataloguing' | 'paused' | 'blocked' | 'completed' | 'cancelled' | 'failed';

export interface StagingStatus {
  path: string;
  limit_bytes: number;
  disk_bytes: number;
  reserved_bytes: number;
  accounted_bytes: number;
  /**
   * False when the staging directory is missing, its disk absent, and nothing
   * is staged (server 0.90.80); absent from an older node.
   */
  available?: boolean;
}

export interface IngestStatus {
  enabled: boolean;
  staging: StagingStatus;
}

export interface TorrentStatus {
  enabled: boolean;
  build_available: boolean;
  search_enabled: boolean;
}

/**
 * Why an ingest job is blocked or failed, from server 0.56.0. Codes are what a
 * client acts on and words; `error` is the server's English for people.
 * Blocked: the source is in a state the job is waiting on. Failed: the job
 * stopped. `import_failed` is also what jobs recorded before 0.56.0 carry. A
 * newer server may send a code not listed here, so a client needs a fallback.
 * The four in `IngestFileErrorCode` belong to a file from server 0.93.4; a job
 * carries one only from an older node, or if it failed before that.
 */
export type IngestJobErrorCode =
  | 'source_unavailable' | 'source_not_regular' | 'source_scan_interrupted' | 'source_changed_during_scan'
  | 'source_disappeared' | 'source_changed' | 'source_unreadable' | 'source_seek_failed' | 'source_short_read'
  | 'source_is_symlink' | 'no_supported_media' | 'destination_parent_not_directory' | 'partial_not_file'
  | 'destination_conflict' | 'namespace_short_write' | 'size_mismatch' | 'metadata_unavailable'
  | 'filesystem_error' | 'import_failed'
  // Server 0.90.80, blocked: a staged source while the node's staging
  // directory is missing. It retries by itself.
  | 'staging_unavailable'
  // Blocked: no node present could take the imported bytes (its DATA disk is
  // offline, stalled or full). It retries by itself and keeps what it copied.
  | 'storage_unavailable';

/**
 * Why one file of an ingest job failed, from server 0.93.4: the file fails
 * alone, its source is left as it is, and the job goes on. The set is open.
 */
export type IngestFileErrorCode = 'destination_parent_not_directory' | 'partial_not_file' | 'destination_conflict' | 'size_mismatch';

/**
 * Why a torrent job failed or is blocked, from server 0.56.0. A torrent whose
 * ingest failed carries the ingest's own code, else `ingest_failed`; while
 * importing it mirrors its ingest's code. `staging_full` is blocked.
 * `torrent_failed` is what jobs recorded before 0.56.0 carry.
 */
export type TorrentJobErrorCode =
  | 'restore_failed' | 'ingest_missing' | 'ingest_cancelled' | 'torrent_error' | 'staging_full'
  | 'ingest_submit_failed' | 'ingest_failed' | 'torrent_failed'
  // Server 0.63.0, both on a `failed` job and neither retryable; clear it and
  // add the torrent again. `duplicate_torrent`: two jobs held one torrent
  // before 0.63.0, and the newer lost it at restart. `torrent_fault`: the
  // download engine faulted on this job alone.
  | 'duplicate_torrent' | 'torrent_fault'
  // Server 0.64.0: the node that claimed the job could not start it.
  | 'adopt_failed'
  // Server 0.90.80, blocked: the node's staging directory is missing. The
  // download is held and resumes by itself when the directory is back.
  | 'staging_unavailable'
  | IngestJobErrorCode;

/**
 * Where a torrent job stands in the cluster, from server 0.64.0: the level to
 * group or filter on. `state` is the detail within it, `desired` the intent.
 */
export type TorrentJobPhase = 'awaiting_node' | 'downloading' | 'importing' | 'completed' | 'failed' | 'cancelled';

/** What the operator asked for, which `phase` and `state` follow (0.64.0). */
export type TorrentJobDesired = 'active' | 'paused' | 'cancelled';

/** Why a job's `desired` cannot be applied yet (0.64.0). */
export type TorrentDesiredBlockedReason = 'owner_unreachable' | 'pinned_node_unavailable' | 'no_capable_node';

/**
 * Which node a list was read from, and how fresh (0.64.0), so a node missing
 * or stale is visible instead of silently absent.
 */
export interface AcquisitionSource {
  node_id: string;
  local: boolean;
  reachable: boolean;
  as_of_unix_ms: number | null;
}

export interface IngestJob {
  id: string;
  /** The node that owns and runs the job, on every job object; absent from an older node. */
  node_id?: string;
  source_type: string;
  source_ref: string | null;
  display_name: string;
  /** The resolved source path, on the owning node's own filesystem. */
  source_path: string;
  /** The source is Macha's own (a torrent payload in staging), not the operator's. */
  source_owned: boolean;
  /** Whether `clear` deletes the imported source; see the server's *What clear and cancel delete*. */
  delete_source_on_clear: boolean;
  /**
   * From server 0.93.4, `completed` does not mean every file landed: a job with
   * failed files ends `completed` with a null `error_code`. Read `files_failed`.
   */
  state: IngestJobState;
  /** Bytes to copy. A failed or cancelled file is out of this, from server 0.93.4 and 0.91.2. */
  bytes_total: number;
  bytes_completed: number;
  /** Files in the plan. A failed or cancelled file is out of this, from server 0.93.4 and 0.91.2. */
  files_total: number;
  files_completed: number;
  /** Files that failed on an error of their own (server 0.93.4); absent from an older node. */
  files_failed?: number;
  rate_bytes_per_second: number;
  eta_seconds: number | null;
  progress: number | null;
  current_file: string | null;
  current_destination: string | null;
  created_unix_ms: number;
  updated_unix_ms: number;
  /** The server's English, for people. Act on `error_code`. */
  error: string | null;
  /** Null when none. Absent on a node older than 0.56.0. */
  error_code?: IngestJobErrorCode | (string & {}) | null;
  /** The job's imported files through the catalogue, without `items` in a list. */
  catalogue?: IngestCatalogueSummary;
}

/** Where one file of an ingest job stands (server 0.91.2). The set is open. */
export type IngestJobFileState = 'queued' | 'importing' | 'paused' | 'completed' | 'skipped' | 'cancelled' | 'failed' | (string & {});

/** One imported file of a job, from `ingestJob` only. */
export interface IngestJobFile {
  /** Its position in the job's plan, which the per-file actions name (server 0.91.2); absent from an older owner. */
  index?: number;
  /** Absent from an owner before 0.91.2. */
  state?: IngestJobFileState;
  source_path: string;
  destination_path: string;
  size: number;
  copied: number;
  completed: boolean;
  skipped: boolean;
  /** False for a sidecar or an extra of a TV series (server 0.93.4), which is imported but not sent to the catalogue. */
  catalogue_candidate: boolean;
  /** Why this file failed: null unless its `state` is `failed`, absent from a node before 0.93.4. */
  error_code?: IngestFileErrorCode | (string & {}) | null;
  /** The server's English, for people, beside `error_code`. */
  error?: string | null;
}

/** One imported file's catalogue progress, from `ingestJob` only. */
export interface IngestCatalogueItem {
  /** The catalogue hint. */
  id: string;
  path: string;
  state: 'queued' | 'processing' | 'deferred' | 'catalogued' | 'no_match' | 'failed' | (string & {});
  provider: string | null;
  media_id: string | null;
  result: string | null;
  priority: number;
  attempts: number;
  error_code: string | null;
  error: string | null;
  /** The catalogue items the file became. */
  catalogue_item_ids: string[];
}

/**
 * One job as its owning node answers it (`GET /api/v1/ingest/jobs/{id}`),
 * for a per-job screen: its files, and each file's catalogue progress. When
 * the owner cannot be asked, the job is as last polled and `catalogue.items`
 * is null.
 */
export interface IngestJobDetail extends IngestJob {
  files: IngestJobFile[];
  catalogue?: IngestCatalogueSummary & { items: IngestCatalogueItem[] | null };
}

/** Where to run an ingest job (server 0.91.1). */
export interface IngestAddOptions {
  /**
   * The node that runs the job and reads `path` on its own filesystem,
   * against its own `ingest.source_roots`. Absent is the node that receives
   * the request. See `ingestNodes` for the nodes that can be named.
   */
  nodeId?: string;
}

export interface IngestAddResult {
  id: string;
  /** The node running the job, as the server names it; null from a node before 0.91.1. */
  nodeId: string | null;
  /**
   * Set when a node was asked for and the job does not run there: the
   * receiving node is older than 0.91.1, ignored `node_id`, and runs the job
   * itself, reading `path` on its own filesystem. A host says so.
   */
  placementIgnored?: true;
}

// Post-import cataloguing of what the torrent delivered, reported per job by
// the server since 0.28.1. A torrent whose payload landed but matched nothing
// in the catalogue is a successful download and a failed acquisition, and only
// these counts tell the two apart.
export type TorrentCatalogueState = 'waiting' | 'processing' | 'completed' | 'completed_with_issues';

/** An ingest job's catalogue counts: the same fields and rule as a torrent's. */
export type IngestCatalogueSummary = TorrentCatalogueSummary;

export interface TorrentCatalogueSummary {
  total: number;
  pending: number;
  catalogued: number;
  no_match: number;
  failed: number;
  state: TorrentCatalogueState;
}

/** A job's extent publication, as `TorrentJob.publication` reports it. */
export interface TorrentPublication {
  published_extents: number;
  extents: number;
  published_bytes: number;
  bytes: number;
  progress_age_ms: number;
}

/**
 * A torrent job. From server 0.64.0 torrents belong to the cluster: a job is
 * requested of the cluster, claimed by a torrent-capable node (or the one it
 * is pinned to), and served by every node from memory.
 *
 * **Actions record intent.** Pause, resume, retry and cancel answer with the
 * job carrying the new `desired`, while `state` still shows what was; the
 * owner applies it within one `refreshIntervalMs`, and `desired_applied` turns
 * true. A host shows the change as pending until then, and as stale once
 * twice `refreshIntervalMs` has passed with it still false.
 */
/**
 * The swarm as the owning node's engine sees it (server 0.90.20). `seeds`
 * and `peers` are what trackers report, null when none has said; they are
 * not the job's own `seeds` and `peers`. `availability` is the copies of
 * the torrent among connected peers and this node: below 1.0, some piece
 * is held by no one connected, and the download cannot finish until such a
 * peer appears.
 */
export interface TorrentSwarm {
  seeds: number | null;
  peers: number | null;
  availability: number;
}

export interface TorrentJob {
  id: string;
  name: string;
  info_hash: string | null;
  /** Absent on a node older than 0.64.0. */
  phase?: TorrentJobPhase;
  state: TorrentJobState;
  /** Absent on a node older than 0.64.0. */
  desired?: TorrentJobDesired;
  desired_changed_unix_ms?: number;
  /** True once the owner has acted on the current `desired`. */
  desired_applied?: boolean;
  desired_blocked_reason?: TorrentDesiredBlockedReason | (string & {}) | null;
  /**
   * The live fields below are null when the owner's live view is unavailable
   * (0.64.0); `live_as_of_unix_ms` says how old they are when present.
   */
  bytes_total: number | null;
  bytes_completed: number | null;
  download_rate: number | null;
  upload_rate: number | null;
  uploaded_total: number | null;
  peers: number | null;
  seeds: number | null;
  live_as_of_unix_ms?: number | null;
  /** The node pinned at add, if any (0.64.0). */
  pinned_node_id?: string | null;
  /**
   * The node holding this job's ingest job, the node that ran the torrent;
   * null while there is none (server 0.90.20, absent before). Tom asked that
   * clients be told which node has it.
   */
  ingest_node_id?: string | null;
  /** The swarm while the owning node's engine runs the torrent; null otherwise (server 0.90.20, absent before). */
  swarm?: TorrentSwarm | null;
  /** How long after completion the job is removed; null is never (0.64.0). */
  remove_after_ms?: number | null;
  remove_at_unix_ms?: number | null;
  completed_unix_ms?: number | null;
  /**
   * Publication of a finished download's extents into the store, before its
   * ingest is submitted (server 0.71.0), for a progress indicator on the
   * stage that otherwise shows `downloaded` at progress 1 with nothing
   * moving. Present from the first verified piece until the ingest is
   * submitted; null during importing, when the owner has no live view, or
   * with no publication record; absent from a node before 0.71.0.
   * "Publishing now" is `published_extents < extents`, not presence.
   * `progress_age_ms` is how long ago `published_extents` last advanced, on
   * the owner's clock at `live_as_of_unix_ms`: a fraction that stops rising
   * while that grows is stalled, not slow. After 10 minutes without progress
   * the owner imports anyway and copies the rest.
   */
  publication?: TorrentPublication | null;
  /**
   * Why a job is waiting (server 0.71.0): `extent_publication` while it is
   * `downloaded` and publication is incomplete; null otherwise.
   */
  waiting_reason?: 'extent_publication' | (string & {}) | null;
  /**
   * Absent on a node older than 0.28.1, which does not report it. The package
   * supports mixed-version clusters, so absent stays absent: never a default.
   */
  catalogue?: TorrentCatalogueSummary;
  eta_seconds: number | null;
  progress: number | null;
  ingest_job_id: string | null;
  /** The node running it, null while no node has claimed it (0.64.0). */
  node_id?: string | null;
  created_unix_ms: number;
  updated_unix_ms: number;
  /** The server's English, for people. Act on `error_code`. */
  error: string | null;
  /** Null when none. Absent on a node older than 0.56.0. */
  error_code?: TorrentJobErrorCode | (string & {}) | null;
}

export interface AcquisitionSnapshot {
  ingestStatus: IngestStatus;
  torrentStatus: TorrentStatus;
  ingestJobs: IngestJob[];
  torrentJobs: TorrentJob[];
  /** Which nodes each list was read from (0.64.0); empty from an older node. */
  ingestSources: AcquisitionSource[];
  torrentSources: AcquisitionSource[];
  /** How often to poll the lists, as the server states it (0.64.0). */
  refreshIntervalMs?: number;
}

/** Where to run a torrent, and whether to remove it once done (0.64.0). */
export interface TorrentAddOptions {
  /** Pin to one torrent-capable node; absent lets the cluster choose. */
  nodeId?: string;
  /** Remove after completion: 0..86_400_000 ms, null for never, absent for the cluster default. */
  removeAfterMs?: number | null;
  /**
   * Add it already paused (server 0.71.0): recorded paused in the same write
   * as the add, so no node starts it before a later pause could land. Sent
   * only when true, so an older node sees the request it always did.
   */
  paused?: boolean;
}

export interface TorrentAddResult {
  id: string;
  infoHash: string | null;
  /** The node it was pinned to; null when the cluster chooses. */
  pinnedNodeId: string | null;
  /** The new job, from 0.64.0; absent from an older node. */
  job?: TorrentJob;
  /**
   * Set when a paused add reached a node before 0.71.0, which ignored
   * `paused`: true when core paused the job just after adding it; false when
   * that pause failed, so the torrent was added and is running, and a host
   * should say so and offer to pause it from the list.
   */
  pausedAfterAdd?: boolean;
  /** Why the pause after the add failed, where it did (`pausedAfterAdd: false`). */
  pauseError?: unknown;
}

export interface TorrentJobUpdate {
  /** 0..86_400_000 ms, or null for never. */
  removeAfterMs?: number | null;
  /** Pin to a node, or null to let the cluster choose; only before a node claims it. */
  nodeId?: string | null;
}

/** A torrent-capable node, for the selector on add (`GET /api/v1/torrents/nodes`, 0.64.0). */
export interface TorrentNode {
  node_id: string;
  host: string;
  local: boolean;
  reachable: boolean;
  as_of_unix_ms: number | null;
  max_active: number;
  active_jobs: number;
  /** Whether it takes a new job now. */
  accepting: boolean;
  /** `staging_unavailable` from server 0.90.80, ahead of `slots_full` and `staging_full`. */
  not_accepting_reason: 'staging_unavailable' | 'slots_full' | 'staging_full' | 'draining' | 'unreachable' | (string & {}) | null;
  /** `available` is false when the staging directory is missing (server 0.90.80); absent from an older node. */
  staging: { limit_bytes: number; disk_bytes: number; reserved_bytes: number; free_bytes: number; available?: boolean };
}

export interface TorrentNodes {
  nodes: TorrentNode[];
  refreshIntervalMs?: number;
  /** The cluster's remove-after-completion default; null is never. */
  defaultRemoveAfterMs?: number | null;
}

/** What to do with an owned source whose files partly failed, when clearing its job (server 0.97.0). */
export type ClearSource = 'keep' | 'delete';

export interface ClearOptions {
  /**
   * The person's answer to `409 failed_files_present`. Sent as the body
   * `{"source": ...}`; any other value is the server's `400 bad_request`.
   */
  source?: ClearSource;
}

/** One file that failed to import, as a `failed_files_present` refusal lists it (server 0.97.0). */
export interface ClearFailedFile {
  index: number;
  source_path: string;
  error_code: string | null;
  /** The server's own sentence, for a host that shows it. */
  error: string | null;
}

/** `409`: clearing this job would delete an owned source with failed files. Ask, then clear with `source`. */
export const FAILED_FILES_PRESENT_CODE = 'failed_files_present';

export interface AcquisitionApi {
  snapshot(): Promise<AcquisitionSnapshot>;
  /**
   * Imports a path, on the named node where given (server 0.91.1). Refusals
   * arrive as `MachaAcquisitionApiError` (read through `acquisitionError`):
   * `400 bad_request` with the running node's own `detail` (path missing,
   * outside its source roots, ingest disabled there); `409 placement_failed`
   * with `reason` `node_not_member` or `node_not_ingest_capable`;
   * `503 node_unreachable`, try later.
   */
  submitPath(path: string, options?: IngestAddOptions): Promise<IngestAddResult>;
  /** One job, as its owner answers it, with its files and catalogue items. */
  ingestJob(id: string): Promise<IngestJobDetail>;
  /** Adds a torrent to the cluster. The job comes back from 0.64.0, so it can show at once. */
  submitMagnet(magnet: string, options?: TorrentAddOptions): Promise<TorrentAddResult>;
  pauseIngest(id: string): Promise<IngestJob>;
  /**
   * One file of a job, by its `index` (server 0.91.2), answering the job as
   * it now stands. A job whose remaining files are all paused reads `paused`;
   * resuming one of them resumes it, and `resumeIngest` resumes every paused
   * file. A cancelled file leaves the job's `files_total` and `bytes_total`.
   * These work on a `failed` job too (server 0.93.4; 409 before), which
   * `resumeIngest` can restart. A file that is itself `failed` stays failed:
   * cancelling it leaves it out of `files_failed`, and to try it again, deal
   * with the cause and `submitPath` its `source_path` as a new job.
   * `404 not_found` is no such job or index. `409 invalid_state` is a file
   * that cannot take the action (completed, skipped, already cancelled, a
   * pause of a paused file, a resume of one not paused, a pause or resume of
   * a failed file), a finished job (`cataloguing`, `completed`, `cancelled`),
   * or an owner before 0.91.2. `503 node_unreachable` is an owner that could
   * not be asked.
   */
  pauseIngestFile(jobId: string, index: number): Promise<IngestJob>;
  resumeIngestFile(jobId: string, index: number): Promise<IngestJob>;
  cancelIngestFile(jobId: string, index: number): Promise<IngestJob>;
  resumeIngest(id: string): Promise<IngestJob>;
  cancelIngest(id: string): Promise<IngestJob>;
  /**
   * Clears a job. With `delete_source_on_clear` and an owned source, such as a
   * torrent's payload, the whole source goes, a failed file's bytes included,
   * and that file can no longer be retried.
   *
   * **From server 0.97.0 the server asks first.** A clear that would delete
   * an owned source some of whose files failed to import is refused
   * `409 failed_files_present` (`FAILED_FILES_PRESENT_CODE`), and
   * `clearFailedFiles(error)` lists those files. The host asks the person
   * and clears again with `{ source: 'keep' }` or `{ source: 'delete' }`.
   * Without options no body is sent, and only such a job sees the 409.
   */
  clearIngest(id: string, options?: ClearOptions): Promise<void>;
  pauseTorrent(id: string): Promise<TorrentJob>;
  resumeTorrent(id: string): Promise<TorrentJob>;
  retryTorrent(id: string): Promise<TorrentJob>;
  cancelTorrent(id: string): Promise<TorrentJob>;
  /** Clears a torrent job; asks first from server 0.97.0, as `clearIngest` does. */
  clearTorrent(id: string, options?: ClearOptions): Promise<void>;
  /**
   * Changes a job's removal after completion, or its pin (0.64.0). Applied at
   * once, answering the job. A pin is changed only while the phase is
   * `awaiting_node`, otherwise 409 `invalid_state`; one to a node that cannot
   * run torrents is 409 `placement_failed`, reason `node_not_torrent_capable`.
   */
  updateTorrent(id: string, update: TorrentJobUpdate): Promise<TorrentJob>;
  /** The torrent-capable nodes, for choosing one on add (0.64.0). */
  torrentNodes(): Promise<TorrentNodes>;
}
