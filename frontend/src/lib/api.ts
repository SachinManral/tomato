import type { ApiErrorEnvelope } from '@/types/domain';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;
  readonly details: unknown[];

  constructor(
    status: number,
    code: string,
    message: string,
    options: { requestId?: string; details?: unknown[] } = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.requestId = options.requestId;
    this.details = options.details ?? [];
  }
}

function normalizeBaseUrl(baseUrl: string): string {
  let parsed: URL;

  try {
    parsed = new URL(baseUrl.trim());
  } catch {
    throw new Error('Enter a valid API URL, including http:// or https://.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('The API URL must use HTTP or HTTPS.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('Do not put credentials inside the API URL.');
  }

  return parsed.toString().replace(/\/+$/, '');
}

export async function apiFetch<T>(
  baseUrl: string,
  token: string,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const normalizedBase = normalizeBaseUrl(baseUrl);
  const url = new URL(path.replace(/^\//, ''), normalizedBase + '/');
  const headers = new Headers(init.headers);

  if (init.body && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  if (token.trim()) {
    headers.set('authorization', 'Bearer ' + token.trim());
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers,
      cache: 'no-store',
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Network request failed.';
    throw new ApiError(0, 'NETWORK_ERROR', message);
  }

  const responseText = await response.text();
  let payload: unknown = null;

  if (responseText) {
    try {
      payload = JSON.parse(responseText);
    } catch {
      payload = responseText;
    }
  }

  if (!response.ok) {
    const envelope = (payload ?? {}) as ApiErrorEnvelope;
    const apiError = envelope.error;

    throw new ApiError(
      response.status,
      apiError?.code ?? (response.status === 404 ? 'NOT_FOUND' : 'REQUEST_FAILED'),
      apiError?.message ?? 'The API request failed with status ' + response.status + '.',
      {
        requestId: apiError?.request_id,
        details: apiError?.details,
      },
    );
  }

  if (response.status === 204 || responseText.length === 0) {
    return undefined as T;
  }

  return payload as T;
}
