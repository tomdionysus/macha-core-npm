import { MachaConnectionError, MachaRequestTimeoutError, requestNotSent } from '../api/serverConnection.js';

/**
 * `transport` means nothing answered. `refused` is a node that answered with a
 * status the other kinds do not name (400, 401, 403, 409, 422): never a
 * connection problem, whatever a host says about it.
 */
export type EndpointFailureKind = 'transport' | 'refused' | 'unavailable' | 'capacity' | 'session-missing';

export class MachaEndpointError extends Error {
  constructor(
    message: string,
    public readonly endpointId: string,
    public readonly baseUrl: string,
    public readonly kind: EndpointFailureKind,
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'MachaEndpointError';
  }
}

/**
 * The HTTP status for a failure, wherever it ended up in the chain.
 *
 * **The companion to `playbackFailureCode`, and it exists because leaving it
 * private cost a client a real bug.** `endpointFailure()` wraps the original
 * in a `MachaEndpointError` that carries **neither `status` nor `code` of its
 * own**, so a caller reading `error.status` off the object it caught finds
 * nothing and classifies every wrapped refusal as fatal. The phone client hit
 * exactly that on 2026-09-21, in a classifier it had written an hour earlier
 * to fix the neighbouring bug: it had corrected *"the error I catch is the
 * error I raise"* and immediately assumed *"the fields are on the error I
 * catch"*. Its degrade path had then been dead twice in one day.
 *
 * **Core walks this chain in three places; a client that has to re-walk it is
 * a mirror that only one side will update.** Exported for the same reason the
 * code accessor is, and stated as the rule rather than the exception: **what
 * survives a layer boundary is fields, never identity and never position**:
 * duck-type on `status` and `code`, and read them through these accessors.
 */
export function playbackFailureStatus(error: unknown): number | undefined {
  const seen = new Set<unknown>();
  let current = error;
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const status = (current as { status?: unknown }).status;
    if (typeof status === 'number' && Number.isFinite(status)) return status;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

function errorStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const status = (error as { status?: unknown }).status;
  return typeof status === 'number' ? status : undefined;
}

/**
 * Why the source failed, as the server states it.
 *
 * `source_unsupported` is a fact about the file: every node holds the same
 * bytes and every node will refuse it the same way, so walking the cluster
 * only spends the viewer's time before giving them the same answer.
 * `source_unreadable` and `source_read_timed_out` are facts about one node's
 * view of it (a bad extent, a storage mount gone slow), and the next node is
 * exactly the right thing to try.
 */
const TERMINAL_SOURCE_REASONS: ReadonlySet<string> = new Set(['source_unsupported']);
const NODE_LOCAL_SOURCE_REASONS: ReadonlySet<string> = new Set([
  'source_unreadable',
  'source_read_timed_out',
]);

function failureReason(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const reason = (error as { reason?: unknown }).reason;
  if (typeof reason === 'string') return reason;
  const cause = (error as { cause?: unknown }).cause;
  if (cause && typeof cause === 'object') {
    const nested = (cause as { reason?: unknown }).reason;
    if (typeof nested === 'string') return nested;
  }
  return undefined;
}

