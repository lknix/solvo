import { z } from '@hono/zod-openapi';
import { type BusinessDetail, REQUIRED_BUSINESS_DETAILS } from './invoices/profile.ts';

export const Currency = z.enum(['USD', 'GBP', 'CHF', 'EUR']).openapi('Currency');
export const IsoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .openapi({ example: '2026-10-30' });
export const Uuid = z.string().uuid();
export const IdParam = z.object({ id: Uuid.openapi({ param: { name: 'id', in: 'path' } }) });

const ErrorBody = z.object({ error: z.object({ code: z.string(), message: z.string() }) }).openapi('Error');

export const errorResponses = {
  400: { description: 'Invalid request', content: { 'application/json': { schema: ErrorBody } } },
  401: { description: 'Not authenticated', content: { 'application/json': { schema: ErrorBody } } },
  403: { description: 'Not allowed (e.g. API tokens cannot approve)', content: { 'application/json': { schema: ErrorBody } } },
  404: { description: 'Not found', content: { 'application/json': { schema: ErrorBody } } },
  409: { description: 'Conflict (duplicate, or invoice already sent)', content: { 'application/json': { schema: ErrorBody } } },
  422: { description: 'Domain rule violated (e.g. no ECB rate for that date)', content: { 'application/json': { schema: ErrorBody } } },
} as const;

export const jsonBody = <T extends z.ZodTypeAny>(schema: T) => ({
  body: { content: { 'application/json': { schema } }, required: true },
});
export const jsonOk = <T extends z.ZodTypeAny>(schema: T, description = 'OK') => ({
  description,
  content: { 'application/json': { schema } },
});

export const Client = z
  .object({
    id: Uuid,
    key: z.string(),
    name: z.string(),
    addressLines: z.array(z.string()),
    defaultCurrency: Currency,
    defaultLineDescription: z.string(),
    legalNote: z.string().openapi({ description: 'Printed under the payment details; "{eur}" is replaced by the EUR total.' }),
    paymentAccountId: Uuid.nullable(),
    active: z.boolean(),
  })
  .openapi('Client');

export const ClientCreate = z
  .object({
    key: z.string().regex(/^[a-z0-9-]{2,40}$/, 'lowercase letters, digits and dashes'),
    name: z.string().min(1),
    addressLines: z.array(z.string()).default([]),
    defaultCurrency: Currency.default('USD'),
    defaultLineDescription: z.string().min(1),
    legalNote: z.string().optional(),
    paymentAccountId: Uuid.nullable().optional(),
    active: z.boolean().default(true),
  })
  .openapi('ClientCreate');
export const ClientPatch = ClientCreate.omit({ key: true }).partial().openapi('ClientPatch');

export const PaymentAccount = z
  .object({
    id: Uuid,
    label: z.string(),
    currency: Currency,
    intro: z.string(),
    accountHolder: z.string(),
    accountNumber: z.string(),
    routingNumber: z.string().nullable(),
    bic: z.string().nullable(),
  })
  .openapi('PaymentAccount');
export const PaymentAccountCreate = PaymentAccount.omit({ id: true })
  .extend({ routingNumber: z.string().nullable().optional(), bic: z.string().nullable().optional() })
  .openapi('PaymentAccountCreate');

export const Settings = z
  .object({
    legalName: z.string(),
    shortName: z.string(),
    addressLines: z.array(z.string()),
    footerAddress: z.string(),
    vatId: z.string(),
    registrationNo: z.string(),
    email: z.string(),
    signatoryName: z.string(),
    signatoryTitle: z.string(),
    hasSignature: z.boolean(),
    dueDays: z.number().int(),
    accountantEmail: z.string().nullable(),
    ccSelf: z.boolean(),
    accountantMailSubject: z.string(),
    accountantMailBody: z.string(),
    /** Required business profile fields that are still empty; approval is refused until there are none. */
    missingBusinessDetails: z
      .array(z.enum(Object.keys(REQUIRED_BUSINESS_DETAILS) as [BusinessDetail, ...BusinessDetail[]]))
      .openapi({ example: ['vatId', 'signatoryName'] }),
  })
  .openapi('Settings');
/** One or more addresses, comma-separated; normalised to "a@x, b@y". */
const EmailList = z
  .string()
  .transform((s) =>
    s
      .split(',')
      .map((a) => a.trim())
      .filter(Boolean),
  )
  .pipe(z.array(z.string().email()).min(1))
  .transform((list) => list.join(', '))
  .openapi({ type: 'string', example: 'info@accounting.si, accountant@example.si' });

export const SettingsPatch = Settings.omit({ hasSignature: true, missingBusinessDetails: true })
  .extend({
    accountantEmail: EmailList.nullable(),
    dueDays: z.number().int().min(0).max(90),
    signaturePng: z
      .string()
      .regex(/^data:image\/png;base64,/)
      .nullable(),
    accountantMailSubject: z.string().trim().min(1).max(200),
    accountantMailBody: z.string().trim().min(1).max(5000),
  })
  .partial()
  .openapi('SettingsPatch');

export const ApiToken = z
  .object({ id: Uuid, name: z.string(), createdAt: z.string(), lastUsedAt: z.string().nullable(), revokedAt: z.string().nullable() })
  .openapi('ApiToken');
