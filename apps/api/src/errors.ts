import { DomainError } from '@invoices/core';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

export class ApiError extends DomainError {}

export const unauthenticated = () => new ApiError('unauthenticated', 'Sign in or pass an API token', 401);
export const forbidden = (msg = 'Not allowed') => new ApiError('forbidden', msg, 403);
export const notFound = (what: string) => new ApiError('not_found', `${what} not found`, 404);
export const conflict = (code: string, msg: string) => new ApiError(code, msg, 409);

export function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

export function onError(err: Error, c: Context) {
  if (err instanceof DomainError) {
    return c.json(errorBody(err.code, err.message), err.status as ContentfulStatusCode);
  }
  if (err instanceof HTTPException) {
    return c.json(errorBody('http_error', err.message), err.status);
  }
  console.error(err);
  return c.json(errorBody('internal', 'Internal error'), 500);
}
