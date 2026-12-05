import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { renderInvoicePdf } from '../src/render.ts';
import { sample009 } from './sample.ts';

// -raw keeps rotated text (the watermark); whitespace is collapsed so wrapped lines still match.
function pdfText(bytes: Uint8Array): string {
  const file = join(mkdtempSync(join(tmpdir(), 'invdoc-')), 'out.pdf');
  writeFileSync(file, bytes);
  return execFileSync('pdftotext', ['-raw', file, '-'], { encoding: 'utf8' }).replace(/\s+/g, ' ');
}

function pageCount(bytes: Uint8Array): number {
  const file = join(mkdtempSync(join(tmpdir(), 'invdoc-')), 'out.pdf');
  writeFileSync(file, bytes);
  return Number(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [file], { encoding: 'utf8' }))![1]);
}

describe('renderInvoicePdf', () => {
  it('reads the fonts from INVOICE_FONTS_DIR when set (the production image)', async () => {
    vi.stubEnv('INVOICE_FONTS_DIR', fileURLToPath(new URL('../fonts', import.meta.url)));
    try {
      expect(pdfText(await renderInvoicePdf(sample009))).toContain('Invoice #009-2026');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('reproduces the content of invoice 009-2026', async () => {
    const bytes = await renderInvoicePdf(sample009);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    const text = pdfText(bytes);
    for (const needle of [
      'Invoice #009-2026',
      'Programiranje in svetovanje, Ana Novak s.p.',
      'Acme, Inc.',
      'San Francisco, CA 94105',
      'Completed: 2026/09/30',
      'Due date: 2026/10/05',
      'Software engineering and consulting services',
      'TOTAL USD 10,000.00',
      'Routing number: 021000021',
      'equals 8,806.69 EUR',
      'BIC: EXMPUS33',
      'VAT ID: SI12345678',
    ]) {
      expect(text, needle).toContain(needle);
    }
    expect(pageCount(bytes)).toBe(1);
  });

  it('marks drafts with a provisional number and DRAFT watermark', async () => {
    const bytes = await renderInvoicePdf({ ...sample009, number: '010-2026', provisional: true });
    const text = pdfText(bytes);
    expect(text).toContain('Invoice #010-2026 (draft)');
    expect(text).toContain('DRAFT');
  });

  it('renders several line items with their own amounts', async () => {
    const bytes = await renderInvoicePdf({
      ...sample009,
      lines: [
        { description: 'Software engineering and consulting services', amount: '10,000.00' },
        { description: 'Annual bonus', amount: '5,000.00' },
      ],
      total: '15,000.00',
    });
    const text = pdfText(bytes);
    expect(text).toContain('2. Annual bonus 5,000.00');
    expect(text).toContain('TOTAL USD 15,000.00');
  });
});
