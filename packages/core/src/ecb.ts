import Decimal from 'decimal.js';
import { type Currency, checkRateBounds, DomainError } from './money.ts';

export const ECB_BASE_URL = 'https://data-api.ecb.europa.eu/service/data/EXR';

/** What was used for a conversion, stored on the invoice for the audit trail. */
export type RateSnapshot = {
  currency: Exclude<Currency, 'EUR'>;
  date: string;
  /** EUR/X reference rate: units of `currency` per 1 EUR, as published. */
  ecbRate: string;
  sourceUrl: string;
  fetchedAt: string;
};

type EcbResponse = {
  dataSets?: { series?: Record<string, { observations?: Record<string, [number | string]> }> }[];
};

function extractRate(body: EcbResponse): string {
  const series = body.dataSets?.[0]?.series;
  const first = series && Object.values(series)[0];
  const obs = first?.observations && Object.values(first.observations)[0];
  if (!obs || obs[0] === undefined) throw new Error('no observation in response');
  return String(obs[0]);
}

const temporary = (status: number) => status === 429 || status >= 500;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The ECB API has short outages (503s, refused connections); retry those a couple of times before giving up. */
async function fetchWithRetry(fetchFn: typeof fetch, url: string, delays: readonly number[]): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const last = attempt >= delays.length;
    let res: Response;
    try {
      res = await fetchFn(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(30_000) });
    } catch (e) {
      // A request that timed out isn't retried: three slow attempts would hold a cron run for minutes.
      if (last || (e as Error).name === 'TimeoutError')
        throw new DomainError('ecb_unavailable', `ECB API unreachable: ${(e as Error).message}`, 502);
      await sleep(delays[attempt]!);
      continue;
    }
    if (res.status === 200) return res;
    if (last || !temporary(res.status)) throw new DomainError('ecb_unavailable', `ECB API request failed: ${res.status}`, 502);
    await sleep(delays[attempt]!);
  }
}

/**
 * ECB reference rate for exactly `date`. Never falls back to a neighbouring day:
 * the ECB answers weekends/holidays with HTTP 200 and an empty body, which is reported as no_ecb_rate.
 */
export async function fetchEcbRate(
  currency: Exclude<Currency, 'EUR'>,
  date: string,
  fetchFn: typeof fetch = fetch,
  baseUrl: string = ECB_BASE_URL,
  /** Waits before each retry of a temporary failure (network error, 429 or 5xx). */
  retryDelaysMs: readonly number[] = [500, 2_000],
): Promise<RateSnapshot> {
  const sourceUrl = `${baseUrl}/D.${currency}.EUR.SP00.A?startPeriod=${date}&endPeriod=${date}&detail=dataonly`;
  const res = await fetchWithRetry(fetchFn, sourceUrl, retryDelaysMs);
  const text = await res.text();
  if (!text.trim()) {
    throw new DomainError('no_ecb_rate', `No ECB rate published for ${currency} on ${date}`, 422);
  }

  let raw: string;
  try {
    raw = extractRate(JSON.parse(text) as EcbResponse);
  } catch (e) {
    throw new DomainError('ecb_unavailable', `Could not parse ECB response: ${(e as Error).message}`, 502);
  }
  const rate = new Decimal(raw);
  if (rate.lte(0)) throw new DomainError('ecb_unavailable', `Invalid ECB rate ${raw}`, 502);
  checkRateBounds(currency, rate);

  return { currency, date, ecbRate: rate.toString(), sourceUrl, fetchedAt: new Date().toISOString() };
}
