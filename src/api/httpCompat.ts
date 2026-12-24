import { abortError } from '../errors.js';
import { MachaRequestTimeoutError, requestNotSent, serverUnreachable } from './serverConnection.js';
import { currentTransferRecorder } from './transferRecorder.js';

export type HeaderValues = Record<string, string | undefined>;

/**
 * Applies to every request in the cluster status/catalogue/routing layer, and
 * to session minting and validation, which are not part of that layer, but
 * are the one path the whole application waits on, so an unbounded one there
 * stalls every request behind it. A playback create or change is bounded by the
 * node's own startup budget instead, and media transfers by the player.
 */
export const DEFAULT_REQUEST_TIMEOUT_MS = 8_000;

/**
 * How long the body of an answer that may hold a list has, from its headers.
 * A guess with this behind it: a page of 1000 titles, the most a node sends,
 * is taken as about 1 MB of JSON, so a node that does not compress needs
 * 270 kbit/s to send it in this time, and one that does far less. Nothing here
 * can see a body's progress, so a slower link ends as a stalled one does.
 */
export const LIST_BODY_TIMEOUT_MS = 30_000;

function isAbortError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { name?: unknown }).name === 'AbortError');
}

/**
 * Makes a request and reads its answer with `read`, bounded, composed with whatever cancellation the
 * caller already threads through `init.signal`, without `AbortSignal.any`,
 * which is absent on browsers old enough to have a real `AbortController` but
 * predate that static (this is a TV app; see `AbortControllerPolyfill.ts`).
 *
 * A genuine caller cancellation still surfaces as a plain AbortError, so
 * `retryableEndpointFailure` keeps treating it as client intent rather than
 * endpoint health. Only a timeout is reported as `MachaConnectionError`: from
 * here, a request that never answers looks exactly like an endpoint that
 * never answers, and must retry/fail over the same way one already does.
 *
 * `read` runs in here because a response is headers only: its body can stop
 * arriving, or the caller leave, long after `fetch` has resolved. `timeoutMs`
 * covers both unless `bodyTimeoutMs` gives the body its own time from the
 * headers; `null` gives a file of any size no limit, so only the caller ends
 * it, while a refusal in its place still has `DEFAULT_REQUEST_TIMEOUT_MS`. An
 * error `read` throws is the caller's own and passes as it is.
 */
export function fetchWithTimeout<T>(
  fetcher: (url: string, init?: RequestInit) => Promise<Response>,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  read: (response: Response) => T | Promise<T>,
  bodyTimeoutMs?: number | null,
): Promise<T> {
  const answer = async (target: string, bounded?: RequestInit) => {
    try {
      return await fetcher(target, bounded);
    } catch (error) {
      if (isAbortError(error) || requestNotSent(error)) throw error;
      throw serverUnreachable(error);
    }
  };
  return boundedFetch(answer, url, init, timeoutMs, read, bodyTimeoutMs);
}

/**
 * The limits of `fetchWithTimeout` alone: what `fetcher` throws passes as it
 * is, and says nothing about the cluster. Both ends are kept here, not left to
 * `fetcher` or `read`, since not every platform ends them when the signal says
 * so.
 */
export async function boundedFetch<T>(
  fetcher: (url: string, init?: RequestInit) => Promise<Response>,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  read: (response: Response) => T | Promise<T>,
  bodyTimeoutMs?: number | null,
): Promise<T> {
  const controller = new AbortController();
  const consumerSignal = init.signal ?? undefined;
  let end!: (reason: unknown) => void;
  const ended = new Promise<never>((_resolve, reject) => { end = reject; });
  // Raced below, but not if the fetcher throws before it returns a promise.
  ended.catch(() => undefined);
  const onConsumerAbort = () => {
    end(consumerSignal?.reason ?? abortError());
    controller.abort(consumerSignal?.reason);
  };
  consumerSignal?.addEventListener('abort', onConsumerAbort, { once: true });
  if (consumerSignal?.aborted) onConsumerAbort();
  const endAfter = (ms: number, what: string) => setTimeout(() => {
    end(new MachaRequestTimeoutError(`${what} ${url} exceeded ${ms} ms.`, ms));
    controller.abort();
  }, ms);
  let timer: ReturnType<typeof setTimeout> | undefined = endAfter(timeoutMs, 'Request to');
  try {
    const response = await Promise.race([ended, fetcher(url, { ...init, signal: controller.signal })]);
    if (bodyTimeoutMs !== undefined) {
      clearTimeout(timer);
      // A refusal's body is a message, never the file.
      const bodyMs = bodyTimeoutMs ?? (response.ok ? undefined : DEFAULT_REQUEST_TIMEOUT_MS);
      timer = bodyMs === undefined ? undefined : endAfter(bodyMs, 'The body from');
    }
    return await Promise.race([ended, read(response)]);
  } finally {
    clearTimeout(timer);
    consumerSignal?.removeEventListener('abort', onConsumerAbort);
  }
}

