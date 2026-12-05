// Stand-in for the ECB data API, so black-box tests get known rates on any day they run.
// Same contract as the real one (data-api.ecb.europa.eu/service/data/EXR/D.<CCY>.EUR.SP00.A):
// a JSON observation on ECB working days, an empty 200 on weekends and TARGET holidays.
// The rate formula is shared with the tests: blackbox/support/rates.ts.
// FAKE_ECB_UNTIL_TODAY=1 (the dev e2e suite) also answers like the ECB for dates after today: no rate yet.
import { createServer } from 'node:http';

const BASE = { USD: 11000, GBP: 8500, CHF: 9300 }; // ten-thousandths
const port = Number(process.env.PORT ?? 54400);

function easterSunday(y) {
  const a = y % 19,
    b = Math.floor(y / 100),
    c = y % 100,
    d = Math.floor(b / 4),
    e = b % 4;
  const f = Math.floor((b + 8) / 25),
    g = Math.floor((b - f + 1) / 3),
    h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4),
    k = c % 4,
    l = (32 + 2 * e + 2 * i - h - k) % 7,
    m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31),
    day = ((h + l - 7 * m + 114) % 31) + 1;
  return Date.UTC(y, month - 1, day);
}

function isEcbWorkingDay(iso) {
  const t = Date.parse(`${iso}T00:00:00Z`);
  const wd = new Date(t).getUTCDay();
  if (wd === 0 || wd === 6) return false;
  const md = iso.slice(5);
  if (['01-01', '05-01', '12-25', '12-26'].includes(md)) return false;
  const easter = easterSunday(Number(iso.slice(0, 4)));
  return t !== easter - 2 * 86400000 && t !== easter + 86400000;
}

/** USD on the 30th → 1.1307: base + day of month / 1000 + 0.0007 (never ends in 0, so it prints the same everywhere). */
const rateFor = (ccy, iso) => ((BASE[ccy] + Number(iso.slice(8, 10)) * 10 + 7) / 10000).toFixed(4);

createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const m = /\/D\.(USD|GBP|CHF)\.EUR\.SP00\.A$/.exec(url.pathname);
  const date = url.searchParams.get('startPeriod');
  if (!m || !date || date !== url.searchParams.get('endPeriod')) {
    res.writeHead(400).end('bad request');
    return;
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  const future = process.env.FAKE_ECB_UNTIL_TODAY === '1' && date > new Date().toISOString().slice(0, 10);
  if (future || !isEcbWorkingDay(date)) return res.end('');
  const observations = { 0: [Number(rateFor(m[1], date))] };
  res.end(JSON.stringify({ dataSets: [{ series: { '0:0:0:0:0': { observations } } }] }));
}).listen(port, '127.0.0.1', () => console.log(`fake ECB on http://127.0.0.1:${port}`));
