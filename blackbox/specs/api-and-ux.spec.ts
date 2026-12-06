import { expect, test } from '@playwright/test';
import { marker } from '../support/screen.ts';
import { APP, agent } from '../support/world.ts';

const DAY = '2026-10-30';

// ---------- API ----------

test('API-1 the API description is public and complete enough to work with @once', async () => {
  const res = await fetch(`${APP}/api/openapi.json`);
  expect(res.status).toBe(200);
  const spec = await res.json();
  for (const path of ['/api/invoices', '/api/invoices/{id}', '/api/invoices/{id}/lines', '/api/clients', '/api/schedules', '/api/rates']) {
    expect(Object.keys(spec.paths), path).toContain(path);
  }
});

test('API-2 every agent write returns the invoice with total, EUR total, rate and provisional number @once', async () => {
  const a = agent();
  const d = await a.draft({ issueDate: DAY, lines: [{ description: marker('API-2'), amount: '100' }] });
  const replies = [
    d,
    (await a.post(`/invoices/${d.id}/lines`, { description: 'extra', amount: '50' })).body,
    (await a.patch(`/invoices/${d.id}`, { issueDate: '2026-10-29' })).body,
  ];
  for (const r of replies) {
    expect(r).toMatchObject({ id: d.id, status: 'draft' });
    for (const field of ['total', 'eurTotal', 'provisionalNumber']) expect(r[field], field).toBeTruthy();
    expect(r.rate?.ecbRate).toBeTruthy();
  }
});

test("API-3 what an agent does shows on the review screen with the token's name", async ({ page }) => {
  const d = await agent().draft({ issueDate: DAY, lines: [{ description: marker('API-3'), amount: '100' }] });
  await agent().post(`/invoices/${d.id}/lines`, { description: 'from the agent', amount: '1' });
  await page.goto(`/invoices/${d.id}`);
  const log = page.getByRole('list').filter({ hasText: 'Created' });
  await expect(log).toContainText(/Created · agent blackbox-agent/);
  await expect(log).toContainText(/Line added · agent blackbox-agent/);
});

test('API-4 errors are a code and a readable message, never internals @once', async () => {
  const a = agent();
  const bad = [
    await a.get('/invoices/00000000-0000-0000-0000-000000000000'),
    await a.get('/invoices/not-an-id'),
    await a.post('/invoices', { nonsense: true }),
    await a.call('POST', '/invoices', undefined),
    await a.get('/no-such-thing'),
  ];
  for (const res of bad) {
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.body?.error?.code, JSON.stringify(res.body)).toMatch(/^[a-z_]+$/);
    expect(res.body.error.message).toMatch(/\w{3,}/);
    expect(JSON.stringify(res.body)).not.toMatch(/ at \S+:\d+|node_modules|SELECT |relation "|postgres|stack/i);
  }
});

// ---------- UX ----------

const PAGES = ['/', '/invoices/new', '/schedules', '/clients', '/settings'];

test('UX-1 every page fits the phone screen: no sideways scrolling, every menu item reachable @phone', async ({ page }) => {
  const d = await agent().draft({ issueDate: DAY, lines: [{ description: marker('UX-1'), amount: '100' }] });
  for (const path of [...PAGES, `/invoices/${d.id}`]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, `${path} scrolls sideways by ${overflow}px`).toBeLessThanOrEqual(0);
    for (const item of ['Invoices', 'Schedules', 'Clients', 'Settings']) {
      const link = page.getByRole('navigation').getByRole('link', { name: item });
      await expect(link, `${path}: menu "${item}"`).toBeInViewport({ ratio: 0.99 }); // sub-pixel rounding
    }
  }
  // nothing cut off: on a phone a line's description gets most of the width, not a sliver beside the amount
  const { width } = page.viewportSize()!;
  if (width < 640) {
    await page.goto(`/invoices/${d.id}`);
    const field = (await page.getByLabel('Description for line 1').boundingBox())!;
    expect(field.width, 'line description width').toBeGreaterThan(width * 0.6);
  }
});

