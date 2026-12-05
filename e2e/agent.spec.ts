import { expect, test } from '@playwright/test';
import { apiAs } from './helpers.ts';

// Runs the AGENTS.md recipes with a real API token, the way an agent would.
test('AGENTS.md recipes work with an API token, and approval is refused', async ({ page }) => {
  await page.goto('/');
  const { token } = await apiAs(page, 'POST', '/api/tokens', { name: 'recipe-check' });
  const inv = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`http://localhost:8787/api${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: await res.json() };
  };

  const { json: c } = await inv('GET', '/clients');
  const acme = c.clients.find((x: { key: string }) => x.key === 'acme');
  const { json: draft } = await inv('POST', '/invoices', {
    clientId: acme.id,
    issueDate: '2026-10-23',
    lines: [{ description: 'Software engineering and consulting services', amount: '10,000.00' }],
  });

  const { json: drafts } = await inv('GET', '/invoices?status=draft');
  expect(drafts.invoices.some((i: { id: string }) => i.id === draft.id)).toBe(true);

  const { json: withBonus } = await inv('POST', `/invoices/${draft.id}/lines`, { description: 'Annual bonus', amount: '5,000.00' });
  expect(withBonus.total).toBe('15000.00');

  const { status: weekend, json: weekendErr } = await inv('PATCH', `/invoices/${draft.id}`, { exchangeDate: '2026-10-24' });
  expect(weekend).toBe(422);
  expect(weekendErr.error.code).toBe('no_ecb_rate');

  const { json: rate } = await inv('GET', '/rates?currency=USD&date=2026-10-23');
  expect(rate.ecbRate).toBe(draft.rate.ecbRate);

  const { status: approve } = await inv('POST', `/invoices/${draft.id}/approve`);
  expect(approve).toBe(403);

  await page.goto(`/invoices/${draft.id}`);
  await expect(page.getByTestId('event-log')).toContainText('agent recipe-check');
});

test('cron run before the ECB publishes creates nothing', async ({ page }) => {
  await page.goto('/');
  const { schedules } = await apiAs(page, 'GET', '/api/schedules');
  const next: string = schedules[0].nextIssueDate; // always in the future, so the ECB has no rate for it yet
  const { execSync } = await import('node:child_process');
  const out = execSync('pnpm --silent --filter @invoices/api cron', {
    env: { ...process.env, CRON_NOW: `${next}T16:00:00Z` },
    encoding: 'utf8',
  });
  const result = JSON.parse(out.slice(out.indexOf('{')));
  expect(result.created).toEqual([]);
  expect(result.failed).toEqual([]);
  expect(result.skipped).toEqual([{ schedule: 'Acme monthly', period: next.slice(0, 7), reason: 'no_ecb_rate' }]);
});
