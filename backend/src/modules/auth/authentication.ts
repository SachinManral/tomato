import { randomUUID } from 'node:crypto';
import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import type { Pool } from 'pg';
import { AppError } from '../../common/errors/app-error.js';
import type { Env } from '../../config/env.js';
import type { ActorRole, ActorTokenClaims, AuthenticatedActor } from './auth.types.js';
import { isActorRole, isActorUuid } from './auth.types.js';

export function issueActorToken(
  app: FastifyInstance,
  env: Pick<Env, 'JWT_TOKEN_TTL_SECONDS'>,
  actor: Pick<AuthenticatedActor, 'id' | 'role'>,
): string {
  return app.jwt.sign(
    { sub: actor.id, role: actor.role, jti: randomUUID() },
    { expiresIn: env.JWT_TOKEN_TTL_SECONDS },
  );
}

export function authenticationRequired(): AppError {
  return new AppError('AUTHENTICATION_REQUIRED', 'A bearer token is required', 401);
}

export function invalidToken(): AppError {
  return new AppError('INVALID_TOKEN', 'The bearer token is invalid', 401);
}

export async function authenticateActor(
  request: Parameters<preHandlerHookHandler>[0],
  pool: Pick<Pool, 'query'>,
): Promise<void> {
  const authorization = request.headers.authorization;
  if (!authorization) {
    throw authenticationRequired();
  }

  let claims: ActorTokenClaims;
  try {
    claims = await request.jwtVerify<ActorTokenClaims>();
  } catch {
    throw invalidToken();
  }

  if (typeof claims !== 'object' || claims === null || Array.isArray(claims)) {
    throw invalidToken();
  }

  if (
    !isActorUuid(claims.sub) ||
    !isActorRole(claims.role) ||
    typeof claims.jti !== 'string' ||
    claims.jti.length < 1 ||
    !Number.isInteger(claims.iat) ||
    !Number.isInteger(claims.exp) ||
    claims.exp <= Math.floor(Date.now() / 1000)
  ) {
    throw invalidToken();
  }

  const result = await pool.query<{ id: string; actor_type: string; is_active: boolean }>(
    'SELECT id, actor_type, is_active FROM actors WHERE id = $1',
    [claims.sub],
  );
  const actor = result.rows[0];
  if (!actor) {
    throw new AppError('ACTOR_NOT_FOUND', 'The token actor no longer exists', 401);
  }
  if (!actor.is_active) {
    throw new AppError('ACTOR_INACTIVE', 'The actor is inactive', 401);
  }
  if (actor.actor_type !== claims.role) {
    throw new AppError('ACTOR_ROLE_MISMATCH', 'The token role does not match the actor', 401);
  }

  request.actor = { id: actor.id, role: claims.role, tokenId: claims.jti };
}

export function requireAuthenticated(pool: Pick<Pool, 'query'>): preHandlerHookHandler {
  return async (request) => authenticateActor(request, pool);
}

export function requireRoles(...roles: readonly ActorRole[]): preHandlerHookHandler {
  return async (request) => {
    const actor = request.actor;
    if (!actor) {
      throw authenticationRequired();
    }
    if (!roles.includes(actor.role)) {
      throw new AppError('FORBIDDEN_ROLE', 'This role cannot perform the requested operation', 403);
    }
  };
}

export function assertActorOwnsResource(
  actor: AuthenticatedActor,
  resourceActorId: string,
  options: { allowAdmin?: boolean } = {},
): void {
  if (actor.id === resourceActorId || (options.allowAdmin === true && actor.role === 'admin')) {
    return;
  }
  throw new AppError('RESOURCE_FORBIDDEN', 'The actor cannot access this resource', 403);
}

export function assertAdmin(actor: AuthenticatedActor): void {
  if (actor.role !== 'admin') {
    throw new AppError('ADMIN_REQUIRED', 'An authorized admin actor is required', 403);
  }
}
