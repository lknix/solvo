import { devices, expect, test } from '@playwright/test';
import { createAcmeDraft } from './helpers.ts';

// Phones don't render PDFs inside an iframe, so the preview must draw the pages itself.
const { defaultBrowserType: _, ...pixel } = devices['Pixel 7'];
test.use({ ...pixel });

test('on a phone the invoice preview shows the PDF and follows edits', async ({ page }) => {
  await page.goto('/');
  const draft = await createAcmeDraft(page, '2026-10-23');
  await page.goto(`/invoices/${draft.id}`);

  const preview = page.getByTestId('pdf-preview');
  const firstPage = preview.getByRole('img', { name: /Page 1/ });
  await expect(firstPage).toBeVisible();
  await expect(firstPage).toHaveAccessibleName(/USD 10,000\.00/);
  await expect(firstPage).toHaveAccessibleName(/DRAFT|\(draft\)/i);
  expect(await inkedPixels(firstPage), 'the page is actually drawn').toBeGreaterThan(1000);
  const box = (await firstPage.boundingBox())!;
  expect(box.width, 'fits the phone screen').toBeLessThanOrEqual(page.viewportSize()!.width);

  await page.getByRole('button', { name: '+ Add line' }).click();
  await page.getByLabel('New line description').fill('Annual bonus');
  await page.getByLabel('New line amount').fill('5,000');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(preview.getByRole('img', { name: /Page 1/ })).toHaveAccessibleName(/USD 15,000\.00/);
  await expect(preview.getByRole('img', { name: /Page 1/ })).toHaveAccessibleName(/Annual bonus/);

  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download PDF' }).click();
  const file = await (await download).createReadStream();
  const head = await new Promise<string>((ok) => file.once('data', (b) => ok(b.toString('latin1', 0, 5))));
  expect(head, 'a real PDF downloads').toBe('%PDF-');
});

/** Counts non-white pixels on the rendered page canvas. */
function inkedPixels(canvas: import('@playwright/test').Locator) {
  return canvas.evaluate((el: HTMLCanvasElement) => {
    const { data } = el.getContext('2d')!.getImageData(0, 0, el.width, el.height);
    let n = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i]! < 200 || data[i + 1]! < 200 || data[i + 2]! < 200) n++;
    return n;
  });
}
