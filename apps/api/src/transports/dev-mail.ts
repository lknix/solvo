import nodemailer from 'nodemailer';
import type { MailTransport } from './types.ts';

/** Development mail: SMTP into the local Mailpit (http://127.0.0.1:54324). Nothing leaves the laptop. */
export function devMail(opts: { host: string; port: number; from: string }): MailTransport {
  const transport = nodemailer.createTransport({ host: opts.host, port: opts.port, secure: false, ignoreTLS: true });
  return {
    async send(m) {
      const info = await transport.sendMail({
        from: opts.from,
        to: m.to,
        cc: m.cc,
        subject: m.subject,
        text: m.text,
        attachments: m.attachments.map((a) => ({ filename: a.filename, content: Buffer.from(a.content), contentType: a.contentType })),
      });
      return { messageId: info.messageId };
    },
  };
}
