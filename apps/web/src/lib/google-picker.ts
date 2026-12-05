// Google's Picker: the owner browses their whole Drive in Google's own UI; whatever folder they pick becomes
// visible to the app (drive.file), nothing else does. Loaded on demand from apis.google.com.

export type GooglePickerConfig = { apiKey: string; appId: string; accessToken: string };

type PickerData = { action: string; docs?: { id: string; name: string }[] };
type Builder = {
  addView(v: unknown): Builder;
  setOAuthToken(t: string): Builder;
  setDeveloperKey(k: string): Builder;
  setAppId(id: string): Builder;
  setTitle(t: string): Builder;
  setCallback(cb: (d: PickerData) => void): Builder;
  build(): { setVisible(v: boolean): void };
};
type DocsView = {
  setIncludeFolders(v: boolean): DocsView;
  setSelectFolderEnabled(v: boolean): DocsView;
  setMimeTypes(m: string): DocsView;
  setParent(id: string): DocsView;
};
declare global {
  interface Window {
    gapi?: { load(name: string, cb: () => void): void };
    google?: {
      picker: {
        PickerBuilder: new () => Builder;
        DocsView: new (viewId: string) => DocsView;
        ViewId: { FOLDERS: string };
        Action: { PICKED: string; CANCEL: string };
      };
    };
  }
}

let loading: Promise<void> | null = null;
function loadPicker(): Promise<void> {
  loading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://apis.google.com/js/api.js';
    s.onload = () => window.gapi!.load('picker', () => resolve());
    s.onerror = () => {
      loading = null;
      reject(new Error('Could not load the Google Picker'));
    };
    document.head.appendChild(s);
  });
  return loading;
}

/** Opens the Picker on folders; resolves with the picked folder's id, or null when cancelled. */
export async function pickDriveFolder(cfg: GooglePickerConfig, opts: { title: string; parentId?: string }): Promise<string | null> {
  await loadPicker();
  const p = window.google!.picker;
  const view = new p.DocsView(p.ViewId.FOLDERS)
    .setIncludeFolders(true)
    .setSelectFolderEnabled(true)
    .setMimeTypes('application/vnd.google-apps.folder');
  if (opts.parentId) view.setParent(opts.parentId);
  return new Promise((resolve) => {
    new p.PickerBuilder()
      .addView(view)
      .setOAuthToken(cfg.accessToken)
      .setDeveloperKey(cfg.apiKey)
      .setAppId(cfg.appId)
      .setTitle(opts.title)
      .setCallback((d) => {
        if (d.action === p.Action.PICKED) resolve(d.docs?.[0]?.id ?? null);
        else if (d.action === p.Action.CANCEL) resolve(null);
      })
      .build()
      .setVisible(true);
  });
}
