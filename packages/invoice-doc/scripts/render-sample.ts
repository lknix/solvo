// Render the 009-2026 sample (optionally as a draft) for visual comparison:
//   pnpm exec tsx scripts/render-sample.ts out.pdf [--draft] [--signature path.png]
import { readFileSync, writeFileSync } from 'node:fs';
import { renderInvoicePdf } from '../src/render.ts';
import { sample009 } from '../test/sample.ts';

const [out, ...flags] = process.argv.slice(2);
const sigIdx = flags.indexOf('--signature');
const signaturePng = sigIdx >= 0 ? `data:image/png;base64,${readFileSync(flags[sigIdx + 1]!).toString('base64')}` : null;
const draft = flags.includes('--draft');
writeFileSync(
  out!,
  await renderInvoicePdf({
    ...sample009,
    ...(draft ? { number: '010-2026', provisional: true } : {}),
    business: { ...sample009.business, signaturePng },
  }),
);
