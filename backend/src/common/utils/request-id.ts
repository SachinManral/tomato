import { randomUUID } from 'node:crypto';

export const REQUEST_ID_HEADER = 'x-request-id';

const SAFE_REQUEST_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;

export interface ResolveRequestIdOptions {
  /**
   * External correlation IDs are untrusted by default.
   * Only enable when running behind a trusted proxy/gateway that overwrites x-request-id.
   */
  trustExternal?: boolean;
}

export function resolveRequestId(
  headerValue: string | string[] | undefined,
  options: ResolveRequestIdOptions = {},
): string {
  if (options.trustExternal === true && typeof headerValue === 'string') {
    const trimmed = headerValue.trim();
    if (SAFE_REQUEST_ID_PATTERN.test(trimmed)) {
      return trimmed;
    }
  }
  return `req_${randomUUID()}`;
}
