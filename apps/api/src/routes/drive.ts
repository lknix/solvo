import { createRoute, z } from '@hono/zod-openapi';
import { todayInLjubljana } from '@invoices/core';
import { eq, sql } from 'drizzle-orm';
import type { Context } from 'hono';
import { requireWeb } from '../auth.ts';
import type { Env } from '../context.ts';
import { businessProfile } from '../db/schema.ts';
import { ApiError, notFound } from '../errors.ts';
import { errorResponses, jsonBody, jsonOk } from '../schemas.ts';
import { router } from './util.ts';

const YEAR = /^\d{4}$/;

const DriveStatus = z
  .object({
    folder: z.object({ id: z.string(), name: z.string() }).nullable(),
    year: z.string(),
    /** This year's folder inside the chosen folder, when the app knows or can see it. */
    yearFolder: z.object({ id: z.string() }).nullable(),
    /** Where the next PDF goes, e.g. "SP/2026" or "Invoices/2026". */
    location: z.string(),
  })
  .openapi('DriveStatus');

const FolderChoice = z.object({ id: z.string().min(1).max(200) });

const PickerConfig = z.union([
  z.object({ kind: z.literal('google'), apiKey: z.string(), appId: z.string(), clientId: z.string(), accessToken: z.string() }),
  z.object({ kind: z.literal('dev'), folders: z.array(z.object({ id: z.string(), name: z.string() })) }),
]);

const unprocessable = (code: string, msg: string) => new ApiError(code, msg, 422);

async function profile(c: Context<Env>) {
  const [p] = await c.var.deps.db.select().from(businessProfile);
  if (!p) throw notFound('Business profile');
  return p;
}

/** Status for Settings; looks for this year's folder when it isn't known yet and remembers it if found. */
async function status(c: Context<Env>): Promise<z.infer<typeof DriveStatus>> {
  const { deps } = c.var;
  const year = todayInLjubljana(deps.now()).slice(0, 4);
  const p = await profile(c);
  if (!p.driveFolderId) return { folder: null, year, yearFolder: null, location: `Invoices/${year}` };

  let yearId = p.driveYearFolders[year] ?? null;
  if (!yearId) {
    yearId = await deps.storage.findChild(p.driveFolderId, year).catch((e: unknown) => {
      console.error('drive: year folder lookup failed', e);
      return null;
    });
    if (yearId) await remember(c, p.driveFolderId, year, yearId);
  }
  return {
    folder: { id: p.driveFolderId, name: p.driveFolderName ?? '' },
    year,
    yearFolder: yearId ? { id: yearId } : null,
    location: `${p.driveFolderName}/${year}`,
  };
}

const remember = (c: Context<Env>, folderId: string, year: string, id: string) =>
  c.var.deps.db
    .update(businessProfile)
    .set({ driveYearFolders: sql`${businessProfile.driveYearFolders} || jsonb_build_object(${year}::text, ${id}::text)` })
    .where(eq(businessProfile.driveFolderId, folderId));

export const driveRouter = router();
driveRouter.use('/drive/*', requireWeb);

driveRouter
  .openapi(
    createRoute({
      method: 'get',
      path: '/drive/folder',
      tags: ['Settings'],
      summary: 'Where approved PDFs are stored in Drive (web session only)',
      responses: { 200: jsonOk(DriveStatus), ...errorResponses },
    }),
    async (c) => c.json(await status(c), 200),
  )
  .openapi(
    createRoute({
      method: 'put',
      path: '/drive/folder',
      tags: ['Settings'],
      summary: 'Choose the Drive folder that holds the year folders (as picked in the Google Picker)',
      request: jsonBody(FolderChoice),
      responses: { 200: jsonOk(DriveStatus), ...errorResponses },
    }),
    async (c) => {
      const f = await c.var.deps.storage.folder(c.req.valid('json').id);
      if (!f) throw unprocessable('folder_not_found', 'The app cannot see that folder. Choose it with the Choose folder button.');
      if (YEAR.test(f.name)) {
        throw unprocessable('year_folder_chosen', `"${f.name}" is a year folder. Choose the folder that holds the year folders.`);
      }
      await c.var.deps.db
        .update(businessProfile)
        .set({ driveFolderId: f.id, driveFolderName: f.name, driveYearFolders: {}, updatedAt: new Date() })
        .where(eq(businessProfile.id, 1));
      return c.json(await status(c), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'put',
      path: '/drive/year-folder',
      tags: ['Settings'],
      summary: 'Point the app at an existing year folder inside the chosen folder (when it cannot see it on its own)',
      request: jsonBody(FolderChoice),
      responses: { 200: jsonOk(DriveStatus), ...errorResponses },
    }),
    async (c) => {
      const p = await profile(c);
      if (!p.driveFolderId) throw unprocessable('no_folder', 'Choose the main folder first.');
      const f = await c.var.deps.storage.folder(c.req.valid('json').id);
      if (!f) throw unprocessable('folder_not_found', 'The app cannot see that folder. Choose it with the Choose folder button.');
      if (!YEAR.test(f.name)) throw unprocessable('not_a_year_folder', `"${f.name}" is not a year folder (like 2026).`);
      if (!f.parents.includes(p.driveFolderId)) {
        throw unprocessable('not_inside_folder', `That ${f.name} folder is not inside ${p.driveFolderName}.`);
      }
      await remember(c, p.driveFolderId, f.name, f.id);
      return c.json(await status(c), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'delete',
      path: '/drive/folder',
      tags: ['Settings'],
      summary: "Go back to the app's own Invoices/<year> folder",
      responses: { 200: jsonOk(DriveStatus), ...errorResponses },
    }),
    async (c) => {
      await c.var.deps.db
        .update(businessProfile)
        .set({ driveFolderId: null, driveFolderName: null, driveYearFolders: {}, updatedAt: new Date() })
        .where(eq(businessProfile.id, 1));
      return c.json(await status(c), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'get',
      path: '/drive/picker',
      tags: ['Settings'],
      summary: 'What the web app needs to open the folder picker (a short-lived Drive token, or local folders in dev)',
      responses: { 200: jsonOk(PickerConfig), ...errorResponses },
    }),
    async (c) => {
      const picker = c.var.deps.folderPicker;
      if (!picker) throw unprocessable('picker_not_configured', 'Choosing a Drive folder is not configured.');
      if (picker.kind === 'dev') return c.json({ kind: 'dev' as const, folders: await picker.list() }, 200);
      const accessToken = await picker.accessToken().catch(() => {
        throw unprocessable('google_not_connected', 'Connect Google first.');
      });
      const { kind, apiKey, appId, clientId } = picker;
      return c.json({ kind, apiKey, appId, clientId, accessToken }, 200);
    },
  );
