import { expect, type Page } from '@playwright/test';

const MAILPIT = 'http://127.0.0.1:54324/api/v1';

type MailSummary = { ID: string; Subject: string; To: { Address: string }[]; Created: string };

export async function latestMail(
  to: string,
  subjectIncludes: string,
  since: number,
): Promise<{ id: string; text: string; html: string; attachments: number }> {
  for (let i = 0; i < 40; i++) {
    const res = await fetch(`${MAILPIT}/search?query=${encodeURIComponent(`to:"${to}"`)}`);
    const { messages } = (await res.json()) as { messages: (MailSummary & { Attachments: number })[] };
    const hit = messages.find((m) => m.Subject.includes(subjectIncludes) && Date.parse(m.Created) >= since - 2000);
    if (hit) {
      const full = (await (await fetch(`${MAILPIT}/message/${hit.ID}`)).json()) as { Text: string; HTML: string; Attachments: unknown[] };
      return { id: hit.ID, text: full.Text, html: full.HTML, attachments: full.Attachments.length };
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`no mail to ${to} with "${subjectIncludes}"`);
}

/** Dev sign-in: request a magic link, read it from Mailpit, open it. */
export async function login(page: Page, email = 'owner@example.com') {
  const since = Date.now();
  await page.goto('/');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
  await expect(page.getByText('Check your inbox')).toBeVisible();
  const mail = await latestMail(email, '', since);
  const link = /href="([^"]+verify[^"]+)"/.exec(mail.html)?.[1]?.replaceAll('&amp;', '&');
  if (!link) throw new Error('no magic link in mail');
  await page.goto(link);
  await expect(page.getByRole('link', { name: 'Schedules' })).toBeVisible();
}

/** Call the API as the signed-in browser user (token from supabase-js storage). */
export async function apiAs(page: Page, method: string, path: string, body?: unknown) {
  const token = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => /^sb-.*-auth-token$/.test(k));
    return key ? (JSON.parse(localStorage.getItem(key)!) as { access_token: string }).access_token : null;
  });
  const res = await fetch(`http://localhost:8787${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = res.status === 204 ? null : await res.json();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(json)}`);
  return json;
}

export async function createAcmeDraft(page: Page, issueDate = '2026-10-23') {
  const { clients } = await apiAs(page, 'GET', '/api/clients');
  const acme = clients.find((c: { key: string }) => c.key === 'acme');
  return apiAs(page, 'POST', '/api/invoices', {
    clientId: acme.id,
    issueDate,
    lines: [{ description: 'Software engineering and consulting services', amount: '10,000.00' }],
  });
}
