export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export const DEFAULT_TIMEOUT_MS = 2000;

export interface PollTimeoutContext {
  lastError: unknown;
}

export interface PollOptions<T> {
  timeoutMs?: number;
  intervalMs?: number;
  timeoutMessage: (context: PollTimeoutContext) => string;
}

export async function poll<T>(
  attempt: () => T | undefined | Promise<T | undefined>,
  options: PollOptions<T>,
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const intervalMs = options.intervalMs ?? 20;
  const started = Date.now();
  let lastError: unknown;

  for (;;) {
    try {
      const value = await attempt();
      lastError = undefined;
      if (value !== undefined) return value;
    } catch (error) {
      lastError = error;
    }

    if (Date.now() - started > timeoutMs) {
      throw new Error(options.timeoutMessage({ lastError }));
    }
    await sleep(intervalMs);
  }
}
