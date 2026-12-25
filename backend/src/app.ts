import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { env } from './config/env.js';
import { registerErrorHandler } from './common/middleware/error-handler.js';

export async function buildApp() {
  const app = Fastify({ logger: { level: env.LOG_LEVEL }, genReqId: () => randomUUID() });
  await app.register(cors, { origin: env.FRONTEND_ORIGIN, credentials: true });
  await app.register(jwt, { secret: env.JWT_SECRET, sign: { iss: env.JWT_ISSUER, aud: env.JWT_AUDIENCE } });
  await app.register(swagger, {
    openapi: {
      info: { title: 'Tomato Live API', version: '0.1.0', description: 'Order dispatch and live tracking API' },
      servers: [{ url: `http://localhost:${env.PORT}` }],
      components: {
        securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
      },
    },
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });
  registerErrorHandler(app);

  app.get('/health', async () => ({ status: 'ok', service: 'tomato-live-api' }));
  app.get('/ready', async (_request, reply) => reply.send({ status: 'ready' }));

  // Domain modules are registered here as they are implemented. Keep HTTP handlers thin.
  return app;
}
