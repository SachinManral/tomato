import type { FastifyError, FastifyInstance } from 'fastify';
import { AppError } from '../errors/app-error.js';

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error: FastifyError | Error, request, reply) => {
    const appError = error instanceof AppError ? error : null;
    const statusCode = appError?.statusCode ?? ('statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : 500);
    const code = appError?.code ?? (statusCode < 500 ? 'REQUEST_ERROR' : 'INTERNAL_ERROR');
    const message = statusCode >= 500 ? 'An unexpected error occurred' : error.message;

    if (statusCode >= 500) request.log.error({ err: error }, 'Request failed');
    return reply.status(statusCode).send({
      error: {
        code,
        message,
        request_id: request.id,
        details: appError?.details ?? [],
      },
    });
  });
}
