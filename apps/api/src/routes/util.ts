import { OpenAPIHono } from '@hono/zod-openapi';
import type { Env } from '../context.ts';
import { errorBody } from '../errors.ts';

/** Router with our error format for validation failures. */
export const router = () =>
  new OpenAPIHono<Env>({
    defaultHook: (result, c) => {
      if (!result.success) {
        const issue = result.error.issues[0];
        const where = issue?.path.join('.') || 'body';
        return c.json(errorBody('invalid_request', `${where}: ${issue?.message ?? 'invalid'}`), 400);
      }
      return undefined; // valid: let the route handle it
    },
  });

export const isUniqueViolation = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && ((e as { code?: string }).code === '23505' || isUniqueViolation((e as { cause?: unknown }).cause));

export const iso = (d: Date | null) => (d ? d.toISOString() : null);
