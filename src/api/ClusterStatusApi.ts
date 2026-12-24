import type { IdentityAssociationReset } from './ManageApi.js';
import { DEFAULT_REQUEST_TIMEOUT_MS, fetchWithTimeout, mergeRequestHeaders, normalizeBaseUrl, withResponseBody } from './httpCompat.js';
import { NO_AUTH, type AuthenticatedFetch } from './SessionManager.js';
import { isGatewayConnectionFailure, serverUnreachable } from './serverConnection.js';

export type TelemetryFreshness = 'live' | 'stale' | 'last_known' | 'unavailable';
export type NodeState = 'online' | 'offline' | 'retired';
export type NodePhase = 'starting' | 'recovering' | 'ready' | 'unknown';
export type ClusterHealth = 'healthy' | 'recovering' | 'degraded' | 'critical';
export type MetadataAvailability = 'unavailable' | 'read-only' | 'writable';

export type StartupPhase = 'starting' | 'recovering' | 'ready' | 'failed';
export type StartupSubsystemState = 'starting' | 'recovering' | 'ready' | 'failed';

export interface ClusterStartupStatus {
  phase: StartupPhase;
  /** `recovery_failed` when startup failed, else null. Absent before 0.56.0. */
  error_code?: 'recovery_failed' | (string & {}) | null;
  control_plane: StartupSubsystemState;
  api: StartupSubsystemState;
  data_storage: StartupSubsystemState;
  /**
   * The node has disks configured and none online (server 0.93.4). `data_storage`
   * still reads `ready`, and `startupReadyCount` counts it so, because it only
   * says recovery finished: only this says the disks are gone. It clears when
   * one comes back. Absent from an older node, which cannot say.
   */
  data_storage_degraded?: boolean;
  control_storage: StartupSubsystemState;
  cache: StartupSubsystemState;
  retention: StartupSubsystemState;
  metadata: StartupSubsystemState;
  services: StartupSubsystemState;
  started_at_unix_ms: number;
  ready_at_unix_ms: number | null;
  error: string | null;
}

/**
 * A store's size, as Status reports it for a node's `storage`, `cache` and
 * `control_storage` and the cluster's totals. With `available` false the
 * server has no fresh reading: `used_bytes` and `free_bytes` are null, and
 * `capacity_bytes` is null unless the node's capacity is known from
 * membership. Never show a null as zero.
 */
export interface ByteUsage {
  available: boolean;
  capacity_bytes: number | null;
  used_bytes: number | null;
  free_bytes: number | null;
}

export interface NodeRuntimeStatus {
  uptime_ms?: number;
  rss_bytes?: number;
  process_cpu_percent?: number;
  load1?: number;
  /**
   * CPUs available to the node. Optional because older nodes do not report it;
   * without it `load1` cannot be compared between machines of different sizes,
   * so the client's capacity ranking abstains rather than guess.
   */
  cpu_cores?: number;
  /**
   * Physical RAM on the machine, not the node's own footprint; `rss_bytes`
   * above is the process's resident set and answers a different question.
   * Optional for the same reason as `cpu_cores`: older nodes do not send it.
   *
   * Reported for display only. Unlike `cpu_cores`, which makes `load1`
   * comparable between machines of different sizes, total memory does not
   * make any other figure mean more: a node is not slower for having less of
   * it until it runs out, and by then `load1` is already saying so. The
   * endpoint ranking deliberately does not read it: ranking on total memory
   * would prefer a large thrashing machine to a small healthy one, which is
   * not a subtle inaccuracy but the axis voting for the wrong node.
   */
  memory_total_bytes?: number;
  peers_known?: number;
  peers_active?: number;
  rpc_connections_created?: number;
  rpc_connections_reused?: number;
  rpc_connections_canonical?: number;
}

