/** How long one of zeteo's own Redis commands on a request's path may take. */
export const REDIS_COMMAND_TIMEOUT_MS = 1000;

export class RedisTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Redis did not answer within ${timeoutMs} ms`);
    this.name = "RedisTimeoutError";
  }
}

/**
 * `command`, or a `RedisTimeoutError` once it has taken `timeoutMs`. The
 * client fails every command after `REDIS_COMMAND_TIMEOUT_MS`, which is
 * longer than a request should wait; a request's path bounds its own commands
 * to this shorter time. A command that times out here stays queued and may
 * still run once Redis is back.
 */
export const withinRedisTimeout = <T>(
  command: Promise<T>,
  timeoutMs = REDIS_COMMAND_TIMEOUT_MS
): Promise<T> => {
  // Settling after the timeout, it must not be an unhandled rejection.
  command.catch(() => undefined);
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new RedisTimeoutError(timeoutMs)),
      timeoutMs
    );
  });
  return Promise.race([command, timedOut]).finally(() => clearTimeout(timer));
};
