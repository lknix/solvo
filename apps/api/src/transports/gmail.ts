import { buildMime, toBase64Url } from './mime.ts';
import type { MailTransport } from './types.ts';

/** Sends as the owner through the Gmail API (scope gmail.send), so mail shows up in their Sent folder. */
export function gmailMail(opts: { from: string; getAccessToken: () => Promise<string>; fetchFn?: typeof fetch }): MailTransport {
  const fetchFn = opts.fetchFn ?? fetch;
  return {
    async send(m) {
      const raw = toBase64Url(buildMime({ from: opts.from, ...m }));
      const res = await fetchFn('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST',
        headers: { Authorization: `Bearer ${await opts.getAccessToken()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ raw }),
        signal: AbortSignal.timeout(60_000), // well under the 5-minute approval claim
      });
      if (!res.ok) throw new Error(`Gmail send failed: ${res.status} ${await res.text()}`);
      const { id } = (await res.json()) as { id: string };
      return { messageId: id };
    },
  };
}
