export type Attachment = { filename: string; content: Uint8Array; contentType?: string };
type OutgoingMail = { to: string; cc?: string; subject: string; text: string; attachments: Attachment[] };

export interface MailTransport {
  send(mail: OutgoingMail): Promise<{ messageId: string }>;
}

/** A folder chosen in Settings, and the year folders already known inside it. */
type Place = { folderId: string; yearFolders: Record<string, string> };
type FolderInfo = { id: string; name: string; parents: string[] };

export interface Storage {
  /**
   * Store an issued invoice PDF; returns a reference to keep on the invoice. With a place, it goes to
   * <place>/<year>: a known year folder, else one found inside the place, else a new one (its id is returned).
   */
  put(year: number, filename: string, bytes: Uint8Array, place?: Place): Promise<{ ref: string; yearFolderId?: string }>;
  /** A folder the app can see (picked or created by it), or null. */
  folder(id: string): Promise<FolderInfo | null>;
  /** The id of a visible folder with this name directly inside the parent, or null. */
  findChild(parentId: string, name: string): Promise<string | null>;
}
