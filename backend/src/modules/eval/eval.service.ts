import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { withTransaction } from '../../plugins/postgres.js';
import { issueActorToken } from '../auth/authentication.js';
import type { ActorRole } from '../auth/auth.types.js';
import type { Env } from '../../config/env.js';

export const EVAL_LIMITS = {
  riders: 150,
  restaurants: 50,
  customers: 500,
  total: 600,
  riderCapacity: 20,
} as const;

export interface EvalActorsInput {
  riders: number;
  restaurants: number;
  customers: number;
  near: { lat: number; lng: number };
  rider_capacity: number;
}

export interface EvalActorToken {
  id: string;
  token: string;
}

export interface EvalRiderToken extends EvalActorToken {
  capacity: number;
}

export interface EvalActorsResult {
  riders: EvalRiderToken[];
  restaurants: EvalActorToken[];
  customers: EvalActorToken[];
}

interface PreparedActor extends EvalActorToken {
  role: ActorRole;
}

function prepareActors(
  app: FastifyInstance,
  env: Env,
  role: ActorRole,
  count: number,
): PreparedActor[] {
  return Array.from({ length: count }, () => {
    const id = randomUUID();
    return { id, role, token: issueActorToken(app, env, { id, role }) };
  });
}

export async function provisionEvaluatorActors(
  app: FastifyInstance,
  env: Env,
  pool: Pick<Pool, 'connect'>,
  input: EvalActorsInput,
): Promise<EvalActorsResult> {
  const riders = prepareActors(app, env, 'rider', input.riders).map((actor) => ({
    ...actor,
    capacity: input.rider_capacity,
  }));
  const restaurants = prepareActors(app, env, 'restaurant', input.restaurants);
  const customers = prepareActors(app, env, 'customer', input.customers);

  await withTransaction(pool, async (client) => {
    for (const actor of riders) {
      await client.query('INSERT INTO actors (id, actor_type) VALUES ($1, $2)', [
        actor.id,
        actor.role,
      ]);
      await client.query(
        `INSERT INTO riders (actor_id, capacity, location)
         VALUES ($1, $2, ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography)`,
        [actor.id, actor.capacity, input.near.lng, input.near.lat],
      );
    }

    for (const [index, actor] of restaurants.entries()) {
      await client.query('INSERT INTO actors (id, actor_type) VALUES ($1, $2)', [
        actor.id,
        actor.role,
      ]);
      await client.query(
        `INSERT INTO restaurants (actor_id, name, address_line1, city, lat, lng)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          actor.id,
          `Evaluator Test Restaurant ${index + 1}`,
          `Evaluator fixture address ${actor.id}`,
          'Evaluator Test City',
          input.near.lat,
          input.near.lng,
        ],
      );
    }

    for (const actor of customers) {
      await client.query('INSERT INTO actors (id, actor_type) VALUES ($1, $2)', [
        actor.id,
        actor.role,
      ]);
    }
  });

  return {
    riders: riders.map(({ id, token, capacity }) => ({ id, token, capacity })),
    restaurants: restaurants.map(({ id, token }) => ({ id, token })),
    customers: customers.map(({ id, token }) => ({ id, token })),
  };
}
