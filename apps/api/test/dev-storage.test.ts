import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { devStorage } from '../src/transports/dev-storage.ts';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'dev-storage-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const pdf = new TextEncoder().encode('%PDF-1.7');

describe('devStorage', () => {
  it('stores under <root>/<year> by default', async () => {
    const s = devStorage(dir);
    const r = await s.put(2026, 'a.pdf', pdf);
    expect(r.ref).toBe(`file://${join(dir, 'Invoices', '2026', 'a.pdf')}`);
    expect(r.yearFolderId).toBeUndefined();
    expect(await readFile(join(dir, 'Invoices/2026/a.pdf'), 'utf8')).toBe('%PDF-1.7');
  });

  it('honours a custom root name', async () => {
    const r = await devStorage(dir, 'Books').put(2027, 'b.pdf', pdf);
    expect(r.ref).toContain(join('Books', '2027', 'b.pdf'));
  });

  it('stores in a chosen folder, reusing a known year folder', async () => {
    const s = devStorage(dir);
    const fresh = await s.put(2026, 'c.pdf', pdf, { folderId: 'SP', yearFolders: {} });
    expect(fresh.yearFolderId).toBe(join('SP', '2026'));
    const known = await s.put(2026, 'd.pdf', pdf, { folderId: 'SP', yearFolders: { '2026': 'Archive/2026' } });
    expect(known.yearFolderId).toBe('Archive/2026');
    expect(await readFile(join(dir, 'Archive/2026/d.pdf'), 'utf8')).toBe('%PDF-1.7');
  });

  it('never writes outside its directory, whatever folder id the browser sends', async () => {
    const s = devStorage(dir);
    for (const folderId of ['..', '../elsewhere', '/etc']) {
      await expect(s.put(2026, 'x.pdf', pdf, { folderId, yearFolders: { '2026': folderId } })).rejects.toThrow(/outside storage/);
    }
  });

  it('takes a bare file name only, and keeps the PDF readable by its owner alone', async () => {
    const s = devStorage(dir);
    for (const name of ['../x.pdf', 'sub/x.pdf']) await expect(s.put(2026, name, pdf)).rejects.toThrow(/Not a file name/);
    await s.put(2026, 'e.pdf', pdf);
    expect((await stat(join(dir, 'Invoices/2026/e.pdf'))).mode & 0o777).toBe(0o600);
  });

  it('describes folders like Drive does, and nothing outside its directory', async () => {
    await mkdir(join(dir, 'SP/2026'), { recursive: true });
    const s = devStorage(dir);
    expect(await s.folder('SP')).toEqual({ id: 'SP', name: 'SP', parents: ['root'] });
    expect(await s.folder('SP/2026')).toEqual({ id: 'SP/2026', name: '2026', parents: ['SP'] });
    expect(await s.folder('missing')).toBeNull();
    expect(await s.folder('..')).toBeNull();
    expect(await s.folder('')).toBeNull();
  });

  it('finds child folders by name', async () => {
    await mkdir(join(dir, 'SP/2026'), { recursive: true });
    const s = devStorage(dir);
    expect(await s.findChild('SP', '2026')).toBe('SP/2026');
    expect(await s.findChild('SP', '2027')).toBeNull();
    expect(await s.findChild('SP', '../..')).toBeNull();
  });

  it('lists folders two levels deep, sorted, for the development picker', async () => {
    for (const p of ['SP/2026/deep', 'SP/2025', 'Archive']) await mkdir(join(dir, p), { recursive: true });
    expect(await devStorage(dir).listFolders()).toEqual([
      { id: 'Archive', name: 'Archive' },
      { id: 'SP', name: 'SP' },
      { id: 'SP/2025', name: 'SP/2025' },
      { id: 'SP/2026', name: 'SP/2026' },
    ]);
  });

  it('lists nothing when the directory does not exist yet', async () => {
    expect(await devStorage(join(dir, 'nope')).listFolders()).toEqual([]);
  });
});