export interface ParsedResponseBody {
  body: unknown;
  wasJson: boolean;
}

/**
 * Build a plain header object without relying on the Headers(init) constructor.
 * Older Tizen Chromium implements Fetch but only exposes the earliest Headers
 * constructor shape.
 */
export function mergeRequestHeaders(initial: HeadersInit | undefined, values: HeaderValues): Record<string, string> {
  const result: Record<string, string> = {};

  if (initial) {
    if (Array.isArray(initial)) {
      for (const pair of initial) result[pair[0]] = pair[1];
    } else {
      const iterable = initial as Headers;
      if (typeof iterable.forEach === 'function') {
        iterable.forEach((value, key) => { result[key] = value; });
      } else {
        const object = initial as Record<string, string>;
        for (const key of Object.keys(object)) result[key] = object[key];
      }
    }
  }

  for (const key of Object.keys(values)) {
    const value = values[key];
    if (value !== undefined) result[key] = value;
  }

  return result;
}

export function queryString(entries: ReadonlyArray<readonly [string, string | undefined]>): string {
  const parts: string[] = [];
  for (const [key, value] of entries) {
    if (value === undefined) continue;
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
  }
  return parts.join('&');
}

export function normalizeBaseUrl(value: string): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed === '/') return '';
  return trimmed.replace(/\/+$/, '');
}

export async function readResponseBody(response: Response): Promise<ParsedResponseBody> {
  try {
    return { body: await readJsonBody<unknown>(response), wasJson: true };
  } catch {
    return { body: undefined, wasJson: false };
  }
}

/** The answer with its body read, for `fetchWithTimeout`. */
export async function withResponseBody(response: Response): Promise<ParsedResponseBody & { response: Response }> {
  return { response, ...await readResponseBody(response) };
}

/**
 * The array a collection envelope is supposed to carry.
 *
 * A success body was taken for the envelope everywhere: `response.items.map`
 * on a 200 that has no `items` throws `TypeError` at the call site, and
 * `retryableEndpointFailure` reads a bare `TypeError` as a *transport*
 * failure, so a schema mismatch cooled the node down as if it had been
 * unreachable, and the message a caller saw was about `.map` rather than
 * about the server. Checked here so every family says the same thing.
 *
 * The typed failure carries `502`, which stays retryable on purpose: in a
 * mixed-version endpoint set the next node may well answer a shape this build
 * can read, and that is the situation being generous about envelopes exists
 * for. `invalid_media_profile` has taken the same position since it was
 * written.
 */
export function envelopeArray<T>(
  body: unknown,
  key: string,
  fail: (message: string) => Error,
): T[] {
  if (body && typeof body === 'object') {
    const value = (body as Record<string, unknown>)[key];
    if (Array.isArray(value)) return value as T[];
  }
  throw fail(`Macha returned a success body with no \`${key}\` array in it.`);
}

/**
 * Parse a JSON response body, timing the read.
 *
 * The single place every API family reads a success body, so that throughput
 * evidence comes from traffic the client was making anyway rather than from
 * synthetic probes. Timing starts here, not at the `fetch()` call: a resolved
 * fetch has received response *headers* and not one byte of the payload, so
 * measuring around it yields round-trip time wearing a throughput costume.
 */
export async function readJsonBody<T>(response: Response): Promise<T> {
  const transferRecorder = currentTransferRecorder();
  if (!transferRecorder) return await response.json() as T;
  const startedAt = Date.now();
  const body = await response.json() as T;
  // Content-Length is the only byte count available without re-reading the
  // stream; a chunked response simply contributes no sample.
  const declared = Number(response.headers?.get?.('content-length') ?? Number.NaN);
  if (Number.isFinite(declared) && declared > 0) {
    transferRecorder(response.url, declared, Date.now() - startedAt);
  }
  return body;
}