export function retryableEndpointFailure(error: unknown): boolean {
  // Before the status: a refused session carries the status of its mint, and a
  // 401 there would otherwise walk the cluster.
  if (requestNotSent(error)) return false;
  const reason = failureReason(error);
  // A stated reason outranks the status. A node reporting a 5xx for a file it
  // cannot decode is telling the truth about the file, and asking its
  // neighbours produces three identical refusals instead of one.
  if (reason !== undefined && TERMINAL_SOURCE_REASONS.has(reason)) return false;
  if (reason !== undefined && NODE_LOCAL_SOURCE_REASONS.has(reason)) return true;

  if (error instanceof MachaConnectionError || error instanceof MachaEndpointError) return true;
  // Browser Fetch reports connection refusal, DNS failure and CORS transport
  // failure as TypeError. API/schema errors use the typed HTTP errors below.
  if (error instanceof TypeError) return true;
  // Cancellation describes client intent, never endpoint health. Callers that
  // impose a genuine endpoint deadline must surface a typed timeout instead.
  if (error && typeof error === 'object' && (error as { name?: unknown }).name === 'AbortError') return false;
  if (error && typeof error === 'object' && (error as { code?: unknown }).code === 'profile_pending') return true;
  // An account-scoped refusal used to return `false` here, on the belief that
  // every node would repeat it. **It does not, and the belief was wrong at the
  // source.** See `ACCOUNT_SCOPED_FAILURE_CODES`: the cap is counted per node,
  // so a refusal from one node says nothing about the next. It walks like any
  // other `429`, and what it must not do (charge the node) is handled by
  // `failureBlamesEndpoint` rather than by refusing to walk.
  const status = errorStatus(error);
  // A 401 that reaches here is one node refusing a token the cluster still
  // accepts: `SessionManager.fetch` drops a token, re-mints and retries
  // itself when every node refuses it. A node learns a session only from a
  // one-off broadcast and a gossip window of about a minute, so one that
  // missed both refuses it for its whole lifetime, and the next node is the
  // right place to ask (Tizen, 2026-11-29: a failover ended fatal, and the
  // viewer signed out, on dunfaire's 401 alone).
  if (status === 401) return true;
  // A server-side failure can be node-local (for example this node cannot read
  // a media extent). Safe reads and idempotent playback admission must exhaust
  // the remaining cluster candidates rather than treating the first 500 as a
  // cluster-wide terminal result. Mutation routers still execute only once.
  return status === 429 || (status !== undefined && status >= 500 && status <= 599);
}


/**
 * Server error codes that describe one title's outcome on a node, not the
 * node's health.
 *
 * A transcode pipeline that fails to start, or a source stream that dies, is
 * a fact about that title on that node. Cooling the endpoint down for it
 * takes a healthy node out of rotation for every *other* title, and with a
 * small cluster and an escalating cooldown, a single unplayable file can
 * empty the candidate list. Trying the next node for the same title is still
 * right; recording the node as unhealthy is not.
 */
/** `429`: the account holds as many playback sessions as this node allows it (server 0.48.0). */
export const ACCOUNT_SESSION_LIMIT_CODE = 'account_session_limit';

/** `429`: the account holds as many transcodes as this node allows it. */
export const ACCOUNT_TRANSCODE_LIMIT_CODE = 'account_transcode_limit';

/**
 * Server error codes that describe the **account**, not the node and not the
 * title.
 *
 * A third scope, and core had only two. Server `0.48.0` adds a per-account
 * session cap, because once one bearer token can hold several playback
 * sessions nothing else bounds one account: the cap is the admission control
 * that replaces one-session-per-bearer. It answers `429 account_session_limit`
 * with the limit and the current count in the body.
 *
 * **The cap is counted per node, and core spent a release believing it was
 * counted per cluster.** `playback.cpp`'s `sessions_held_by_locked` iterates
 * that node's own in-process session map: there is no replication, no gossip
 * of account counts, and no cluster-wide total anywhere in the server. So
 * `account_session_limit` from one node means *that node* holds the account's
 * limit, and the next node counts from its own zero.
 *
 * **What this set is for, and what it is not for.** It is not a routing
 * decision. A refusal listed here is still worth trying elsewhere (the walk
 * is how a viewer gets served by a node that has room), and it is listed here
 * so that the walk happens *without charging anyone*: an account at its limit
 * on one node is not evidence that the node is unwell. Routing asks
 * `retryableEndpointFailure`; blame asks `failureBlamesEndpoint`; a host
 * asking what to tell a viewer asks `isAccountSessionLimit`. Three questions,
 * three answers, and conflating the first two is what produced the defect
 * above.
 *
 * **How the wrong premise got in, because it will try to come back.** The
 * server's own source said it: a comment beside the refusal reasoned that
 * "an account cap is identical on every node in the cluster", about a hundred
 * lines from the loop that disproves it. Core adopted the sentence rather than
 * the code, three clients adopted core, and the result was a viewer refused
 * outright on a cluster where two nodes had capacity. **Read the loop, not the
 * comment beside it.**
 *
 * `resource_limit` is deliberately *not* listed: it is shared by the
 * node-wide session limit and both transcode limits, where the node really is
 * full and the charge is earned.
 */
