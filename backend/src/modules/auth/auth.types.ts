import type { FastifyRequest } from 'fastify';

export const ACTOR_ROLES = ['customer', 'restaurant', 'rider', 'admin'] as const;

export type ActorRole = (typeof ACTOR_ROLES)[number];

export interface ActorTokenClaims {
  sub: string;
  role: ActorRole;
  jti: string;
  iss: string;
  aud: string | string[];
  iat: number;
  exp: number;
}

export interface AuthenticatedActor {
  id: string;
  role: ActorRole;
  tokenId: string;
}

export type AuthenticatedRequest = FastifyRequest & { actor: AuthenticatedActor };

export function isActorRole(value: unknown): value is ActorRole {
  return typeof value === 'string' && ACTOR_ROLES.some((role) => role === value);
}

export function isActorUuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  );
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: Pick<ActorTokenClaims, 'sub' | 'role' | 'jti'>;
    user: ActorTokenClaims;
  }
}

declare module 'fastify' {
  interface FastifyRequest {
    actor?: AuthenticatedActor;
  }
}
