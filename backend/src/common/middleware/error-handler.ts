import type { FastifyError, FastifyInstance } from 'fastify';
import { AppError } from '../errors/app-error.js';

export interface ErrorEnvelope {
  error: {
    code: string;
    message: string;
    request_id: string;
    details: unknown[];
  };
}

interface ValidationIssue {
  instancePath?: string;
  schemaPath?: string;
  message?: string;
}

function isFastifyValidationError(
  error: FastifyError | Error,
): error is FastifyError & { validation: ValidationIssue[] } {
  return 'validation' in error && Array.isArray(error.validation);
}

export function registerErrorHandler(app: FastifyInstance): void {
  app.setNotFoundHandler((request, reply) => {
    const body: ErrorEnvelope = {
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found',
        request_id: request.id,
        details: [],
      },
    };
    return reply.status(404).send(body);
  });

  app.setErrorHandler((error: FastifyError | Error, request, reply) => {
    if (error instanceof AppError) {
      if (error.statusCode >= 500) {
        request.log.error({ err: error }, 'Application error');
      }
      const body: ErrorEnvelope = {
        error: {
          code: error.code,
          message: error.statusCode >= 500 ? 'An unexpected error occurred' : error.message,
          request_id: request.id,
          details: error.statusCode >= 500 ? [] : error.details,
        },
      };
      return reply.status(error.statusCode).send(body);
    }

    if (isFastifyValidationError(error)) {
      const details = error.validation.map((issue) => ({
        path: issue.instancePath || issue.schemaPath || '',
        message: issue.message ?? 'Invalid value',
      }));
      const body: ErrorEnvelope = {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request validation failed',
          request_id: request.id,
          details,
        },
      };
      return reply.status(400).send(body);
    }

    const statusCode =
      'statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : 500;
    const isServerError = statusCode >= 500;

    if (isServerError) {
      request.log.error({ err: error }, 'Request failed');
    }

    const body: ErrorEnvelope = {
      error: {
        code: isServerError ? 'INTERNAL_ERROR' : 'REQUEST_ERROR',
        message: isServerError ? 'An unexpected error occurred' : error.message,
        request_id: request.id,
        details: [],
      },
    };

    return reply.status(statusCode).send(body);
  });
}
