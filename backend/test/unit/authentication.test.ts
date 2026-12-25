import { createHmac } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import jwt from '@fastify/jwt';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerErrorHandler } from '../../src/common/middleware/error-handler.js';
import {
  assertActorOwnsResource,
  assertAdmin,
  requireAuthenticated,
  requireRoles,
} from '../../src/modules/auth/authentication.js';
import type { ActorRole } from '../../src/modules/auth/auth.types.js';

const actorId = '58e3a6bb-c63d-4963-bc11-bccafee6a02f';
const otherActorId = 'f87a94ba-efb5-4d57-80f7-17384cf531ae';
const signingSecret = 'unit-test-jwt-secret-with-more-than-32-characters';

function rawToken(
  payload: Record<string, unknown>,
  header: Record<string, unknown> = { alg: 'HS256', typ: 'JWT' },
  secret = signingSecret,
): string {
  const encodedHeader = Buffer.from(JSON.stringify(header)).toString('base64url');
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const input = `${encodedHeader}.${encodedPayload}`;
  const signature = createHmac('sha256', secret).update(input).digest('base64url');
  return `${input}.${signature}`;
}

async function makeAuthApp(
  actor: { id: string; actor_type: string; is_active: boolean } | null = {
    id: actorId,
    actor_type: 'customer',
    is_active: true,
  },
): Promise<{ app: FastifyInstance; query: ReturnType<typeof vi.fn> }> {
  const query = vi.fn().mockResolvedValue({ rows: actor ? [actor] : [] });
  const app = Fastify({ logger: false });
  await app.register(jwt, {
    secret: signingSecret,
    sign: { iss: 'tomato-live', aud: 'tomato-live-api', algorithm: 'HS256' },
    verify: {
      allowedIss: 'tomato-live',
      allowedAud: 'tomato-live-api',
      algorithms: ['HS256'],
    },
  });
  registerErrorHandler(app);
  app.get(
    '/protected',
    { preHandler: requireAuthenticated({ query } as never) },
    async (request) => ({
      actor: request.actor,
    }),
  );
  app.get(
    '/__test/admin-only',
    {
      preHandler: [requireAuthenticated({ query } as never), requireRoles('admin')],
    },
    async () => ({ ok: true }),
  );
  const resourceOwners = new Map([
    ['own', actorId],
    ['other', otherActorId],
  ]);
  app.get(
    '/__test/resources/:resourceId',
    { preHandler: requireAuthenticated({ query } as never) },
    async (request) => {
      const { resourceId } = request.params as { resourceId: string };
      const ownerId = resourceOwners.get(resourceId);
      if (!ownerId || !request.actor) {
        return { ok: false };
      }
      assertActorOwnsResource(request.actor, ownerId);
      return { ok: true, owner_id: ownerId };
    },
  );
  return { app, query };
}

function claims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const now = Math.floor(Date.now() / 1000);
  return {
    sub: actorId,
    role: 'customer',
    jti: 'c68dcc75-22a8-49bb-b3b3-943a6d2e6337',
    iss: 'tomato-live',
    aud: 'tomato-live-api',
    iat: now,
    exp: now + 3600,
    ...overrides,
  };
}

