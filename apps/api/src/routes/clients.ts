import { createRoute, z } from '@hono/zod-openapi';
import { eq } from 'drizzle-orm';
import { clients, REVERSE_CHARGE_NOTE } from '../db/schema.ts';
import { conflict, notFound } from '../errors.ts';
import { Client, ClientCreate, ClientPatch, errorResponses, IdParam, jsonBody, jsonOk } from '../schemas.ts';
import { isUniqueViolation, router } from './util.ts';

const toClient = (r: typeof clients.$inferSelect) => ({
  id: r.id,
  key: r.key,
  name: r.name,
  addressLines: r.addressLines,
  defaultCurrency: r.defaultCurrency,
  defaultLineDescription: r.defaultLineDescription,
  legalNote: r.legalNote,
  paymentAccountId: r.paymentAccountId,
  active: r.active,
});

export const clientsRouter = router()
  .openapi(
    createRoute({
      method: 'get',
      path: '/clients',
      tags: ['Clients'],
      summary: 'List clients',
      responses: { 200: jsonOk(z.object({ clients: z.array(Client) })), ...errorResponses },
    }),
    async (c) => {
      const rows = await c.var.deps.db.select().from(clients).orderBy(clients.name);
      return c.json({ clients: rows.map(toClient) }, 200);
    },
  )
  .openapi(
    createRoute({
      method: 'post',
      path: '/clients',
      tags: ['Clients'],
      summary: 'Create a client',
      request: jsonBody(ClientCreate),
      responses: { 201: jsonOk(Client, 'Created'), ...errorResponses },
    }),
    async (c) => {
      const body = c.req.valid('json');
      try {
        const [row] = await c.var.deps.db
          .insert(clients)
          .values({ ...body, legalNote: body.legalNote ?? REVERSE_CHARGE_NOTE })
          .returning();
        return c.json(toClient(row!), 201);
      } catch (e) {
        if (isUniqueViolation(e)) throw conflict('duplicate_key', `A client with key "${body.key}" already exists`);
        throw e;
      }
    },
  )
  .openapi(
    createRoute({
      method: 'patch',
      path: '/clients/{id}',
      tags: ['Clients'],
      summary: 'Update a client (issued invoices keep their own copy of the client details)',
      request: { params: IdParam, ...jsonBody(ClientPatch) },
      responses: { 200: jsonOk(Client), ...errorResponses },
    }),
    async (c) => {
      const { id } = c.req.valid('param');
      const [row] = await c.var.deps.db
        .update(clients)
        .set({ ...c.req.valid('json'), updatedAt: new Date() })
        .where(eq(clients.id, id))
        .returning();
      if (!row) throw notFound('Client');
      return c.json(toClient(row), 200);
    },
  );
