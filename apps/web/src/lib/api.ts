import createClient, { type Middleware } from 'openapi-fetch';
import type { components, paths } from '../api-types.ts';
import { supabase } from './supabase.ts';

export type Invoice = components['schemas']['Invoice'];
export type InvoiceDetail = components['schemas']['InvoiceDetail'];
export type Client = components['schemas']['Client'];
export type Schedule = components['schemas']['Schedule'];
export type Settings = components['schemas']['Settings'];

const auth: Middleware = {
  async onRequest({ request }) {
    const { data } = await supabase.auth.getSession();
    if (data.session) request.headers.set('Authorization', `Bearer ${data.session.access_token}`);
    return request;
  },
};

export const api = createClient<paths>({ baseUrl: '' });
api.use(auth);

export class ApiFailure extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

/** Unwrap an openapi-fetch result, throwing the API's { error: { code, message } } as ApiFailure. */
export async function unwrap<T>(p: Promise<{ data?: T; error?: unknown; response: Response }>): Promise<T> {
  const { data, error, response } = await p;
  if (error || !response.ok) {
    const e = (error as { error?: { code: string; message: string } })?.error;
    throw new ApiFailure(e?.code ?? 'http_error', e?.message ?? `Request failed (${response.status})`, response.status);
  }
  return data as T;
}