const ACCOUNT_SCOPED_FAILURE_CODES: ReadonlySet<string> = new Set([
  ACCOUNT_SESSION_LIMIT_CODE,
  // The per-account transcode cap, on create, PATCH and from server 0.97.0 a
  // reclaimed pipeline's restart. The same premise came back with it: the
  // server's comment beside the refusal says "Same on every node", and
  // `account_transcodes_locked` (playback.cpp:2000) counts that node's own
  // session map and its own reservations, nothing replicated. Another node
  // counts from its own zero, so it walks uncharged like the session cap.
  ACCOUNT_TRANSCODE_LIMIT_CODE,
]);

/**
 * **Core holds the refusal, never the limit. Do not add a number here.**
 *
 * What is above is a *code the server owns and stated*. The cap's value is a
 * node's configuration, it is the operator's to set, and core has no standing
 * to hold a copy of it: not as a constant, not as a default, not as a
 * fallback for a node that has not said. Core attempts, and handles the
 * refusal it gets.
 *
 * **This is the fault class this repository keeps re-recording, and it has a
 * measured cost each time.** A client sized itself against `look_ahead_ms`'s
 * default of 8 segments when the node was configured for 4, believed it had
 * 32 s of authorised production against a real 16, and sat refused at the
 * frontier for the difference: a 12.7 s viewer freeze on 2026-09-17. Two
 * standby windows in `PlaybackCoordinator` are still literals sized against a
 * configurable `pipeline_idle_ms`, and they are open items for the same
 * reason. **A default is not a contract**, and the whole of `0.14.0` was spent
 * deleting core's private copies of server numbers.
 *
 * The server has agreed to publish the limit and the current count somewhere
 * core can read *before* it plans, rather than only on the refusal, so core
 * can decline to prepare a standby it knows will be refused instead of
 * discovering the cap at the moment failover needs it. **When that lands, read
 * it per response and treat absence as "the node cannot say"**, the same
 * convention `lookAheadMs` and `PlaybackSource.budgets` already use. Until
 * then core plans as though there were no cap, which is correct: an attempt
 * that is refused costs one round trip, and a guessed limit costs a standby
 * that was never built.
 */

/**
 * Refusals that say one API family failed on a node that is otherwise
 * serving, and do not say for whom.
 *
 * `catalogue_unavailable` is the server's answer to any exception inside the
 * catalogue, with no scope: some causes are this node's ("shard unavailable
 * locally") and some are not. So the walk goes on, since another node may
 * have its catalogue, but the node is not charged. A charge cools it down for
 * every family, and on 2026-09-24 the Android TV client's Home reported every
 * endpoint failed while only the catalogue was down and playback answered.
 *
 * `metadata_unavailable` was the opposite until server 0.88.0: every node's
 * metadata unwritable, so not walked at all. From 0.88.0 it means only a node
 * with no namespace yet, still joining, while its neighbours may have one. So
 * it is walked like `catalogue_unavailable` and charged to no one. Against an
 * older node, which still means the cluster by it, the walk costs one
 * identical refusal per node. A mutation is not walked either way.
 *
 * `provider_unavailable` is a metadata provider refusing or rate-limiting
 * the node (MusicBrainz, TMDB), not the node failing. Each node has its own
 * gate, so another may answer and the walk goes on, but a charge would cool
 * a healthy node down for all traffic over a provider's limit.
 */
const FAMILY_SCOPED_FAILURE_CODES: ReadonlySet<string> = new Set(['catalogue_unavailable', 'metadata_unavailable', 'provider_unavailable']);

/**
 * Refusals that state what a node is built or configured to do, not how it is.
 *
 * `media_engine_unavailable` (server 0.87.x, the media profile route): a node
 * with streaming disabled holds the file but no stored profile and has no
 * engine to make one. Another node may have it, so the walk goes on, but the
 * node is as healthy as it was, and a charge would cool it down for all
 * traffic each time a detail page asked for a profile.
 */
const CAPABILITY_FAILURE_CODES: ReadonlySet<string> = new Set(['media_engine_unavailable']);

/**
 * Refusals a node relays about another node: it answered, and the node the
 * request was for did not.
 *
 * `node_unreachable` (503): an ingest submitted for another node that could
 * not be asked (server 0.91.1), or an action on a job whose owner could not be
 * reached. The node that answered is the one that worked; a charge would cool
 * it down for every family over a peer it does not control.
 */
const RELAYED_FAILURE_CODES: ReadonlySet<string> = new Set(['node_unreachable']);

function isAccountScopedFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && ACCOUNT_SCOPED_FAILURE_CODES.has(code);
}

const PER_TITLE_FAILURE_CODES: ReadonlySet<string> = new Set([
  'playback_pipeline_start_failed',
  'stream_failed',
]);

/**
 * Does this failure say anything about the endpoint's health?
 *
 * **The charge gate, and the only one.** Every site that records a failure
 * against the registry asks this, and a site that cannot walk says so with
 * `pinned`. The reasons not to charge are siblings and were previously spelled
 * differently, or not at all: a per-title failure is
 * about the file, an account-scoped one is about the account, and neither is
 * about the node. `isPerTitleFailure` alone was the gate, which left the
 * account case relying on `retryableEndpointFailure` returning `false`, so
 * the moment the walk was corrected, the charge would have followed it onto
 * every healthy node in the cluster. Naming the question separately is what
 * keeps routing and blame from being one decision again.
 */
export function failureBlamesEndpoint(
  error: unknown,
  options?: { readonly pinned?: boolean },
): boolean {
  if (isPerTitleFailure(error)) return false;
  if (isAccountScopedFailure(error)) return false;
  if (FAMILY_SCOPED_FAILURE_CODES.has(playbackFailureCode(error) ?? '')) return false;
  if (CAPABILITY_FAILURE_CODES.has(playbackFailureCode(error) ?? '')) return false;
  if (RELAYED_FAILURE_CODES.has(playbackFailureCode(error) ?? '')) return false;
  // The file's keyframe index, not the node: it says itself the node is healthy.
  if (isRemuxUnavailable(error)) return false;
  // A node that does not know a session answered, and is otherwise fine: its
  // health has nothing to do with which sessions reached it.
  if (playbackFailureStatus(error) === 401) return false;
  // A capacity refusal on a pinned path. The node is **full, not unwell**, and
  // the caller cannot act on the charge: `update` and `stop` are pinned to the
  // node that holds the generation, so there is no walk for the charge to
  // inform. All it does is apply an escalating cooldown to a node that is
  // working perfectly and will have room again shortly.
  //
  // On a walking path the same refusal is charged, and that is not an
  // inconsistency: there the charge biases the *next* attempt away from a node
  // that just said it was full, which saves a round trip. The difference is
  // whether anything can use the answer.
  //
  // The server states this distinction directly from 0.48.0's successor:
  // `resource_limit` on create carries scope=node with
  // alternative_may_succeed, while on update it carries scope=request:
  // the session lives here and is still serving, so the remedy is a different
  // instruction against this node, a remux instead of a transcode or a lower
  // height, not a different node. Core keys on the status rather than those
  // axes for now, deliberately: they are committed on the server but not
  // pushed and not deployed, and every node in the field today sends
  // `resource_limit` with no axes at all.
  if (options?.pinned === true && errorStatus(error) === 429) return false;
  return true;
}

export function isPerTitleFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const reason = failureReason(error);
  // A source this node could not read, or could not read in time, says
  // nothing about its ability to serve anything else.
  if (reason !== undefined
    && (NODE_LOCAL_SOURCE_REASONS.has(reason) || TERMINAL_SOURCE_REASONS.has(reason))) return true;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && PER_TITLE_FAILURE_CODES.has(code);
}

/**
 * The server's machine code for a failure, wherever it ended up in the chain.
 *
 * **A host should never parse a message and should never walk `cause` itself,
 * and until this existed it had no third option.** By the time a create
 * failure reaches `PlaybackCoordinatorSnapshot.fatalError` it is a bare
 * `Error` whose code sits two or three links down: `MachaPlaybackError`
 * wrapped by `endpointFailure`, then chained by `terminalRecoveryError`. The
 * Android TV client asked what it could render for a per-account cap refusal
 * and the honest answer was "the message, or a chain walk you write yourself".
 * Neither is acceptable for the most actionable failure in the system: a
 * viewer on a television told *"Playback failed: account_session_limit"* has
 * no address bar to go and close the other session in, and a host that
 * string-matches is one server rewording away from silence.
 *
 * Cycle-safe by the same rule as `terminalRecoveryError`: a viewer waiting on
 * a hung failure report is strictly worse than one told slightly less.
 *
 * Returns the **first** code found, outermost first, because the outermost
 * layer is the one that classified the failure. `undefined` means no layer
 * stated one, which is not the same as the failure having no cause.
 *
 * **The name is narrower than the behaviour, deliberately.** This walks any
 * error chain and is correct for auth, catalogue and transfer failures too --
 * every family in this package wraps the same way. Use it there rather than
 * writing a second walk: the web client found a `signInComplaint` reading
 * `.status` one level off `cause`, which degrades to a generic message the
 * moment anything wraps a `401` in something carrying no status of its own.
 * **A hand-rolled walk is the mirror these accessors exist to retire**, and a
 * domain-flavoured name should not be what talks somebody into writing one.
 */
