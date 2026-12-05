// The outside world the black-box tests observe the app through. Nothing here reads the app's
// database, logs or code: only inboxes, the Drive folder, the public API (as an agent) and the scheduler call.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

export const APP = process.env.BLACKBOX_URL ?? 'http://localhost:8080';
/** A second copy of the app on an empty database: a new install. */
export const FRESH_APP = process.env.BLACKBOX_FRESH_URL ?? 'http://localhost:8081';
export const STATE = join(import.meta.dirname, '..', '.state');
export const OWNER = 'owner@example.com';
/** The accountant's two addresses in the test environment (set in Settings by the global setup). */
export const ACCOUNTANT = { office: 'office@accountant.test', bookkeeper: 'bookkeeper@accountant.test' };
/** Every mail the app sends lands here; sign-in links come from the local Supabase's own Mailpit. */
const APP_MAIL = 'http://127.0.0.1:54334/api/v1';
const SIGN_IN_MAIL = 'http://127.0.0.1:54324/api/v1';
const CRON_SECRET = 'blackbox-cron-secret';

// ---------- Inboxes (Mailpit catches every email) ----------

export type Mail = {
  id: string;
  subject: string;
  to: string[];
  cc: string[];
  text: string;
  html: string;
  attachments: { name: string; bytes: Buffer }[];
  at: number;
};

async function search(MAILPIT: string, query: string): Promise<{ ID: string; Subject: string; Created: string }[]> {
  const res = await fetch(`${MAILPIT}/search?query=${encodeURIComponent(query)}&limit=200`);
  return ((await res.json()) as { messages: { ID: string; Subject: string; Created: string }[] }).messages;
}

async function open(MAILPIT: string, id: string): Promise<Mail> {
  const m = (await (await fetch(`${MAILPIT}/message/${id}`)).json()) as {
    ID: string;
    Subject: string;
    Text: string;
    HTML: string;
    Date: string;
    To: { Address: string }[];
    Cc: { Address: string }[] | null;
    Attachments: { PartID: string; FileName: string }[];
  };
  const attachments = await Promise.all(
    m.Attachments.map(async (a) => ({
      name: a.FileName,
      bytes: Buffer.from(await (await fetch(`${MAILPIT}/message/${id}/part/${a.PartID}`)).arrayBuffer()),
    })),
  );
  return {
    id: m.ID,
    subject: m.Subject,
    text: m.Text,
    html: m.HTML,
    at: Date.parse(m.Date),
    to: m.To.map((x) => x.Address),
    cc: (m.Cc ?? []).map((x) => x.Address),
    attachments,
  };
}

function mailbox(MAILPIT: string) {
  const box = {
    /** All mails to `to` received since `since` whose subject contains `subject`, oldest first. */
    async all(to: string, subject: string, since: number): Promise<Mail[]> {
      const hits = (await search(MAILPIT, `to:"${to}"`)).filter((m) => m.Subject.includes(subject) && Date.parse(m.Created) >= since);
      return Promise.all(hits.reverse().map((m) => open(MAILPIT, m.ID)));
    },
    /** Waits (up to 15 s) for a mail to `to` with `subject` received since `since`. */
    async waitFor(to: string, subject: string, since: number): Promise<Mail> {
      for (let i = 0; i < 60; i++) {
        const [first] = await box.all(to, subject, since);
        if (first) return first;
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new Error(`No email to ${to} with "${subject}" arrived`);
    },
    /** Gives the app a moment, then returns how many such mails arrived. */
    async countAfterSettling(to: string, subject: string, since: number, ms = 2000): Promise<number> {
      await new Promise((r) => setTimeout(r, ms));
      return (await box.all(to, subject, since)).length;
    },
  };
  return box;
}

/** Every inbox the app sends to (accountant, the owner). */
export const inbox = mailbox(APP_MAIL);
/** Where the local sign-in links arrive. */
export const signInInbox = mailbox(SIGN_IN_MAIL);

/** Makes the mail server refuse every message (like an outage) until `restore()`. */
export const mailServer = {
  async refuseAll() {
    const res = await fetch(`${APP_MAIL}/chaos`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ Recipient: { ErrorCode: 451, Probability: 100 } }),
    });
    if (!res.ok) throw new Error(`could not break the mail server: ${res.status}`);
  },
  async restore() {
    await fetch(`${APP_MAIL}/chaos`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ Recipient: { ErrorCode: 451, Probability: 0 } }),
    });
  },
};

// ---------- Drive (in the test environment, a folder on disk) ----------

function driveFolder(root: string) {
  return {
    root,
    /** Every file in Drive, as paths like "Invoices/2026/invoice_acme-010-2026.pdf". */
    files(): string[] {
      const out: string[] = [];
      const walk = (dir: string) => {
        if (!existsSync(dir)) return;
        for (const e of readdirSync(dir, { withFileTypes: true })) {
          const p = join(dir, e.name);
          if (e.isDirectory()) walk(p);
          else out.push(relative(root, p));
        }
      };
      walk(root);
      return out.sort();
    },
    read: (path: string) => readFileSync(join(root, path)),
  };
}

export const drive = driveFolder(join(STATE, 'drive'));
/** The new install's Drive folder. */
export const freshDrive = driveFolder(join(STATE, 'drive-fresh'));

// ---------- An agent using the public API with its own token ----------

// Replies are whatever JSON the app sent; specs assert on its shape, so it is deliberately untyped.
// biome-ignore lint/suspicious/noExplicitAny: see above
export type ApiReply = { status: number; body: any };

export function agent(token = readFileSync(join(STATE, 'agent-token'), 'utf8').trim()) {
  const call = async (method: string, path: string, body?: unknown): Promise<ApiReply> => {
    const res = await fetch(`${APP}/api${path}`, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  return {
    call,
    get: (path: string) => call('GET', path),
    post: (path: string, body?: unknown) => call('POST', path, body),
    patch: (path: string, body?: unknown) => call('PATCH', path, body),
    del: (path: string) => call('DELETE', path),
    async clientId(key: string): Promise<string> {
      const { body } = await call('GET', '/clients');
      return body.clients.find((c: { key: string }) => c.key === key).id;
    },
    /** A draft as an agent would make it; returns the API's reply body. */
    async draft(opts: { client?: string; issueDate: string; lines?: { description: string; amount: string }[]; currency?: string }) {
      const res = await call('POST', '/invoices', {
        clientId: await this.clientId(opts.client ?? 'acme'),
        issueDate: opts.issueDate,
        ...(opts.currency ? { currency: opts.currency } : {}),
        lines: opts.lines ?? [{ description: 'Software engineering and consulting services', amount: '10,000.00' }],
      });
      if (res.status !== 201 && res.status !== 200) throw new Error(`draft failed: ${res.status} ${JSON.stringify(res.body)}`);
      return res.body;
    },
  };
}

// ---------- The scheduler (Cloud Scheduler's hourly call), with the test environment's clock ----------

export async function runScheduler(at: string, secret: string | null = CRON_SECRET): Promise<number> {
  const res = await fetch(`${APP}/api/cron/run`, {
    method: 'POST',
    headers: { ...(secret ? { 'X-Cron-Secret': secret } : {}), 'X-Cron-Now': at },
  });
  return res.status;
}