/**
 * The deadlines this node enforces on itself, so a client stops guessing them.
 *
 * **Each node's statement about itself**, relayed by whichever node answers the
 * status call exactly as `load1` and `cpu_cores` are. No node computes these
 * for a peer, and nothing here is a cluster-wide figure.
 *
 * **Absent means the node cannot say**: it predates server 0.46.2, or it runs
 * with `streaming.enabled` false and will not honour a playback budget it does
 * not run. Never read absence as a default: a client that substitutes its own
 * number has invented one, and a number that came from nowhere is
 * indistinguishable at runtime from one the node sent.
 *
 * The pair is all-or-nothing on the wire. A truncated record reports neither
 * rather than pairing a real startup budget with a fabricated hold, so a client
 * never has to wonder whether one of the two is genuine.
 *
 * Both move under a live session: the node's `reconfigure()` applies them
 * immediately with no restart. Read them per cycle rather than caching them
 * against an endpoint for the life of the process.
 */
/** One kind of source's transcode rate on a node (server 0.70.0). */
export interface WireTranscodeRate {
  kind: 'video' | 'audio';
  codec: string;
  /** Video only. */
  bit_depth?: number;
  /** Video only: 576, 720, 1080, 1440, 2160 or 4320. */
  height_class?: number;
  rate: number;
  observations: number;
  concurrent: number;
}

export interface NodePlaybackBudgets {
  /**
   * How long this node may take to bring a transformed stream up before it
   * abandons the attempt: its `startup_timeout_ms`.
   *
   * Bounds what the *node* spends: it starts when the node begins work and
   * stops when the node gives up on itself. Getting the request there and the
   * response back is outside it, which is what
   * `ENDPOINT_TRANSPORT_ALLOWANCE_MS` covers.
   */
  startup_timeout_ms?: number;
  /**
   * Server 0.69.0, `start=async`: a start fails only when its progress has
   * not moved for this long. Its absence means the node cannot start
   * without blocking.
   */
  startup_no_progress_ms?: number;
  /** The longest a start's long-poll is held (0.69.0). */
  start_wait_max_ms?: number;
  /** How long a failed start stays readable before 404 (0.69.0). */
  start_failed_retention_ms?: number;
  /**
   * How fast this node has transcoded each kind of source (server 0.70.0):
   * the median of its last finished transcodes of a minute or more, media
   * time over producing time. Below 1 it has not kept up with that kind.
   * Measured, never estimated; a kind never transcoded is absent.
   */
  transcode_rates?: WireTranscodeRate[];
  /**
   * How long this node holds a request for a fragment it has not produced yet
   * before answering `500 segment_not_ready`: its `segment_timeout_ms`.
   *
   * A hold is the node working, not the node failing. Any client deadline that
   * expires inside one abandons a node that was about to answer.
   */
  segment_timeout_ms?: number;
  /**
   * How long this node keeps a transcode pipeline alive with nothing pulling
   * from it before reclaiming the engine: its `streaming.pipeline_idle_ms`.
   *
   * **Not the session clock.** `pipeline_idle` reclaims the *engine* while
   * `session_idle` erases the *session*, and they are half an hour apart. A
   * standby held inside this window still has a warm engine to promote onto;
   * one held past it promotes onto a live session with a cold pipeline, which
   * costs a cold start rather than a failure.
   *
   * Absent on any node older than 0.48.0, and absent is not zero: core keeps
   * the floor the server guarantees instead. `config_base.cpp:359` refuses to
   * start a node with this under ten seconds, so 10,000 ms is true of every
   * node that is running at all.
   */
  pipeline_idle_ms?: number;
}

