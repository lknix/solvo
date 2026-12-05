/** @jsxRuntime automatic */
/** @jsxImportSource react */
// Layout: the classic one-page US Letter invoice the accountant is used to (Arial-metric font).
import { Document, Font, Image, Page, StyleSheet, Text, View } from '@react-pdf/renderer';
import type { InvoiceDocData } from './types.ts';

export const FONT_FAMILY = 'InvoiceSans';

let registered = false;
/** Register the embedded font once. Node passes file paths, the browser passes asset URLs. */
export function registerInvoiceFonts(src: { regular: string; bold: string }): void {
  if (registered) return;
  Font.register({
    family: FONT_FAMILY,
    fonts: [
      { src: src.regular, fontWeight: 'normal' },
      { src: src.bold, fontWeight: 'bold' },
    ],
  });
  Font.registerHyphenationCallback((word) => [word]); // never hyphenate names or addresses
  registered = true;
}

const s = StyleSheet.create({
  page: {
    fontFamily: FONT_FAMILY,
    fontSize: 10,
    lineHeight: 1.35,
    paddingTop: 74,
    paddingHorizontal: 72,
    paddingBottom: 60,
    color: '#000',
  },
  title: { fontSize: 24, marginBottom: 34 },
  block: { marginBottom: 14 },
  bold: { fontWeight: 'bold' },
  rule: { borderBottomWidth: 0.75, borderBottomColor: '#777', marginTop: 14, marginBottom: 20 },
  row: { flexDirection: 'row' },
  colNo: { width: 36 },
  colDesc: { flexGrow: 1, flexBasis: 0 },
  colAmount: { width: 72 },
  totalRow: { flexDirection: 'row', justifyContent: 'flex-end' },
  totalLabel: { width: 72, fontWeight: 'bold' },
  totalCcy: { width: 36, fontWeight: 'bold' },
  signature: { alignItems: 'flex-end', marginTop: 4 },
  signatureImg: { width: 90, height: 35, marginTop: 6 },
  footer: { position: 'absolute', bottom: 40, left: 72, right: 72, fontSize: 7.8, textAlign: 'center' },
  watermark: {
    position: 'absolute',
    top: 330,
    left: 0,
    right: 0,
    textAlign: 'center',
    fontSize: 110,
    color: '#000',
    opacity: 0.06,
    fontWeight: 'bold',
    transform: 'rotate(-30deg)',
  },
});

const Labelled = ({ label, value }: { label: string; value: string }) => (
  <Text>
    {label}: <Text style={s.bold}>{value}</Text>
  </Text>
);

export function InvoiceDocument({ data }: { data: InvoiceDocData }) {
  const { business: b, client, dates, payment: p } = data;
  const footer = [
    `${b.shortName}, ${b.footerAddress}, E-mail: ${b.email}, Account number: ${p.accountNumber}`,
    p.routingNumber && `Routing number: ${p.routingNumber}`,
    p.bic && `BIC: ${p.bic}`,
    `Business registration no.: ${b.registrationNo}, VAT ID: ${b.vatId}`,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <Document title={`Invoice ${data.number}`} author={b.shortName}>
      <Page size="LETTER" style={s.page}>
        {data.provisional && (
          <Text style={s.watermark} fixed>
            DRAFT
          </Text>
        )}

        <Text style={s.title}>
          Invoice #{data.number}
          {data.provisional ? ' (draft)' : ''}
        </Text>

        <View style={s.block}>
          <Text>{b.legalName}</Text>
          {b.addressLines.map((l) => (
            <Text key={l}>{l}</Text>
          ))}
          <Text>VAT ID: {b.vatId}</Text>
          <Text>Account number: {p.accountNumber}</Text>
          <Text>E-mail: {b.email}</Text>
        </View>

        <View style={s.block}>
          <Text style={s.bold}>Client:</Text>
          <Text>{client.name}</Text>
          {client.addressLines.map((l) => (
            <Text key={l}>{l}</Text>
          ))}
        </View>

        <View style={s.block}>
          <Labelled label="Invoice no." value={data.number} />
          <Labelled label="Completed" value={dates.completed} />
          <Labelled label="Date" value={dates.issue} />
          <Labelled label="Due date" value={dates.due} />
        </View>

        <View style={[s.rule, { marginTop: 24 }]} />

        <View style={[s.row, s.bold, { marginBottom: 2 }]}>
          <Text style={s.colNo}>No.</Text>
          <Text style={s.colDesc}>Description</Text>
          <Text style={s.colAmount}>Amount</Text>
        </View>
        {data.lines.map((line, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a rendered document; lines are positional
          <View style={s.row} key={i} wrap={false}>
            <Text style={s.colNo}>{i + 1}.</Text>
            <Text style={s.colDesc}>{line.description}</Text>
            <Text style={s.colAmount}>{line.amount}</Text>
          </View>
        ))}

        <View style={[s.rule, { marginTop: 22, marginBottom: 8 }]} />

        <View style={s.totalRow}>
          <Text style={s.totalLabel}>TOTAL</Text>
          <Text style={s.totalCcy}>{data.currency}</Text>
          <Text style={[s.colAmount, s.bold]}>{data.total}</Text>
        </View>

        <View style={[s.block, { marginTop: 22 }]}>
          <Text>{p.intro}</Text>
          <Labelled label="Account holder" value={p.accountHolder} />
          <Labelled label="Account number" value={p.accountNumber} />
          {p.routingNumber && <Labelled label="Routing number" value={p.routingNumber} />}
        </View>

        <Text style={s.block}>{data.legalNote}</Text>

        <View style={s.signature}>
          <Text>{b.signatoryName}</Text>
          <Text>{b.signatoryTitle}</Text>
          {b.signaturePng && <Image style={s.signatureImg} src={b.signaturePng} />}
        </View>

        <Text style={s.footer} fixed>
          {footer}
        </Text>
      </Page>
    </Document>
  );
}
