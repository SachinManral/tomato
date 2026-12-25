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
): error is FastifyError & { validation: ValidationIssue[]; validationContext?: string } {
  return 'validation' in error && Array.isArray(error.validation);
}

function mapFastifyClientErrorCode(
  error: FastifyError,
  statusCode: number,
): {
  code: string;
  message: string;
} {
  switch (error.code) {
    case 'FST_ERR_CTP_INVALID_JSON_BODY':
      return { code: 'INVALID_JSON', message: 'Malformed JSON request body' };
    case 'FST_ERR_CTP_INVALID_MEDIA_TYPE':
      return { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Unsupported content type' };
    case 'FST_ERR_CTP_BODY_TOO_LARGE':
      return { code: 'PAYLOAD_TOO_LARGE', message: 'Request payload too large' };
    default:
      if (statusCode === 415) {
        return { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Unsupported content type' };
      }
      if (statusCode === 413) {
        return { code: 'PAYLOAD_TOO_LARGE', message: 'Request payload too large' };
      }
      if (statusCode === 429) {
        return { code: 'RATE_LIMITED', message: error.message || 'Rate limit exceeded' };
      }
      return { code: 'REQUEST_ERROR', message: error.message || 'Invalid request' };
  }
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
    if (reply.sent || reply.raw.headersSent) {
      request.log.error({ err: error }, 'Error occurred after response headers were sent');
      return;
    }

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
      const location = error.validationContext ?? 'request';
      const details = error.validation.map((issue) => ({
        location,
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
      const body: ErrorEnvelope = {
        error: {
          code: 'INTERNAL_ERROR',
          message: 'An unexpected error occurred',
          request_id: request.id,
          details: [],
        },
      };
      return reply.status(statusCode).send(body);
    }

    const mapped = mapFastifyClientErrorCode(error as FastifyError, statusCode);
    const body: ErrorEnvelope = {
      error: {
        code: mapped.code,
        message: mapped.message,
        request_id: request.id,
        details: [],
      },
    };

    return reply.status(statusCode).send(body);
  });
}
