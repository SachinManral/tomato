import { describe, expect, it, vi } from 'vitest';
import { createShutdownHandler } from '../../src/common/utils/lifecycle.js';
import { TimeoutError, withTimeout } from '../../src/common/utils/timeout.js';
import { checkPostgresReadiness } from '../../src/plugins/postgres.js';
import { checkRedisReadiness, closeRedisClient } from '../../src/plugins/redis.js';
import { startServer } from '../../src/server.js';
import { createTestEnv } from '../helpers/test-env.js';

describe('withTimeout safety', () => {
  it('observes late rejections after timeout without causing unhandled rejections', async () => {
    const onLateError = vi.fn();
    let rejectLate!: (err: Error) => void;
    const slowPromise = new Promise<string>((_resolve, reject) => {
      rejectLate = reject;
    });

    await expect(withTimeout(slowPromise, 20, 'Timed out', onLateError)).rejects.toBeInstanceOf(
      TimeoutError,
    );

    rejectLate(new Error('Late rejection'));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(onLateError).toHaveBeenCalledTimes(1);
  });
});

describe('dependency readiness probes', () => {
  it('checks PostgreSQL readiness with bounded timeout', async () => {
    const okPool = { query: vi.fn().mockResolvedValue({ rows: [{ '?column?': 1 }] }) };
    await expect(checkPostgresReadiness(okPool, 500)).resolves.toEqual({ ok: true });

    const failPool = {
      query: vi.fn().mockRejectedValue(new Error('postgres://user:pass@host/db')),
    };
    await expect(checkPostgresReadiness(failPool, 500)).resolves.toEqual({
      ok: false,
      error: 'PostgreSQL unavailable',
    });

    const slowPool = {
      query: vi.fn(() => new Promise<never>(() => {})),
    };
    await expect(checkPostgresReadiness(slowPool, 50)).resolves.toEqual({
      ok: false,
      error: 'PostgreSQL unavailable',
    });
  });

  it('checks Redis readiness and handles quit/disconnect cleanly', async () => {
    const okRedis = {
      status: 'wait' as const,
      connect: vi.fn().mockResolvedValue(undefined),
      ping: vi.fn().mockResolvedValue('PONG'),
      quit: vi.fn().mockResolvedValue('OK'),
      disconnect: vi.fn(),
    };

    await expect(checkRedisReadiness(okRedis, 500)).resolves.toEqual({ ok: true });
    expect(okRedis.connect).toHaveBeenCalledTimes(1);

    await closeRedisClient(okRedis);
    expect(okRedis.quit).toHaveBeenCalledTimes(1);
    expect(okRedis.disconnect).not.toHaveBeenCalled();

    const failRedis = {
      status: 'ready' as const,
      connect: vi.fn(),
      ping: vi.fn().mockRejectedValue(new Error('ECONNREFUSED')),
      quit: vi.fn().mockRejectedValue(new Error('already closed')),
      disconnect: vi.fn(),
    };
    await expect(checkRedisReadiness(failRedis, 500)).resolves.toEqual({
      ok: false,
      error: 'Redis unavailable',
    });

    await closeRedisClient(failRedis);
    expect(failRedis.disconnect).toHaveBeenCalledTimes(1);
  });
});

describe('server startup and graceful shutdown lifecycle', () => {
  it('starts cleanly and executes shutdown only once on repeated signals', async () => {
    const poolEnd = vi.fn().mockResolvedValue(undefined);
    const redisQuit = vi.fn().mockResolvedValue('OK');
    const onExit = vi.fn();

    const { app, shutdown } = await startServer({
      env: createTestEnv(),
      createPool: () => ({
        query: vi.fn().mockResolvedValue({ rows: [] }),
        end: poolEnd,
      }),
      createRedis: () => ({
        status: 'ready',
        connect: vi.fn().mockResolvedValue(undefined),
        ping: vi.fn().mockResolvedValue('PONG'),
        quit: redisQuit,
        disconnect: vi.fn(),
      }),
      listen: vi.fn().mockResolvedValue(undefined),
    });

    const closeSpy = vi.spyOn(app, 'close');
    const handler = createShutdownHandler({
      app,
      postgresPool: { end: poolEnd },
      redisClient: { status: 'ready', quit: redisQuit, disconnect: vi.fn() },
      shutdownTimeoutMs: 2000,
      onExit,
    });

    await Promise.all([handler('SIGINT'), handler('SIGTERM')]);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(poolEnd).toHaveBeenCalledTimes(1);
    expect(redisQuit).toHaveBeenCalledTimes(1);
    expect(onExit).toHaveBeenCalledWith(0);
    expect(typeof shutdown).toBe('function');
  });

  it('closes dependencies independently even if Fastify close or another dependency fails or hangs', async () => {
    const poolEnd = vi.fn().mockRejectedValue(new Error('PG close failed'));
    const redisQuit = vi.fn().mockResolvedValue('OK');
    const onExit = vi.fn();
    const fakeApp = {
      close: vi.fn().mockRejectedValue(new Error('Fastify close failed')),
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    };

    const handler = createShutdownHandler({
      app: fakeApp as never,
      postgresPool: { end: poolEnd },
      redisClient: { status: 'ready', quit: redisQuit, disconnect: vi.fn() },
      shutdownTimeoutMs: 1000,
      onExit,
    });

    await handler('SIGTERM');
    expect(fakeApp.close).toHaveBeenCalledTimes(1);
    expect(poolEnd).toHaveBeenCalledTimes(1);
    expect(redisQuit).toHaveBeenCalledTimes(1);
    expect(onExit).toHaveBeenCalledWith(1);

    const hangingPoolEnd = vi.fn(() => new Promise<void>(() => {}));
    const hangingHandler = createShutdownHandler({
      postgresPool: { end: hangingPoolEnd },
      redisClient: { status: 'ready', quit: vi.fn().mockResolvedValue('OK'), disconnect: vi.fn() },
      shutdownTimeoutMs: 500,
      onExit: vi.fn(),
    });
    await hangingHandler('SIGINT');
  });

  it('cleans up partial startup resources when createRedis fails or listen fails', async () => {
    const poolEnd = vi.fn().mockResolvedValue(undefined);
    const redisQuit = vi.fn().mockResolvedValue('OK');

    await expect(
      startServer({
        env: createTestEnv(),
        createPool: () => ({
          query: vi.fn().mockResolvedValue({ rows: [] }),
          end: poolEnd,
        }),
        createRedis: () => {
          throw new Error('Redis factory failed');
        },
      }),
    ).rejects.toThrow('Redis factory failed');
    expect(poolEnd).toHaveBeenCalledTimes(1);

    poolEnd.mockClear();

    await expect(
      startServer({
        env: createTestEnv(),
        createPool: () => ({
          query: vi.fn().mockResolvedValue({ rows: [] }),
          end: poolEnd,
        }),
        createRedis: () => ({
          status: 'ready',
          connect: vi.fn().mockResolvedValue(undefined),
          ping: vi.fn().mockResolvedValue('PONG'),
          quit: redisQuit,
          disconnect: vi.fn(),
        }),
        listen: vi.fn().mockRejectedValue(new Error('EADDRINUSE')),
      }),
    ).rejects.toThrow('EADDRINUSE');

    expect(poolEnd).toHaveBeenCalledTimes(1);
    expect(redisQuit).toHaveBeenCalledTimes(1);
  });
});