test('UX-2 light and dark mode are both readable', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const contrast = () =>
    page.evaluate(() => {
      const lum = (rgb: string) => {
        const [r, g, b] = rgb
          .match(/\d+(\.\d+)?/g)!
          .slice(0, 3)
          .map(Number)
          .map((v) => {
            const c = v / 255;
            return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          });
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      };
      const h = document.querySelector('h1')!;
      let bgEl: Element | null = h;
      let bg = 'rgba(0, 0, 0, 0)';
      while (bgEl && /rgba\(0, 0, 0, 0\)|transparent/.test(bg)) {
        bg = getComputedStyle(bgEl).backgroundColor;
        bgEl = bgEl.parentElement;
      }
      const [a, b] = [lum(getComputedStyle(h).color), lum(bg)].sort((x, y) => y - x);
      return (a! + 0.05) / (b! + 0.05);
    });
  const light = await contrast();
  await page.getByRole('button', { name: 'Toggle dark mode' }).click();
  const dark = await contrast();
  expect(light, 'light mode contrast').toBeGreaterThanOrEqual(4.5);
  expect(dark, 'dark mode contrast').toBeGreaterThanOrEqual(4.5);
  await page.getByRole('button', { name: 'Toggle dark mode' }).click();
});

test('UX-3 errors shown to the owner say what happened in plain words @phone', async ({ page }) => {
  const d = await agent().draft({ issueDate: DAY, lines: [{ description: marker('UX-3'), amount: '100' }] });
  await page.goto(`/invoices/${d.id}`);
  await page.getByRole('textbox', { name: 'Exchange rate date', exact: true }).fill('2026-10-31');
  await page.getByRole('textbox', { name: 'Exchange rate date', exact: true }).blur();
  const alerts = page.getByRole('alert');
  await expect(alerts.first()).toBeVisible();
  for (const text of await alerts.allTextContents()) {
    expect(text).not.toMatch(/undefined|null|\[object|Error:|TypeError|fetch|import|module|\bat \w+ \(|^\d{3}$/);
  }
});

test('UX-4 reloading any page keeps you where you were', async ({ page }) => {
  const d = await agent().draft({ issueDate: DAY, lines: [{ description: marker('UX-4'), amount: '100' }] });
  for (const path of [...PAGES, `/invoices/${d.id}`]) {
    await page.goto(path);
    const heading = await page.getByRole('heading', { level: 1 }).textContent();
    await page.reload();
    await expect(page).toHaveURL(new RegExp(`${path.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}$`));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading!);
  }
});

test('UX-5 the invoice list is usable within 3 seconds on a phone @phone', async ({ page }) => {
  const start = Date.now();
  await page.goto('/');
  await expect(page.getByRole('table')).toBeVisible({ timeout: 3_000 });
  expect(Date.now() - start).toBeLessThan(3_000);
});

test('UX-6 the privacy page names the operator and their contact, with nothing left unfilled @once', async ({ page }) => {
  await page.goto('/privacy.html');
  await expect(page.getByRole('heading', { name: 'Privacy' })).toBeVisible();
  const text = (await page.locator('body').textContent()) ?? '';
  expect(text).toContain('Ana Novak s.p.');
  expect(text).toContain('Trubarjeva 1, 1000 Ljubljana, Slovenia');
  await expect(page.getByRole('link', { name: 'owner@example.com' }).first()).toHaveAttribute('href', 'mailto:owner@example.com');
  expect(await page.content()).not.toContain('%VITE_');
});

test('UX-7 the tab and home-screen icons are the Solvo icon, and the logo leads home @once', async ({ page, request }) => {
  await page.goto('/settings');
  for (const [rel, type] of [
    ['icon', 'image/svg+xml'],
    ['apple-touch-icon', 'image/png'],
  ]) {
    const href = await page.locator(`link[rel="${rel}"]`).getAttribute('href');
    const res = await request.get(new URL(href!, page.url()).href);
    expect(res.status(), rel).toBe(200);
    expect(res.headers()['content-type'], rel).toBe(type);
  }
  const logo = page.getByRole('link', { name: 'Solvo' });
  await expect(logo.locator('img')).toHaveJSProperty('complete', true);
  expect(await logo.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await logo.click();
  await expect(page).toHaveURL(/\/$/);
});