describe('JWT actor authentication', () => {
  const apps: FastifyInstance[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
  });

  it('accepts a valid token and resolves the authoritative actor from PostgreSQL', async () => {
    const { app, query } = await makeAuthApp();
    apps.push(app);
    const token = rawToken(claims());

    const response = await app.inject({
      method: 'GET',
      url: '/protected',
      headers: { authorization: `Bearer ${token}` },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().actor).toEqual({ id: actorId, role: 'customer', tokenId: claims().jti });
    expect(query).toHaveBeenCalledWith(
      'SELECT id, actor_type, is_active FROM actors WHERE id = $1',
      [actorId],
    );
  });

  it('rejects missing, malformed, expired, wrong issuer, wrong audience, bad signature and unsupported algorithm tokens', async () => {
    const { app } = await makeAuthApp();
    apps.push(app);
    const now = Math.floor(Date.now() / 1000);
    const cases = [
      { token: undefined, code: 'AUTHENTICATION_REQUIRED' },
      { token: 'not-a-token', code: 'INVALID_TOKEN' },
      { token: rawToken(claims({ exp: now - 1 })), code: 'INVALID_TOKEN' },
      { token: rawToken(claims({ iss: 'wrong-issuer' })), code: 'INVALID_TOKEN' },
      { token: rawToken(claims({ aud: 'wrong-audience' })), code: 'INVALID_TOKEN' },
      { token: rawToken([] as unknown as Record<string, unknown>), code: 'INVALID_TOKEN' },
      {
        token: rawToken(
          claims(),
          { alg: 'HS256', typ: 'JWT' },
          'different-signing-secret-that-is-long-enough',
        ),
        code: 'INVALID_TOKEN',
      },
      { token: rawToken(claims(), { alg: 'HS384', typ: 'JWT' }), code: 'INVALID_TOKEN' },
    ];

    for (const testCase of cases) {
      const response = await app.inject({
        method: 'GET',
        url: '/protected',
        ...(testCase.token ? { headers: { authorization: `Bearer ${testCase.token}` } } : {}),
      });
      expect(response.statusCode).toBe(401);
      expect(response.json().error.code).toBe(testCase.code);
    }
  });

  it('rejects invalid subjects and roles before querying the actor table', async () => {
    const { app, query } = await makeAuthApp();
    apps.push(app);

    for (const payload of [claims({ sub: 'not-a-uuid' }), claims({ role: 'dispatcher' })]) {
      const response = await app.inject({
        method: 'GET',
        url: '/protected',
        headers: { authorization: `Bearer ${rawToken(payload)}` },
      });
      expect(response.statusCode).toBe(401);
      expect(response.json().error.code).toBe('INVALID_TOKEN');
    }
    expect(query).not.toHaveBeenCalled();
  });

  it('rejects missing, inactive and type-mismatched database actors', async () => {
    const cases = [
      { actor: null, code: 'ACTOR_NOT_FOUND' },
      { actor: { id: actorId, actor_type: 'customer', is_active: false }, code: 'ACTOR_INACTIVE' },
      { actor: { id: actorId, actor_type: 'rider', is_active: true }, code: 'ACTOR_ROLE_MISMATCH' },
    ] as const;

    for (const testCase of cases) {
      const { app } = await makeAuthApp(testCase.actor);
      apps.push(app);
      const response = await app.inject({
        method: 'GET',
        url: '/protected',
        headers: { authorization: `Bearer ${rawToken(claims())}` },
      });
      expect(response.statusCode).toBe(401);
      expect(response.json().error.code).toBe(testCase.code);
    }
  });

  it('enforces admin authorization through a test-only Fastify route', async () => {
    const customerApp = await makeAuthApp();
    apps.push(customerApp.app);
    const customerResponse = await customerApp.app.inject({
      method: 'GET',
      url: '/__test/admin-only',
      headers: { authorization: `Bearer ${rawToken(claims())}` },
    });
    expect(customerResponse.statusCode).toBe(403);
    expect(customerResponse.json().error.code).toBe('FORBIDDEN_ROLE');

    const adminApp = await makeAuthApp({ id: actorId, actor_type: 'admin', is_active: true });
    apps.push(adminApp.app);
    const adminResponse = await adminApp.app.inject({
      method: 'GET',
      url: '/__test/admin-only',
      headers: { authorization: `Bearer ${rawToken(claims({ role: 'admin' }))}` },
    });
    expect(adminResponse.statusCode).toBe(200);
  });

  it('does not let a URL resource ID override the authoritative owner identity', async () => {
    const { app } = await makeAuthApp();
    apps.push(app);
    const token = rawToken(claims());
    const ownResource = await app.inject({
      method: 'GET',
      url: '/__test/resources/own',
      headers: { authorization: `Bearer ${token}` },
    });
    const otherResource = await app.inject({
      method: 'GET',
      url: '/__test/resources/other',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(ownResource.statusCode).toBe(200);
    expect(otherResource.statusCode).toBe(403);
    expect(otherResource.json().error.code).toBe('RESOURCE_FORBIDDEN');
  });
});

describe('role and ownership policies', () => {
  const actor = (id: string, role: ActorRole) => ({ id, role, tokenId: 'token-id' });

  it('permits only explicitly listed roles and requires authenticated context', async () => {
    const handler = requireRoles('rider', 'admin');
    await expect(
      handler.call(
        {} as never,
        { actor: actor(actorId, 'rider') } as never,
        {} as never,
        (() => undefined) as never,
      ),
    ).resolves.toBeUndefined();
    await expect(
      handler.call(
        {} as never,
        { actor: actor(actorId, 'customer') } as never,
        {} as never,
        (() => undefined) as never,
      ),
    ).rejects.toMatchObject({ code: 'FORBIDDEN_ROLE' });
    await expect(
      handler.call({} as never, {} as never, {} as never, (() => undefined) as never),
    ).rejects.toMatchObject({
      code: 'AUTHENTICATION_REQUIRED',
    });
  });

  it('prevents cross-customer, cross-rider and cross-restaurant access; admin access is explicit', () => {
    for (const role of ['customer', 'rider', 'restaurant'] as const) {
      expect(() => assertActorOwnsResource(actor(actorId, role), actorId)).not.toThrow();
      expect(() =>
        assertActorOwnsResource(actor(actorId, role), '8aaf05c7-6c32-4177-8e6d-0f7b3aa51b2d'),
      ).toThrowError(expect.objectContaining({ code: 'RESOURCE_FORBIDDEN' }));
    }
    expect(() =>
      assertActorOwnsResource(actor(actorId, 'admin'), '8aaf05c7-6c32-4177-8e6d-0f7b3aa51b2d'),
    ).toThrow();
    expect(() =>
      assertActorOwnsResource(actor(actorId, 'admin'), '8aaf05c7-6c32-4177-8e6d-0f7b3aa51b2d', {
        allowAdmin: true,
      }),
    ).not.toThrow();
    expect(() => assertAdmin(actor(actorId, 'admin'))).not.toThrow();
    expect(() => assertAdmin(actor(actorId, 'customer'))).toThrowError(
      expect.objectContaining({ code: 'ADMIN_REQUIRED' }),
    );
  });
});
