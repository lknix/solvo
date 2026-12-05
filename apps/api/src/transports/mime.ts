// Minimal RFC 5322 / MIME builder for the Gmail API (users.messages.send takes the raw message).
import { randomBytes } from 'node:crypto';
import type { Attachment } from './types.ts';

export type MimeMessage = { from: string; to: string; cc?: string; subject: string; text: string; attachments: Attachment[] };

const wrap76 = (b64: string) => b64.replace(/.{1,76}/g, '$&\r\n').trimEnd();
const b64 = (data: string | Uint8Array) => Buffer.from(data as Uint8Array).toString('base64');
const encodeHeader = (v: string) => (/^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v, 'utf8').toString('base64')}?=`);

export function buildMime(m: MimeMessage): string {
  const boundary = `inv_${randomBytes(12).toString('hex')}`;
  const headers = [
    `From: ${m.from}`,
    `To: ${m.to}`,
    ...(m.cc ? [`Cc: ${m.cc}`] : []),
    `Subject: ${encodeHeader(m.subject)}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
  ];
  const parts = [
    [
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      wrap76(Buffer.from(m.text, 'utf8').toString('base64')),
    ].join('\r\n'),
    ...m.attachments.map((a) =>
      [
        `--${boundary}`,
        `Content-Type: ${a.contentType ?? 'application/octet-stream'}; name="${a.filename}"`,
        `Content-Disposition: attachment; filename="${a.filename}"`,
        'Content-Transfer-Encoding: base64',
        '',
        wrap76(b64(a.content)),
      ].join('\r\n'),
    ),
  ];
  return `${headers.join('\r\n')}\r\n\r\n${parts.join('\r\n')}\r\n--${boundary}--\r\n`;
}

export const toBase64Url = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
