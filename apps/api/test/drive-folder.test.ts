import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { businessProfile, clients, invoices } from '../src/db/schema.ts';
import type { Storage } from '../src/transports/types.ts';
import { agentHeaders, closeDb, db, makeApp, resetDb, webHeaders } from './helpers.ts';

beforeEach(async () => {
  await resetDb();
  await db.update(businessProfile).set({ accountantEmail: 'racunovodja@example.si' });
});
afterAll(closeDb);

/** Drive as the app sees it with drive.file: only folders in `visible` exist for it. */
function fakeDrive(visible: Record<string, { name: string; parent: string }>) {
  const puts: { folder: string; filename: string }[] = [];
  let created = 0;
  const storage: Storage = {
    async put(year, filename, _bytes, place) {
      let folder = place?.yearFolders[String(year)];
      if (!folder && place) {
        folder = (await storage.findChild(place.folderId, String(year))) ?? `new-${++created}`;
        visible[folder] ??= { name: String(year), parent: place.folderId };
      }
      puts.push({ folder: folder ?? `Invoices/${year}`, filename });
      return { ref: `drive://${filename}`, yearFolderId: place ? folder : undefined };
    },
    async folder(id) {
      const f = visible[id];
      return f ? { id, name: f.name, parents: [f.parent] } : null;
    },
    async findChild(parentId, name) {
      return Object.entries(visible).find(([, f]) => f.parent === parentId && f.name === name)?.[0] ?? null;
    },
  };
  return { storage, puts };
}

const json = (body: unknown) => JSON.stringify(body);

async function approveNewDraft(app: ReturnType<typeof makeApp>['app']) {
  const [c] = await db.select().from(clients).where(eq(clients.key, 'acme'));
  const created = await app.request('/api/invoices', {
    method: 'POST',
    headers: await agentHeaders(),
    body: json({ clientId: c!.id, issueDate: '2026-10-30', lines: [{ description: 'Services', amount: '10000' }] }),
  });
  const { id } = await created.json();
  const [row] = await db.select().from(invoices).where(eq(invoices.id, id));
  const res = await app.request(`/api/invoices/${id}/approve`, {
    method: 'POST',
    headers: await webHeaders(),
    body: json({ expectedUpdatedAt: row!.updatedAt.toISOString() }),
  });
  expect(res.status, await res.clone().text()).toBe(200);
  return res.json();
}

const choose = async (app: ReturnType<typeof makeApp>['app'], path: string, id: string) =>
  app.request(`/api/drive/${path}`, { method: 'PUT', headers: await webHeaders(), body: json({ id }) });

