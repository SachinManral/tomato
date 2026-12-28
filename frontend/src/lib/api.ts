export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

function normalizeBaseUrl(baseUrl: string): string {
  const value = baseUrl.trim().replace(/\/+$/, '');
  if (!value) throw new Error('Enter an API base URL.');
  return value;
}

export async function apiFetch<T>(
  baseUrl: string,
  token: string,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const url = new URL(path.replace(/^\//, ''), normalizeBaseUrl(baseUrl) + '/');
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  if (token.trim()) headers.set('authorization', 'Bearer ' + token.trim());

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

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }

  if (!response.ok) {
    const parsed = payload as { error?: { code?: string; message?: string } } | null;
    throw new ApiError(
      response.status,
      parsed?.error?.code ?? 'REQUEST_FAILED',
      parsed?.error?.message ?? 'Request failed with status ' + response.status + '.',
    );
  }

  return payload as T;
}
