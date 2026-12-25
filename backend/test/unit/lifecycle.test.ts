import { describe, expect, it, vi } from 'vitest';
import { createShutdownHandler } from '../../src/common/utils/lifecycle.js';
import { checkPostgresReadiness } from '../../src/plugins/postgres.js';
import { checkRedisReadiness, closeRedisClient } from '../../src/plugins/redis.js';
import { startServer } from '../../src/server.js';
import { createTestEnv } from '../helpers/test-env.js';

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

    // Ensure default shutdown returned by startServer is also callable
    expect(typeof shutdown).toBe('function');
  });

  it('cleans up partial startup resources when listen fails', async () => {
    const poolEnd = vi.fn().mockResolvedValue(undefined);
    const redisQuit = vi.fn().mockResolvedValue('OK');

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
