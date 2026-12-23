'use client';
import useSWR, { type SWRConfiguration } from 'swr';

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly fields: Record<string, string> = {}, readonly details?: unknown) {
    super(message);
  }
}

/** What a server value looks like after JSON: dates arrive as strings. */
export type Wire<T> = T extends Date ? string : T extends (infer U)[] ? Wire<U>[] : T extends object ? { [K in keyof T]: Wire<T[K]> } : T;

export async function api<T = unknown>(method: string, path: string, payload?: unknown, headers: Record<string, string> = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      headers: { ...(payload !== undefined && !(payload instanceof FormData) && { 'content-type': 'application/json' }), ...headers },
      body: payload instanceof FormData ? payload : payload === undefined ? undefined : JSON.stringify(payload),
    });
  } catch {
    throw new ApiError(0, 'offline', 'You seem to be offline. Check your connection and try again.');
  }
  const body = await response.json().catch(() => null) as { data?: T; error?: { code: string; message: string; fields?: Record<string, string>; details?: unknown } } | null;
  if (!response.ok || !body || body.error) {
    throw new ApiError(response.status, body?.error?.code ?? 'unknown', body?.error?.message ?? 'Something went wrong. Please try again.', body?.error?.fields, body?.error?.details);
  }
  return body.data as T;
}

export const useApi = <T>(path: string | null, options?: SWRConfiguration<T, ApiError>) =>
  useSWR<T, ApiError>(path, (key: string) => api<T>('GET', key), { shouldRetryOnError: false, ...options });

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong. Please try again.');
