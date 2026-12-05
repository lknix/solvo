import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import type { Storage } from './types.ts';

/**
 * Development storage on the local disk, laid out like Drive: <dir> is "My Drive", PDFs go to
 * <dir>/Invoices/<year>/<filename>, or <dir>/<place>/<year>/<filename> for a folder chosen in Settings.
 * Folder ids are paths relative to <dir> ("SP", "SP/2026").
 */
export function devStorage(dir: string, rootName = 'Invoices'): Storage & { listFolders(): Promise<{ id: string; name: string }[]> } {
  const root = resolve(dir);
  // ids come from the browser: keep them inside root
  const inside = (id: string) => {
    const path = resolve(root, id);
    return path === root || !path.startsWith(root + sep) ? null : path;
  };
  const isDir = async (path: string) => (await stat(path).catch(() => null))?.isDirectory() ?? false;

  return {
    async put(year, filename, bytes, place) {
      const folderId = place ? (place.yearFolders[String(year)] ?? join(place.folderId, String(year))) : join(rootName, String(year));
      const folder = inside(folderId);
      if (!folder) throw new Error(`Folder outside storage: ${folderId}`);
      if (basename(filename) !== filename) throw new Error(`Not a file name: ${filename}`);
      await mkdir(folder, { recursive: true, mode: 0o700 });
      const path = join(folder, filename);
      await writeFile(path, bytes, { mode: 0o600 }); // only the owner can read invoice PDFs
      return { ref: `file://${path}`, yearFolderId: place ? folderId : undefined };
    },

    async folder(id) {
      const path = inside(id);
      if (!path || !(await isDir(path))) return null;
      const parent = dirname(relative(root, path));
      return { id: relative(root, path), name: basename(path), parents: [parent === '.' ? 'root' : parent] };
    },

    async findChild(parentId, name) {
      const path = inside(join(parentId, name));
      return path && (await isDir(path)) ? relative(root, path) : null;
    },

    /** What the development folder picker offers: folders up to two levels deep. */
    async listFolders() {
      const out: { id: string; name: string }[] = [];
      const walk = async (rel: string, depth: number) => {
        const entries = await readdir(join(root, rel), { withFileTypes: true }).catch(() => []);
        for (const e of entries.filter((e) => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
          const id = rel ? `${rel}/${e.name}` : e.name;
          out.push({ id, name: id });
          if (depth < 2) await walk(id, depth + 1);
        }
      };
      await walk('', 1);
      return out;
    },
  };
}
