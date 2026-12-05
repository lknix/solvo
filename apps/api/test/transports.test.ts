import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { devMail } from '../src/transports/dev-mail.ts';
import { devStorage } from '../src/transports/dev-storage.ts';
import { driveStorage } from '../src/transports/drive.ts';
import { gmailMail } from '../src/transports/gmail.ts';

describe('devStorage', () => {
  it('writes the PDF under <dir>/Invoices/<year>/ (like Drive) and returns a file:// ref', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'inv-store-'));
    const { ref } = await devStorage(dir).put(2026, 'invoice_acme-010-2026.pdf', new TextEncoder().encode('%PDF-x'));
    expect(ref).toBe(`file://${dir}/Invoices/2026/invoice_acme-010-2026.pdf`);
    expect(readFileSync(join(dir, 'Invoices', '2026', 'invoice_acme-010-2026.pdf'), 'utf8')).toBe('%PDF-x');
  });
});

describe('gmailMail', () => {
  it('posts a base64url raw message with a bearer token and returns the Gmail id', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ id: 'gm-123' }), { status: 200 });
    }) as unknown as typeof fetch;
    const mail = gmailMail({ from: 'owner@example.com', getAccessToken: async () => 'tok', fetchFn });
    const res = await mail.send({ to: 'a@b.c', subject: 'S', text: 'T', attachments: [] });
    expect(res.messageId).toBe('gm-123');
    expect(calls[0]!.url).toBe('https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    const raw = JSON.parse(calls[0]!.init.body as string).raw as string;
    expect(Buffer.from(raw, 'base64url').toString()).toContain('To: a@b.c');
  });

  it('throws on a Gmail error', async () => {
    const fetchFn = (async () => new Response('quota', { status: 429 })) as unknown as typeof fetch;
    const mail = gmailMail({ from: 'x@y.z', getAccessToken: async () => 'tok', fetchFn });
    await expect(mail.send({ to: 'a@b.c', subject: 'S', text: 'T', attachments: [] })).rejects.toThrow(/Gmail send failed: 429/);
  });
});

// Talks to the local Mailpit started by `supabase start`.
describe.runIf(process.env.MAILPIT !== '0')('devMail (Mailpit)', () => {
  it('delivers to Mailpit with the attachment', async () => {
    const subject = `test ${Date.now()}`;
    await devMail({ host: '127.0.0.1', port: 54325, from: 'owner@example.com' }).send({
      to: 'racunovodja@example.si',
      subject,
      text: 'hello',
      attachments: [{ filename: 'a.pdf', content: new TextEncoder().encode('%PDF-x'), contentType: 'application/pdf' }],
    });
    const search = await (await fetch(`http://127.0.0.1:54324/api/v1/search?query=${encodeURIComponent(`subject:"${subject}"`)}`)).json();
    expect(search.messages).toHaveLength(1);
    expect(search.messages[0].Attachments).toBe(1);
  });
});

describe('driveStorage', () => {
  it('creates Invoices/<year> once, then uploads into it', async () => {
    const calls: string[] = [];
    let folders = 0;
    const known = new Map<string, string>();
    const fetchFn = (async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${url.split('?')[0]}`);
      if (method === 'GET') {
        const q = decodeURIComponent(new URL(url).searchParams.get('q')!);
        const name = /name = '([^']+)'/.exec(q)![1]!;
        const id = known.get(name);
        return new Response(JSON.stringify({ files: id ? [{ id }] : [] }));
      }
      if (url.includes('/upload/')) return new Response(JSON.stringify({ id: 'file1', webViewLink: 'https://drive/file1' }));
      const { name } = JSON.parse(init!.body as string);
      known.set(name, `folder${++folders}`);
      return new Response(JSON.stringify({ id: known.get(name) }));
    }) as unknown as typeof fetch;
    const store = driveStorage({ getAccessToken: async () => 'tok', fetchFn });
    expect((await store.put(2026, 'a.pdf', new Uint8Array([1]))).ref).toBe('https://drive/file1');
    await store.put(2026, 'b.pdf', new Uint8Array([1]));
    expect(folders).toBe(2); // "Invoices" and "2026", created once
    expect(calls.filter((c) => c.startsWith('POST https://www.googleapis.com/upload'))).toHaveLength(2);
  });
});

describe('driveStorage in a chosen folder', () => {
  /** Drive over fetch: `folders` maps id → {name, parent}; records what was created and where files went. */
  function fakeDriveFetch(folders: Record<string, { name: string; parent: string; mimeType?: string }>) {
    const uploads: string[] = [];
    const fetchFn = (async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      const u = new URL(url);
      if (method === 'GET' && u.pathname === '/drive/v3/files') {
        const q = u.searchParams.get('q')!;
        const name = /name = '([^']+)'/.exec(q)![1];
        const parent = /'([^']+)' in parents/.exec(q)?.[1];
        const hit = Object.entries(folders).find(([, f]) => f.name === name && f.parent === parent);
        return new Response(JSON.stringify({ files: hit ? [{ id: hit[0] }] : [] }));
      }
      if (method === 'GET') {
        const f = folders[decodeURIComponent(u.pathname.split('/').pop()!)];
        if (!f) return new Response('{}', { status: 404 });
        const id = u.pathname.split('/').pop();
        return new Response(
          JSON.stringify({ id, name: f.name, parents: [f.parent], mimeType: f.mimeType ?? 'application/vnd.google-apps.folder' }),
        );
      }
      if (url.includes('/upload/')) {
        uploads.push(JSON.parse(/\{"name".*?\}(?=\r\n)/.exec(Buffer.from(init!.body as Buffer).toString())![0]).parents[0]);
        return new Response(JSON.stringify({ id: 'file1', webViewLink: 'https://drive/file1' }));
      }
      const { name, parents } = JSON.parse(init!.body as string);
      const id = `created-${name}`;
      folders[id] = { name, parent: parents[0] };
      return new Response(JSON.stringify({ id }));
    }) as unknown as typeof fetch;
    return { fetchFn, uploads, folders };
  }

  it('uploads into a known year folder, else the visible one, else a new one inside the chosen folder', async () => {
    const d = fakeDriveFetch({ sp: { name: 'SP', parent: 'root' }, y2026: { name: '2026', parent: 'sp' } });
    const store = driveStorage({ getAccessToken: async () => 'tok', fetchFn: d.fetchFn });
    expect((await store.put(2026, 'a.pdf', new Uint8Array([1]), { folderId: 'sp', yearFolders: { '2026': 'known' } })).yearFolderId).toBe(
      'known',
    );
    expect((await store.put(2026, 'b.pdf', new Uint8Array([1]), { folderId: 'sp', yearFolders: {} })).yearFolderId).toBe('y2026');
    expect((await store.put(2027, 'c.pdf', new Uint8Array([1]), { folderId: 'sp', yearFolders: {} })).yearFolderId).toBe('created-2027');
    expect(d.folders['created-2027']).toEqual({ name: '2027', parent: 'sp' });
    expect(d.uploads).toEqual(['known', 'y2026', 'created-2027']);
  });

  it('describes a visible folder; hidden or non-folder files are null', async () => {
    const d = fakeDriveFetch({ sp: { name: 'SP', parent: 'root' }, doc: { name: 'x', parent: 'sp', mimeType: 'application/pdf' } });
    const store = driveStorage({ getAccessToken: async () => 'tok', fetchFn: d.fetchFn });
    expect(await store.folder('sp')).toEqual({ id: 'sp', name: 'SP', parents: ['root'] });
    expect(await store.folder('hidden')).toBeNull();
    expect(await store.folder('doc')).toBeNull();
  });
});