export interface ClusterNodeStatus {
  id: string;
  state: NodeState;
  // Older nodes in a mixed-version cluster may not report this yet.
  phase?: NodePhase;
  telemetry_freshness: TelemetryFreshness;
  observed_at_unix_ms: number;
  live_age_ms: number | null;
  version: string;
  /**
   * The Dannan and Dagda libraries the node runs, in full (`0.11.1`), from its
   * telemetry alone (server 0.95.3): null when it has sent none, absent from
   * an older node. Display only.
   */
  dannan_version?: string | null;
  dagda_version?: string | null;
  /** The operator's name for the node (server 0.70.0), or null where it has none. Display only. */
  node_name?: string | null;
  host: string;
  port: number;
  /**
   * The URL a client dials to reach this node's HTTP API: scheme, host and
   * optional port, never a path.
   *
   * Distinct from `host`/`port` above, which is the node's internal RPC bind
   * address: a different plane, never proxied, and not necessarily reachable
   * or even the right protocol for REST calls. Displaying `host:port` as
   * though it were the API is a mistake two clients made independently before
   * this field existed.
   *
   * It has to be a whole URL rather than a host and a port because neither the
   * scheme nor the port of the outer address is derivable from the bind: with
   * TLS offload in front of the API, the node serves plain HTTP on its own port
   * while clients must be told HTTPS on the proxy's.
   *
   * Optional because a node predating this does not send it. It arrives absent
   * rather than partial (the server rejects anything without `://`), so a
   * client can treat presence as sufficient and never has to guess a scheme.
   */
  api_endpoint?: string;
  failure_domain: string;
  metadata_generation: number;
  storage: ByteUsage;
  cache: ByteUsage;
  /**
   * The node's control store (its metadata objects) against its limit, from
   * fresh telemetry only (server 0.95.4); absent from an older node. A full
   * one refuses every metadata write on its node, and one within 5% of its
   * limit makes the cluster `degraded` with a condition saying so.
   */
  control_storage?: ByteUsage;
  storage_backends_online: number;
  roles: string[];
  runtime: NodeRuntimeStatus;
  /** The deadlines this node enforces on playback. Absent on a node that cannot say. */
  playback?: NodePlaybackBudgets;
  /**
   * This node's traffic to and from other nodes, by frame class (server
   * 0.73.0). Null when the node did not report it; absent before 0.73.0.
   * Operator diagnostics: core routes on none of it.
   */
  traffic?: NodeTrafficStatus | null;
  identity_association_reset: IdentityAssociationReset | null;
}

/** A node's frame classes, from server 0.73.0. The set may grow, so keep a code this does not name. */
export type NodeTrafficClass = 'control' | 'foreground' | 'read_ahead' | 'speculative' | 'loader' | (string & {});

export interface NodeTrafficClassStatus {
  class: NodeTrafficClass;
  /** Totals since the node started. */
  in_bytes: number;
  out_bytes: number;
  /** Over the last `window_ms`; null on the node's first sample after start. */
  in_bytes_per_s: number | null;
  out_bytes_per_s: number | null;
}

/**
 * Macha's own traffic between nodes: every sealed frame a node's channels
 * send and receive, overhead included. HTTP to clients is not in it. Summing
 * it across nodes counts each byte twice, as one node's out and another's in.
 */
export interface NodeTrafficStatus {
  as_of_unix_ms: number;
  /** The interval the rates cover; null on the node's first sample after start, while the totals are present. */
  window_ms: number | null;
  classes: NodeTrafficClassStatus[];
}

export interface ClusterSummaryStatus {
  health: ClusterHealth;
  conditions: string[];
  nodes_known: number;
  nodes_online: number;
  metadata_generation: number;
  metadata_voters: number;
  metadata_voters_online: number;
  metadata_quorum_required: number;
  metadata_availability: MetadataAvailability;
  metadata_read_available: boolean;
  metadata_quorum_available: boolean;
  metadata_write_available: boolean;
  metadata_quorum_validated: boolean;
  metadata_quorum_validated_at_unix_ms: number;
  storage_known: ByteUsage;
  storage_online: ByteUsage;
  cache_known: ByteUsage;
  cache_online: ByteUsage;
}

