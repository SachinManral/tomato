export class TimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TimeoutError';
  }
}

export type TimeoutOutcome<T> =
  { status: 'completed'; value: T } | { status: 'timed_out'; error: TimeoutError };

export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string,
  onLateError?: (err: unknown) => void,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  let settled = false;

  // Prevent unhandled rejections if the underlying operation rejects after timeout wins.
  const guardedPromise = promise.then(
    (value) => {
      settled = true;
      return value;
    },
    (err: unknown) => {
      if (settled) {
        onLateError?.(err);
        return undefined as never;
      }
      settled = true;
      throw err;
    },
  );

  try {
    return await Promise.race([
      guardedPromise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          settled = true;
          reject(new TimeoutError(timeoutMessage));
        }, timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export async function runWithBoundedTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string,
  onLateError?: (err: unknown) => void,
): Promise<TimeoutOutcome<T>> {
  try {
    const value = await withTimeout(promise, timeoutMs, timeoutMessage, onLateError);
    return { status: 'completed', value };
  } catch (err) {
    if (err instanceof TimeoutError) {
      return { status: 'timed_out', error: err };
    }
    throw err;
  }
}
