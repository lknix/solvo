import { describe, expect, it } from 'vitest';
import { buildMime, toBase64Url } from '../src/transports/mime.ts';

describe('buildMime', () => {
  const pdf = new TextEncoder().encode('%PDF-1.4 fake');
  const raw = buildMime({
    from: 'owner@example.com',
    to: 'racunovodja@example.si',
    cc: 'owner@example.com',
    subject: 'Invoice 010-2026 – Ana Novak s.p.',
    text: 'Hello\nčšž',
    attachments: [{ filename: 'invoice_acme-010-2026.pdf', content: pdf, contentType: 'application/pdf' }],
  });

  it('builds a multipart/mixed message with headers', () => {
    expect(raw).toMatch(/^From: owner@example\.com\r\n/);
    expect(raw).toContain('To: racunovodja@example.si\r\n');
    expect(raw).toContain('Cc: owner@example.com\r\n');
    expect(raw).toContain('MIME-Version: 1.0\r\n');
    expect(raw).toMatch(/Content-Type: multipart\/mixed; boundary="([^"]+)"/);
  });

  it('encodes a non-ASCII subject as RFC 2047', () => {
    expect(raw).toMatch(/Subject: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=\r\n/);
    const b64 = /Subject: =\?UTF-8\?B\?([^?]+)\?=/.exec(raw)![1]!;
    expect(Buffer.from(b64, 'base64').toString('utf8')).toBe('Invoice 010-2026 – Ana Novak s.p.');
  });

  it('attaches the PDF base64-encoded with its filename', () => {
    expect(raw).toContain('Content-Type: application/pdf; name="invoice_acme-010-2026.pdf"');
    expect(raw).toContain('Content-Disposition: attachment; filename="invoice_acme-010-2026.pdf"');
    expect(raw).toContain(Buffer.from(pdf).toString('base64'));
  });

  it('encodes the UTF-8 body as base64', () => {
    expect(raw).toContain(Buffer.from('Hello\nčšž', 'utf8').toString('base64'));
  });

  it('toBase64Url produces URL-safe base64 without padding', () => {
    const enc = toBase64Url('a?>~');
    expect(enc).not.toMatch(/[+/=]/);
    expect(Buffer.from(enc, 'base64url').toString()).toBe('a?>~');
  });
});