export interface ConnectivityEndpoint {
  host: string;
  port: number;
  source?: string;
}

export interface UpnpConnectivityStatus {
  enabled: boolean;
  support_built: boolean;
  gateway_found: boolean;
  mapping_active: boolean;
  mapping_created: boolean;
  mapping_owned: boolean;
  private_wan: boolean;
  lan_address: string | null;
  external_address: string | null;
  internal_port: number;
  external_port: number;
  lease_seconds: number;
  igd_status: number;
  error: string | null;
  /** Null when none. Absent before 0.56.0. */
  error_code?: UpnpErrorCode | (string & {}) | null;
}

/** Why UPnP port mapping is not working, from server 0.56.0. */
export type UpnpErrorCode =
  | 'igd_not_connected' | 'port_mapped_elsewhere' | 'mapping_verification_failed'
  | 'add_mapping_failed' | 'discovery_failed' | 'support_not_built';

export interface ExternalIpConnectivityStatus {
  enabled: boolean;
  attempted: boolean;
  address: string | null;
  error: string | null;
  /** `lookup_failed`, else null. Absent before 0.56.0. */
  error_code?: 'lookup_failed' | (string & {}) | null;
}

export interface PublicConnectivityCheckStatus {
  enabled: boolean;
  self_probe: string;
  error: string | null;
  checked_at_unix_ms: number;
  externally_verified: boolean;
}

export interface PublicConnectivityStatus {
  configured: ConnectivityEndpoint;
  advertised: ConnectivityEndpoint;
  upnp: UpnpConnectivityStatus;
  external_ip: ExternalIpConnectivityStatus;
  check: PublicConnectivityCheckStatus;
}

export interface ClusterStatusSnapshot {
  /**
   * Which node produced this response, matching an `id` in `nodes[]`.
   *
   * **The one thing a client cannot work out for itself.** Every node in
   * `nodes[]` states an `api_endpoint`, but that is the name a node advertises,
   * not necessarily the address the caller dialled. A client reaching a node
   * by a LAN address while the node advertises a DNS name had no way to learn
   * the two were one machine, so the registry held it as two nodes: counted
   * twice, offered twice in a selector, and a failover could "move" to the box
   * it had just left.
   *
   * Core never guesses this. Two addresses that share an authority are the
   * same door and are matched as such; two that do not may still be one node,
   * and merging them on a hunch merges two genuinely different ones, which is
   * worse than the miscount. So the node states it.
   */
  node_id: string;
  cluster: ClusterSummaryStatus;
  startup?: ClusterStartupStatus;
  nodes: ClusterNodeStatus[];
  connectivity?: PublicConnectivityStatus;
  /** One entry per server thread, from server 0.63.0. Operator diagnostics. */
  threads?: ServerThreadStatus[];
  /**
   * The answering node's own process diagnostics. Only `repair` is typed
   * here; the rest is operator counters core routes on none of.
   */
  diagnostics?: NodeDiagnostics;
  generated_at_unix_ms: number;
}

export interface NodeDiagnostics {
  repair?: NodeRepairDiagnostics;
}

/**
 * How this node's repair stood at its latest maintenance pass (server
 * 0.86.0). **The answering node's own**: each node answers for itself, so a
 * view of every node asks each one, with `ClusterStatusRouter.statusOf`.
 * Absent from an older server, and when the node could not read its repair
 * state.
 */
export interface NodeRepairDiagnostics {
  /**
   * `paced` while a higher class is active (`paced_by` is non-empty) and
   * repair takes turns on its share. Otherwise `running`; `settling`, the
   * quiet period after such activity; `awaiting_credit`, its transfer credit
   * not yet covering an extent; or `unknown` before the first pass.
   */
  pace?: RepairPace;
  /** The higher classes active at that pass. Empty when none. */
  paced_by?: RepairPacedBy[];
}