export function playbackFailureCode(error: unknown): string | undefined {
  const seen = new Set<unknown>();
  let current = error;
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && code.length > 0) return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

/**
 * How long until asking again may succeed, wherever it sits in the chain:
 * a provider's rate limit the node is waiting out (server 0.90.19,
 * `provider_unavailable`). For a client to say "try again in N s". Walked
 * like `playbackFailureCode`, so a host never walks `cause` itself.
 */
export function failureRetryAfterMs(error: unknown): number | undefined {
  const seen = new Set<unknown>();
  let current = error;
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const value = (current as { retryAfterMs?: unknown }).retryAfterMs;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

/**
 * Whether a write may have been done although it failed here: the request ran
 * out of time before the node answered, so the node may have finished it.
 *
 * **Not a failure, and a host must not report one.** On 2026-10-05 every one
 * of 13 unmatched deletes succeeded on the node while 11 were reported as not
 * deleted, because they answered after the client stopped waiting. Reload
 * what the write changes and judge from that. Core does not charge the node
 * for it either: it was working.
 */
export function mutationOutcomeUnknown(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current = error;
  while (current && typeof current === 'object' && !seen.has(current)) {
    if (current instanceof MachaRequestTimeoutError) return true;
    seen.add(current);
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * Is this the account's own session cap refusing, rather than anything about
 * the node or the title?
 *
 * Named because it is the one failure a host can tell a viewer something
 * genuinely useful about, in its own words, and because the alternative is
 * four clients each matching on a code string that is core's to track, not
 * theirs.
 */
/**
 * The server's own sentence about this failure, wherever it ended up in the
 * chain. Only ever the server's: core writes no viewer text (Tom,
 * 2026-09-24), so a host words every failure from `playbackFailureCode` and
 * `playbackFailureStatus`, and may show this where the server said something.
 *
 * **The third accessor, and it exists for the same reason as the other two.**
 * `playbackFailureCode` and `playbackFailureStatus` were added because hosts
 * were parsing messages and walking `cause` themselves. This is the rest of
 * that job: what a host actually renders. Without it a host shows `.message`,
 * which by the time a playback failure has crossed `endpointFailure` reads
 * *"Macha endpoint http://10.35.1.50:7438 failed: Macha playback request
 * failed: timed out waiting for first fragmented-MP4 segment"*: two of core's
 * own envelopes and a node address, in front of a viewer. Three clients
 * displayed exactly that today and one had written a loop to strip prefixes
 * until none remained.
 *
 * **Carried rather than reconstructed.** Stripping core's prefixes means a
 * client matching on core's wording, which goes silent the first time one is
 * reworded: the same fault `playbackFailureCode` retired for codes. The
 * server's sentence is kept on the error at the moment it is parsed.
 *
 * Returns the **innermost** stated detail, which is the opposite of
 * `playbackFailureCode`: the outermost layer is the one that classified the
 * failure, but the innermost is the one that knows what happened. `undefined`
 * means the server said nothing, and a host should then say something of its
 * own rather than fall back to `.message`, which is log text.
 *
 * Cycle-safe by the same rule as its neighbours.
 */
export function playbackFailureDetail(error: unknown): string | undefined {
  const seen = new Set<unknown>();
  let current = error;
  let innermost: string | undefined;
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const detail = (current as { detail?: unknown }).detail;
    if (typeof detail === 'string' && detail.length > 0) innermost = detail;
    current = (current as { cause?: unknown }).cause;
  }
  return innermost;
}

export function isAccountSessionLimit(error: unknown): boolean {
  return playbackFailureCode(error) === ACCOUNT_SESSION_LIMIT_CODE;
}

/**
 * The account holds as many transcodes as one node allows it
 * (`429 account_transcode_limit`). Remux or Direct Play needs no transcode
 * and may succeed on the same node; another node may also have room, since
 * the count is that node's own.
 */
export function isAccountTranscodeLimit(error: unknown): boolean {
  return playbackFailureCode(error) === ACCOUNT_TRANSCODE_LIMIT_CODE;
}

/**
 * `422`: the node cannot copy this file's video, because its keyframe index is
 * unusable (reason `unusable_keyframe_index`, scope `request`, the node
 * healthy, `alternative_may_succeed`). Server 0.98.0, on create, PATCH and the
 * cached-plan path alike; before it the node transcoded to H.264 silently.
 */
export const REMUX_UNAVAILABLE_CODE = 'remux_unavailable';

/**
 * The node will not copy this file's video, and a transcode may play it. A
 * fact about the file and the request, not the node: it is not charged, and
 * asking another node would meet the same index.
 */
export function isRemuxUnavailable(error: unknown): boolean {
  return playbackFailureCode(error) === REMUX_UNAVAILABLE_CODE;
}

/**
 * A routed call's walk ended with no endpoint serving it. `unreachable` says
 * whether every endpoint failed to answer at all. Lives here, beside the
 * predicates that classify it, so the two modules do not import each other.
 */
export class MachaClusterRouteError extends Error {
  constructor(
    public readonly endpointIds: readonly string[],
    public readonly unreachable: boolean,
    public readonly cause?: unknown,
    /**
     * The walk stopped because a node in good standing ran out of time on a
     * read that makes it do real work: the server is slow, not gone, and
     * asking the next node would repeat the same work. `unreachable` is then
     * false. Only a read routed with `holdOnTimeout` ends this way.
     */
    public readonly slow = false,
  ) {
    super(slow
      ? 'A Macha API endpoint did not finish in time.'
      : unreachable ? 'No configured Macha API endpoint could be reached.' : 'All configured Macha API endpoints failed.');
    this.name = 'MachaClusterRouteError';
  }
}

export function unreachableEndpointFailure(error: unknown): boolean {
  if (error instanceof MachaConnectionError) return true;
  // An exhausted walk throws this, not a connection error, and says in its
  // own field whether every node was unreachable. A host asking this of a
  // routed call's failure was always told no. Found by the phone client
  // 2026-09-24: both its offline fallbacks were dead in the app while unit
  // tests passed on bare classes.
  if (error instanceof MachaClusterRouteError) return error.unreachable;
  if (error instanceof MachaEndpointError) return error.kind === 'transport';
  return error instanceof TypeError;
}

export function endpointFailure(
  endpointId: string,
  baseUrl: string,
  error: unknown,
): MachaEndpointError {
  const status = errorStatus(error);
  const kind: EndpointFailureKind = status === 429
    ? 'capacity'
    : status === 404
      ? 'session-missing'
      : status !== undefined && status >= 500 && status <= 599
        ? 'unavailable'
        : status !== undefined
          ? 'refused'
          : 'transport';
  const detail = error instanceof Error ? error.message : String(error);
  return new MachaEndpointError(`Macha endpoint ${endpointId} failed: ${detail}`, endpointId, baseUrl, kind, error);
}

/**
 * Every endpoint is one this host cannot reach at all, so nothing was sent:
 * a secure page and only plain-`http` nodes (`MachaHost.secureContext`).
 * `code` is for the client to word; `blocked` lists the endpoint ids.
 */
export class MachaNoReachableEndpointError extends Error {
  readonly code = 'insecure_from_secure_page';

  constructor(public readonly blocked: readonly string[]) {
    super(`Every Macha endpoint is plain http, which this secure page cannot reach: ${blocked.join(', ')}.`);
    this.name = 'MachaNoReachableEndpointError';
  }
}

/** The error for an empty candidate list: blocked by the host, or nothing configured. */
export function noEndpointError(registry: { snapshot(): readonly { endpoint: { id: string }; blockedByHost?: string }[] }): Error {
  const blocked = registry.snapshot().filter((candidate) => candidate.blockedByHost).map((candidate) => candidate.endpoint.id);
  return blocked.length > 0 ? new MachaNoReachableEndpointError(blocked) : new Error('No Macha API endpoint is configured.');
}
