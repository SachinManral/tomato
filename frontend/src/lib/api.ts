import { z } from 'zod';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:4000';

export type ActorRole = 'customer' | 'restaurant' | 'rider' | 'admin';

export interface AuthenticatedActor {
  id: string;
  role: ActorRole;
  token?: string;
}

export interface ApiError extends Error {
  readonly status: number;
  readonly code: string;
}

export const ApiErrorCode = {
  AUTHENTICATION_REQUIRED: 'AUTHENTICATION_REQUIRED',
  INVALID_TOKEN: 'INVALID_TOKEN',
  ACTOR_NOT_FOUND: 'ACTOR_NOT_FOUND',
  ACTOR_INACTIVE: 'ACTOR_INACTIVE',
  ACTOR_ROLE_MISMATCH: 'ACTOR_ROLE_MISMATCH',
  FORBIDDEN_ROLE: 'FORBIDDEN_ROLE',
  ADMIN_REQUIRED: 'ADMIN_REQUIRED',
  RESOURCE_FORBIDDEN: 'RESOURCE_FORBIDDEN',
  ORDER_NOT_FOUND: 'ORDER_NOT_FOUND',
  INVALID_IDEMPOTENCY_KEY: 'INVALID_IDEMPOTENCY_KEY',
  REQUEST_FAILED: 'REQUEST_FAILED',
  PAYMENT_REQUIRED: 'PAYMENT_REQUIRED',
  CANCELLATION_NOT_ALLOWED: 'CANCELLATION_NOT_ALLOWED',
  INVALID_ORDER_TRANSITION: 'INVALID_ORDER_TRANSITION',
  WEBHOOK_EVENT_ID_REUSED: 'WEBHOOK_EVENT_ID_REUSED',
  RATE_LIMITED: 'RATE_LIMITED',
} as const;

export type ApiErrorCodeValue = typeof ApiErrorCode[keyof typeof ApiErrorCode];

function buildUrl(path: string): URL {
  return new URL(path, API_BASE_URL);
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
): Promise<{ data: T; error?: ApiError }> {
  const url = buildUrl(path);
  const headers = {
    'Content-Type': 'application/json',
    ...init.headers,
  };

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);

  try {
    const response = await fetch(url, {
      ...init,
      headers,
      signal: controller.signal,
      cache: 'no-store',
    });

    clearTimeout(timeoutId);

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const parsed = payload as
        | { error?: { code?: string; message?: string } }
        | null;
      return {
        data: {} as T,
        error: {
          status: response.status,
          code: parsed?.error?.code ?? 'REQUEST_FAILED',
          message: parsed?.error?.message ?? 'Request failed',
        },
      };
    }

    return { data: payload as T, error: undefined };
  } catch (err) {
    clearTimeout(timeoutId);

    if (err instanceof DOMException && err.name === 'AbortError') {
      return {
        data: {} as T,
        error: {
          status: 0,
          code: 'REQUEST_FAILED',
          message: 'Request timed out',
        },
      };
    }

    return {
      data: {} as T,
      error: {
        status: 0,
        code: 'REQUEST_FAILED',
        message: err instanceof Error ? err.message : 'Request failed',
      },
    };
  }
}