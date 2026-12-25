import { AppError } from '../../common/errors/app-error.js';

export const riderParamsSchema = {
  params: {
    type: 'object',
    additionalProperties: false,
    required: ['id'],
    properties: { id: { type: 'string', format: 'uuid' } },
  },
} as const;

export const riderLocationSchema = {
  ...riderParamsSchema,
  body: {
    type: 'object',
    additionalProperties: false,
    required: ['lat', 'lng'],
    properties: {
      lat: { type: 'number', minimum: -90, maximum: 90 },
      lng: { type: 'number', minimum: -180, maximum: 180 },
      heading: { type: 'number', minimum: 0, exclusiveMaximum: 360 },
      speed_mps: { type: 'number', minimum: 0, maximum: 100 },
      recorded_at: { type: 'string', format: 'date-time', maxLength: 40 },
    },
  },
} as const;

export function parseRecordedAt(value: unknown, nowMs = Date.now()): Date | null {
  if (value === undefined) return null;
  if (typeof value !== 'string') {
    throw new AppError('VALIDATION_ERROR', 'recorded_at must be an ISO 8601 timestamp', 400);
  }

  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) {
    throw new AppError('VALIDATION_ERROR', 'recorded_at must be a valid ISO 8601 timestamp', 400);
  }
  if (timestamp > nowMs + 30_000) {
    throw new AppError(
      'FUTURE_LOCATION_TIMESTAMP',
      'recorded_at is too far ahead of server time',
      400,
    );
  }
  return new Date(Math.min(timestamp, nowMs));
}
