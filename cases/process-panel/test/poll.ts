export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface PollTimeoutContext<T> {
  lastValue: T | undefined;
  lastError: unknown;
}

export interface PollOptions<T> {
  timeoutMs?: number;
  intervalMs?: number;
  timeoutMessage: (context: PollTimeoutContext<T>) => string;
}

export async function poll<T>(
  attempt: () => T | undefined | Promise<T | undefined>,
  options: PollOptions<T>,
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 2000;
  const intervalMs = options.intervalMs ?? 20;
  const started = Date.now();
  let lastValue: T | undefined;
  let lastError: unknown;

  for (;;) {
    try {
      lastValue = await attempt();
      lastError = undefined;
      if (lastValue !== undefined) return lastValue;
    } catch (error) {
      lastError = error;
    }

    if (Date.now() - started > timeoutMs) {
      throw new Error(options.timeoutMessage({ lastValue, lastError }));
    }
    await sleep(intervalMs);
  }
}
