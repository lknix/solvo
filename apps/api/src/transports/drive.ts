import type { Storage } from './types.ts';

const FOLDER = 'application/vnd.google-apps.folder';
const API = 'https://www.googleapis.com/drive/v3/files';

/**
 * Stores PDFs in Drive: under the folder chosen in Settings (<folder>/<year>/), else "Invoices/<year>/".
 * With the drive.file scope the app only sees what it created or what the owner picked in the Google Picker,
 * so a year folder it can't see is never assumed missing by the caller (see Settings → Drive folder).
 */
export function driveStorage(opts: { getAccessToken: () => Promise<string>; root?: string; fetchFn?: typeof fetch }): Storage {
  const fetchFn = opts.fetchFn ?? fetch;
  const rootName = opts.root ?? 'Invoices';
  const auth = async () => ({ Authorization: `Bearer ${await opts.getAccessToken()}` });
  const timeout = () => AbortSignal.timeout(60_000); // well under the 5-minute approval claim

  async function findFolder(name: string, parent: string | null): Promise<string | null> {
    const q = [
      `name = '${name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`,
      `mimeType = '${FOLDER}'`,
      'trashed = false',
      parent ? `'${parent}' in parents` : null,
    ]
      .filter(Boolean)
      .join(' and ');
    const list = await fetchFn(`${API}?q=${encodeURIComponent(q)}&fields=files(id)`, { headers: await auth(), signal: timeout() });
    if (!list.ok) throw new Error(`Drive list failed: ${list.status} ${await list.text()}`);
    return ((await list.json()) as { files: { id: string }[] }).files[0]?.id ?? null;
  }

  async function createFolder(name: string, parent: string | null): Promise<string> {
    const created = await fetchFn(`${API}?fields=id`, {
      method: 'POST',
      headers: { ...(await auth()), 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: FOLDER, ...(parent ? { parents: [parent] } : {}) }),
      signal: timeout(),
    });
    if (!created.ok) throw new Error(`Drive folder create failed: ${created.status} ${await created.text()}`);
    return ((await created.json()) as { id: string }).id;
  }

  const findOrCreate = async (name: string, parent: string | null) =>
    (await findFolder(name, parent)) ?? (await createFolder(name, parent));

  return {
    async put(year, filename, bytes, place) {
      let folder: string;
      let yearFolderId: string | undefined;
      if (place) {
        folder = place.yearFolders[String(year)] ?? (await findOrCreate(String(year), place.folderId));
        yearFolderId = folder;
      } else {
        folder = await findOrCreate(String(year), await findOrCreate(rootName, null));
      }
      const boundary = `inv${Date.now()}`;
      const meta = JSON.stringify({ name: filename, parents: [folder], mimeType: 'application/pdf' });
      const body = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: application/pdf\r\n\r\n`,
        ),
        Buffer.from(bytes),
        Buffer.from(`\r\n--${boundary}--`),
      ]);
      const res = await fetchFn('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink', {
        method: 'POST',
        headers: { ...(await auth()), 'Content-Type': `multipart/related; boundary=${boundary}` },
        body,
        signal: timeout(),
      });
      if (!res.ok) throw new Error(`Drive upload failed: ${res.status} ${await res.text()}`);
      const file = (await res.json()) as { id: string; webViewLink: string };
      return { ref: file.webViewLink ?? `drive://${file.id}`, yearFolderId };
    },

    async folder(id) {
      const res = await fetchFn(`${API}/${encodeURIComponent(id)}?fields=id,name,mimeType,parents,trashed`, {
        headers: await auth(),
        signal: timeout(),
      });
      if (res.status === 404 || res.status === 403) return null; // not visible to the app
      if (!res.ok) throw new Error(`Drive get failed: ${res.status} ${await res.text()}`);
      const f = (await res.json()) as { id: string; name: string; mimeType: string; parents?: string[]; trashed?: boolean };
      if (f.mimeType !== FOLDER || f.trashed) return null;
      return { id: f.id, name: f.name, parents: f.parents ?? [] };
    },

    findChild: (parentId, name) => findFolder(name, parentId),
  };
}