describe('Drive folder', () => {
  it("defaults to the app's own Invoices/<year> folder", async () => {
    const drive = fakeDrive({});
    const { app } = makeApp({ storage: drive.storage });
    const status = await (await app.request('/api/drive/folder', { headers: await webHeaders() })).json();
    expect(status).toMatchObject({ folder: null, year: '2026', yearFolder: null, location: 'Invoices/2026' });
    await approveNewDraft(app);
    expect(drive.puts).toEqual([{ folder: 'Invoices/2026', filename: 'invoice_acme-010-2026.pdf' }]);
  });

  it('a chosen folder whose year folder is visible: the PDF goes straight into SP/2026', async () => {
    const drive = fakeDrive({ sp: { name: 'SP', parent: 'root' }, y2026: { name: '2026', parent: 'sp' } });
    const { app } = makeApp({ storage: drive.storage });
    const res = await choose(app, 'folder', 'sp');
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ folder: { id: 'sp', name: 'SP' }, yearFolder: { id: 'y2026' }, location: 'SP/2026' });
    await approveNewDraft(app);
    expect(drive.puts).toEqual([{ folder: 'y2026', filename: 'invoice_acme-010-2026.pdf' }]);
  });

  it('when the app cannot see the year folder it says so, and the year folder can be chosen', async () => {
    const drive = fakeDrive({ sp: { name: 'SP', parent: 'root' } });
    const { app } = makeApp({ storage: drive.storage });
    expect(await (await choose(app, 'folder', 'sp')).json()).toMatchObject({
      folder: { name: 'SP' },
      yearFolder: null,
      location: 'SP/2026',
    });

    // The owner picks the existing 2026 folder in the Picker, which makes it visible to the app
    drive.storage.folder = async (id) =>
      id === 'y2026' ? { id, name: '2026', parents: ['sp'] } : id === 'sp' ? { id, name: 'SP', parents: ['root'] } : null;
    const res = await choose(app, 'year-folder', 'y2026');
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ yearFolder: { id: 'y2026' } });
    await approveNewDraft(app);
    expect(drive.puts[0]!.folder).toBe('y2026');
  });

  it('creates a missing year folder once and remembers it', async () => {
    const drive = fakeDrive({ sp: { name: 'SP', parent: 'root' } });
    const { app } = makeApp({ storage: drive.storage });
    await choose(app, 'folder', 'sp');
    await approveNewDraft(app);
    await approveNewDraft(app);
    expect(drive.puts.map((p) => p.folder)).toEqual(['new-1', 'new-1']);
    const [p] = await db.select().from(businessProfile);
    expect(p!.driveYearFolders).toEqual({ '2026': 'new-1' });
  });

  it('refuses a year folder that is not inside the chosen folder, or not named like a year', async () => {
    const drive = fakeDrive({
      sp: { name: 'SP', parent: 'root' },
      other: { name: '2026', parent: 'elsewhere' },
      paid: { name: 'Paid', parent: 'sp' },
    });
    const { app } = makeApp({ storage: drive.storage });
    await choose(app, 'folder', 'sp');
    for (const id of ['other', 'paid']) {
      const res = await choose(app, 'year-folder', id);
      expect(res.status, id).toBe(422);
    }
  });

  it('refuses a year folder as the main folder (choose the folder that holds the years)', async () => {
    const drive = fakeDrive({ y2026: { name: '2026', parent: 'sp' } });
    const { app } = makeApp({ storage: drive.storage });
    const res = await choose(app, 'folder', 'y2026');
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe('year_folder_chosen');
  });

  it('refuses a folder the app cannot see (422) and keeps the previous choice', async () => {
    const drive = fakeDrive({ sp: { name: 'SP', parent: 'root' } });
    const { app } = makeApp({ storage: drive.storage });
    await choose(app, 'folder', 'sp');
    const res = await choose(app, 'folder', 'nope');
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe('folder_not_found');
    expect((await db.select().from(businessProfile))[0]!.driveFolderId).toBe('sp');
  });

  it('can go back to the default folder', async () => {
    const drive = fakeDrive({ sp: { name: 'SP', parent: 'root' } });
    const { app } = makeApp({ storage: drive.storage });
    await choose(app, 'folder', 'sp');
    const res = await app.request('/api/drive/folder', { method: 'DELETE', headers: await webHeaders() });
    expect(await res.json()).toMatchObject({ folder: null, location: 'Invoices/2026' });
  });

  it('only the web session can change the folder (403 for agents)', async () => {
    const { app } = makeApp({ storage: fakeDrive({ sp: { name: 'SP', parent: 'root' } }).storage });
    const res = await app.request('/api/drive/folder', { method: 'PUT', headers: await agentHeaders(), body: json({ id: 'sp' }) });
    expect(res.status).toBe(403);
  });

  it('hands the web app what it needs to open the picker', async () => {
    const google = makeApp({
      folderPicker: { kind: 'google', apiKey: 'key', appId: '123', clientId: 'cid', accessToken: async () => 'ya29.tok' },
    });
    expect(await (await google.app.request('/api/drive/picker', { headers: await webHeaders() })).json()).toEqual({
      kind: 'google',
      apiKey: 'key',
      appId: '123',
      clientId: 'cid',
      accessToken: 'ya29.tok',
    });
    const dev = makeApp({ folderPicker: { kind: 'dev', list: async () => [{ id: 'SP', name: 'SP' }] } });
    expect(await (await dev.app.request('/api/drive/picker', { headers: await webHeaders() })).json()).toEqual({
      kind: 'dev',
      folders: [{ id: 'SP', name: 'SP' }],
    });
    const agent = await dev.app.request('/api/drive/picker', { headers: await agentHeaders() });
    expect(agent.status).toBe(403);
  });
});
