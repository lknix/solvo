// Renders the sample invoice the way the dev server does (tsx, apps/api tsconfig).
import { renderInvoicePdf } from '@invoices/invoice-doc/node';
import { sample009 } from '../../../../packages/invoice-doc/test/sample.ts';

const bytes = await renderInvoicePdf(sample009);
process.stdout.write(new TextDecoder().decode(bytes.slice(0, 5)));
