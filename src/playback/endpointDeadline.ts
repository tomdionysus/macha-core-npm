/**
 * Bounds the wait on one generation attempt, and hands back anything that
 * arrives after the deadline so the caller can dispose of it.
 *
 * The deadline abandons only the local wait: the HTTP operation is left
 * running and observed rather than cancelled, because a client-cancelled POST
 * tells the node nothing about whether it should keep the work. That is why
 * `onAbandoned` has to exist: a request left running is a request that can
 * still succeed, and a success nobody is waiting for is a session nobody will
 * ever close.
 */
export function awaitWithEndpointDeadline<T>(
  request: Promise<T>,
  timeoutMs: number,
  onAbandoned: (value: T) => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      callback();
    };
    const timeout = setTimeout(() => finish(() => reject(Object.assign(
      new Error(`Playback generation attempt exceeded ${timeoutMs} ms.`),
      { status: 504, code: 'client_endpoint_deadline' },
    ))), timeoutMs);
    request.then(
      (value) => {
        if (settled) {
          onAbandoned(value);
          return;
        }
        finish(() => resolve(value));
      },
      (error) => finish(() => reject(error)),
    );
  });
}
