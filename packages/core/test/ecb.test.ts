import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fetchEcbRate } from '../src/ecb.ts';
import { DomainError } from '../src/money.ts';

const fixture = readFileSync(new URL('./fixtures/ecb-usd-2026-09-30.json', import.meta.url), 'utf8');

function fakeFetch(status: number, body: string) {
  const calls: string[] = [];
  const fn = (async (url: string | URL) => {
    calls.push(String(url));
    return new Response(body, { status });
  }) as typeof fetch;
  return { fn, calls };
}

async function domainError(p: Promise<unknown>): Promise<DomainError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(DomainError);
    return e as DomainError;
  }
  throw new Error('expected a DomainError');
}

describe('fetchEcbRate', () => {
  it('parses the recorded 2026-09-30 response to 1.1355', async () => {
    const { fn, calls } = fakeFetch(200, fixture);
    const snap = await fetchEcbRate('USD', '2026-09-30', fn);
    expect(snap.ecbRate).toBe('1.1355');
    expect(snap.currency).toBe('USD');
    expect(snap.date).toBe('2026-09-30');
    expect(snap.sourceUrl).toContain('/EXR/D.USD.EUR.SP00.A?startPeriod=2026-09-30&endPeriod=2026-09-30');
    expect(calls[0]).toBe(snap.sourceUrl);
    expect(Number.isNaN(Date.parse(snap.fetchedAt))).toBe(false);
  });

  it('treats HTTP 200 with an empty body (weekend/holiday) as no_ecb_rate 422', async () => {
    const { fn } = fakeFetch(200, '');
    const err = await domainError(fetchEcbRate('USD', '2026-08-30', fn));
    expect(err.code).toBe('no_ecb_rate');
    expect(err.status).toBe(422);
    expect(err.message).toBe('No ECB rate published for USD on 2026-08-30');
  });

  it('maps a non-200 response to ecb_unavailable 502', async () => {
    const { fn, calls } = fakeFetch(500, 'Server Error');
    const err = await domainError(fetchEcbRate('USD', '2026-09-30', fn, undefined, [0, 0]));
    expect(err.code).toBe('ecb_unavailable');
    expect(err.status).toBe(502);
    expect(calls, 'retried twice before giving up').toHaveLength(3);
  });

  it('rides out a short outage: a 503, then a network error, then the rate', async () => {
    const replies = [
      () => new Response('Service Unavailable', { status: 503 }),
      () => Promise.reject(new TypeError('fetch failed')),
      () => new Response(fixture),
    ];
    let n = 0;
    const fn = (async () => replies[n++]!()) as unknown as typeof fetch;
    const snap = await fetchEcbRate('USD', '2026-09-30', fn, undefined, [0, 0]);
    expect(snap.ecbRate).toBe('1.1355');
    expect(n).toBe(3);
  });

  it('does not retry a request the ECB refuses (4xx)', async () => {
    const { fn, calls } = fakeFetch(404, 'Not Found');
    const err = await domainError(fetchEcbRate('USD', '2026-09-30', fn, undefined, [0, 0]));
    expect(err.code).toBe('ecb_unavailable');
    expect(calls).toHaveLength(1);
  });

  it('does not retry a request that timed out (a slow ECB would otherwise hold a cron run for minutes)', async () => {
    let calls = 0;
    const fn = (async () => {
      calls++;
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    }) as unknown as typeof fetch;
    const err = await domainError(fetchEcbRate('USD', '2026-09-30', fn, undefined, [0, 0]));
    expect(err).toMatchObject({ code: 'ecb_unavailable', status: 502 });
    expect(calls).toBe(1);
  });

  it('reports the ECB as unreachable after repeated network errors', async () => {
    const fn = (async () => {
      throw new TypeError('getaddrinfo ENOTFOUND');
    }) as unknown as typeof fetch;
    const err = await domainError(fetchEcbRate('USD', '2026-09-30', fn, undefined, [0, 0]));
    expect(err).toMatchObject({ code: 'ecb_unavailable', status: 502 });
    expect(err.message).toContain('unreachable');
  });

  it('rejects an out-of-bounds rate', async () => {
    const { fn } = fakeFetch(200, fixture.replace('1.1355', '0.5'));
    const err = await domainError(fetchEcbRate('USD', '2026-09-30', fn));
    expect(err.code).toBe('rate_out_of_bounds');
  });

  it('maps an unparseable body to ecb_unavailable', async () => {
    const { fn } = fakeFetch(200, '{"dataSets":[]}');
    const err = await domainError(fetchEcbRate('USD', '2026-09-30', fn));
    expect(err.code).toBe('ecb_unavailable');
  });

  it.runIf(process.env.ECB_LIVE === '1')('fetches the real 2026-08-28 rate (1.1643)', async () => {
    const snap = await fetchEcbRate('USD', '2026-08-28');
    expect(snap.ecbRate).toBe('1.1643');
  });
});
