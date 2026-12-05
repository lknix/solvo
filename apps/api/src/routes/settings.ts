import { createRoute, z } from '@hono/zod-openapi';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { createApiToken, requireWeb } from '../auth.ts';
import { apiTokens, businessProfile, paymentAccounts } from '../db/schema.ts';
import { notFound } from '../errors.ts';
import { missingBusinessDetails } from '../invoices/profile.ts';
import {
  ApiToken,
  errorResponses,
  IdParam,
  jsonBody,
  jsonOk,
  PaymentAccount,
  PaymentAccountCreate,
  Settings,
  SettingsPatch,
} from '../schemas.ts';
import { iso, router } from './util.ts';

const toSettings = (p: typeof businessProfile.$inferSelect) => {
  const { signaturePng, id: _id, createdAt: _c, updatedAt: _u, driveFolderId: _f, driveFolderName: _n, driveYearFolders: _y, ...rest } = p;
  return { ...rest, hasSignature: signaturePng !== null, missingBusinessDetails: missingBusinessDetails(p) };
};

export const settingsRouter = router();
settingsRouter.use('/settings', requireWeb);
settingsRouter.use('/tokens', requireWeb);
settingsRouter.use('/tokens/*', requireWeb);
settingsRouter.on(['POST', 'PATCH'], '/payment-accounts/*', requireWeb);
settingsRouter.on(['POST'], '/payment-accounts', requireWeb);

settingsRouter
  .openapi(
    createRoute({
      method: 'get',
      path: '/settings',
      tags: ['Settings'],
      summary: 'Business profile and delivery settings (web session only)',
      responses: { 200: jsonOk(Settings), ...errorResponses },
    }),
    async (c) => {
      const [p] = await c.var.deps.db.select().from(businessProfile);
      if (!p) throw notFound('Business profile');
      return c.json(toSettings(p), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'patch',
      path: '/settings',
      tags: ['Settings'],
      summary: 'Update business profile / accountant email (web session only)',
      request: jsonBody(SettingsPatch),
      responses: { 200: jsonOk(Settings), ...errorResponses },
    }),
    async (c) => {
      const [p] = await c.var.deps.db
        .update(businessProfile)
        .set({ ...c.req.valid('json'), updatedAt: new Date() })
        .where(eq(businessProfile.id, 1))
        .returning();
      if (!p) throw notFound('Business profile');
      return c.json(toSettings(p), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'get',
      path: '/payment-accounts',
      tags: ['Settings'],
      summary: 'List payment accounts (an invoice uses the client override, else the account for its currency)',
      responses: { 200: jsonOk(z.object({ paymentAccounts: z.array(PaymentAccount) })), ...errorResponses },
    }),
    async (c) => {
      const rows = await c.var.deps.db.select().from(paymentAccounts).orderBy(paymentAccounts.label);
      return c.json({ paymentAccounts: rows.map(({ createdAt: _c, updatedAt: _u, ...r }) => r) }, 200);
    },
  )
  .openapi(
    createRoute({
      method: 'post',
      path: '/payment-accounts',
      tags: ['Settings'],
      summary: 'Add a payment account (web session only)',
      request: jsonBody(PaymentAccountCreate),
      responses: { 201: jsonOk(PaymentAccount, 'Created'), ...errorResponses },
    }),
    async (c) => {
      const [row] = await c.var.deps.db.insert(paymentAccounts).values(c.req.valid('json')).returning();
      const { createdAt: _c, updatedAt: _u, ...r } = row!;
      return c.json(r, 201);
    },
  )
  .openapi(
    createRoute({
      method: 'patch',
      path: '/payment-accounts/{id}',
      tags: ['Settings'],
      summary: 'Update a payment account (web session only)',
      request: { params: IdParam, ...jsonBody(PaymentAccountCreate.partial()) },
      responses: { 200: jsonOk(PaymentAccount), ...errorResponses },
    }),
    async (c) => {
      const [row] = await c.var.deps.db
        .update(paymentAccounts)
        .set({ ...c.req.valid('json'), updatedAt: new Date() })
        .where(eq(paymentAccounts.id, c.req.valid('param').id))
        .returning();
      if (!row) throw notFound('Payment account');
      const { createdAt: _c, updatedAt: _u, ...r } = row;
      return c.json(r, 200);
    },
  )
  .openapi(
    createRoute({
      method: 'get',
      path: '/tokens',
      tags: ['Settings'],
      summary: 'List API tokens (web session only)',
      responses: { 200: jsonOk(z.object({ tokens: z.array(ApiToken) })), ...errorResponses },
    }),
    async (c) => {
      const rows = await c.var.deps.db.select().from(apiTokens).orderBy(desc(apiTokens.createdAt));
      return c.json(
        {
          tokens: rows.map((t) => ({
            id: t.id,
            name: t.name,
            createdAt: t.createdAt.toISOString(),
            lastUsedAt: iso(t.lastUsedAt),
            revokedAt: iso(t.revokedAt),
          })),
        },
        200,
      );
    },
  )
  .openapi(
    createRoute({
      method: 'post',
      path: '/tokens',
      tags: ['Settings'],
      summary: 'Create an API token for an agent; the token is shown only in this response',
      request: jsonBody(z.object({ name: z.string().min(1).max(60) })),
      responses: { 201: jsonOk(z.object({ id: z.string(), token: z.string() }), 'Created'), ...errorResponses },
    }),
    async (c) => {
      const { token, id } = await createApiToken(c.var.deps.db, c.req.valid('json').name);
      return c.json({ id, token }, 201);
    },
  )
  .openapi(
    createRoute({
      method: 'delete',
      path: '/tokens/{id}',
      tags: ['Settings'],
      summary: 'Revoke an API token',
      request: { params: IdParam },
      responses: { 204: { description: 'Revoked' }, ...errorResponses },
    }),
    async (c) => {
      const [row] = await c.var.deps.db
        .update(apiTokens)
        .set({ revokedAt: new Date() })
        .where(and(eq(apiTokens.id, c.req.valid('param').id), isNull(apiTokens.revokedAt)))
        .returning();
      if (!row) throw notFound('Token');
      return c.body(null, 204);
    },
  );
