// Node-only entry: renders the invoice to PDF bytes with the embedded font files.
import { fileURLToPath } from 'node:url';
import { renderToBuffer } from '@react-pdf/renderer';
import { createElement } from 'react';
import { InvoiceDocument, registerInvoiceFonts } from './InvoiceDocument.tsx';
import type { InvoiceDocData } from './types.ts';

// INVOICE_FONTS_DIR: where the production image keeps them (its server is one bundled file).
const font = (name: string) =>
  process.env.INVOICE_FONTS_DIR ? `${process.env.INVOICE_FONTS_DIR}/${name}` : fileURLToPath(new URL(`../fonts/${name}`, import.meta.url));

export async function renderInvoicePdf(data: InvoiceDocData): Promise<Uint8Array> {
  registerInvoiceFonts({ regular: font('LiberationSans-Regular.ttf'), bold: font('LiberationSans-Bold.ttf') });
  // react-pdf's renderToBuffer is typed for a <Document> element; InvoiceDocument renders one.
  const buf = await renderToBuffer(createElement(InvoiceDocument, { data }) as never);
  return new Uint8Array(buf);
}

export type { InvoiceDocData } from './types.ts';