/** The set may grow, so keep a code this does not name. */
export type RepairPace = 'paced' | 'running' | 'settling' | 'awaiting_credit' | 'unknown' | (string & {});

/**
 * The work classes repair gives way to, from server 0.90.35: `viewer`
 * (playback and the mounted filesystem alike), `loader`, and `peer_viewer`,
 * a viewer on another node whose links repair shares. The set may grow, so
 * keep a code this does not name.
 */
export type RepairPacedBy = 'viewer' | 'loader' | 'peer_viewer' | (string & {});

/** A server thread's health, as `/api/v1/status` states it from 0.63.0. */
export interface ServerThreadStatus {
  name: string;
  running: number;
  restarting: number;
  faults: number;
  last_fault_code: 'exception' | 'unknown_exception' | (string & {}) | null;
  last_fault: string | null;
  last_fault_unix_ms: number | null;
}

export interface ConnectivityResult {
  node_id: string;
  reachable: boolean;
  error?: string;
  /** `rpc_failed` beside an error, from 0.56.0. */
  error_code?: 'rpc_failed' | (string & {});
}

export interface ConnectivityCheck {
  results: ConnectivityResult[];
  connectivity?: PublicConnectivityStatus;
  checked_at_unix_ms: number;
}

export interface ClusterStatusApi {
  status(): Promise<ClusterStatusSnapshot>;
  /**
   * The status as one node answers it, for what each node states only for
   * itself, such as `diagnostics.repair`. Rejects with a 404
   * `MachaClusterStatusApiError` when no known endpoint answers as that node.
   */
  statusOf?(nodeId: string): Promise<ClusterStatusSnapshot>;
  node(id: string): Promise<ClusterNodeStatus>;
  checkConnectivity(nodeId?: string): Promise<ConnectivityCheck>;
}

export class MachaClusterStatusApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    /** The server's own sentence, for a host that shows it. Never core's text; `message` is for a log. */
    public readonly detail?: string,
  ) {
    super(message);
    this.name = 'MachaClusterStatusApiError';
  }
}

export class MachaClusterStatusApi implements ClusterStatusApi {
  private readonly baseUrl: string;

  constructor(baseUrl: string, private readonly auth: AuthenticatedFetch = NO_AUTH) {
    this.baseUrl = normalizeBaseUrl(baseUrl);
  }

  private async request<T>(path: string, method: 'GET' | 'POST'): Promise<T> {
    const { response, body, wasJson } = await fetchWithTimeout(
      (url, init) => this.auth.fetch(url, init),
      `${this.baseUrl}${path}`,
      { method, headers: mergeRequestHeaders(undefined, { Accept: 'application/json' }) },
      DEFAULT_REQUEST_TIMEOUT_MS,
      withResponseBody,
    );
    // A success that is not JSON came from something in front of the node.
    if (isGatewayConnectionFailure(response, wasJson) || (response.ok && !wasJson)) throw serverUnreachable();
    if (!response.ok) {
      const record = body && typeof body === 'object' && !Array.isArray(body)
        ? body as Record<string, unknown>
        : undefined;
      const detail = typeof record?.message === 'string' && record.message.trim() ? record.message : undefined;
      throw new MachaClusterStatusApiError(`Macha status request failed: ${detail ?? `${response.status} ${response.statusText}`}`, response.status, detail);
    }
    return body as T;
  }

  status(): Promise<ClusterStatusSnapshot> {
    return this.request('/api/v1/status', 'GET');
  }

  node(id: string): Promise<ClusterNodeStatus> {
    return this.request(`/api/v1/status/nodes/${encodeURIComponent(id)}`, 'GET');
  }

  checkConnectivity(nodeId?: string): Promise<ConnectivityCheck> {
    const path = nodeId
      ? `/api/v1/status/nodes/${encodeURIComponent(nodeId)}/connectivity/check`
      : '/api/v1/status/connectivity/check';
    return this.request(path, 'POST');
  }
}
