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

export const riderOfferAcceptSchema = {
  params: {
    type: 'object',
    additionalProperties: false,
    required: ['id', 'offerId'],
    properties: {
      id: { type: 'string', format: 'uuid' },
      offerId: { type: 'string', format: 'uuid' },
    },
  },
} as const;
