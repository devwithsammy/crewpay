import path from 'node:path';
import { Document, Font, Link, Page, renderToBuffer, StyleSheet, Text, View } from '@react-pdf/renderer';
import type { ReactNode } from 'react';
import { formatMoney } from '@crewpay/shared/money';
import type { PaymentRequestDto } from '../../services/payments.service';
import type { ReceiptDto } from '../../services/receipts.service';
import type { ExpenseReport } from '../../services/reports.service';

/** npm scripts always run from the backend folder, in development and from the build in dist/. */
const font = (file: string) => path.join(process.cwd(), 'assets/fonts', file);
Font.register({
  family: 'Geist',
  fonts: [
    { src: font('Geist-Regular.ttf'), fontWeight: 400 }, { src: font('Geist-Medium.ttf'), fontWeight: 500 },
    { src: font('Geist-SemiBold.ttf'), fontWeight: 600 }, { src: font('Geist-Bold.ttf'), fontWeight: 700 },
  ],
});
Font.register({ family: 'GeistMono', src: font('GeistMono-Regular.ttf') });
Font.registerHyphenationCallback((word) => (word.length > 40 ? word.match(/.{1,16}/g)! : [word]));

const ink = '#0b1426';
const muted = '#5a6882';
const line = '#dfe5ee';
const blue = '#1f5eff';
const tones = {
  good: { color: '#0b6b3a', backgroundColor: '#e3f6ec' },
  wait: { color: '#8a5200', backgroundColor: '#fdf1da' },
  bad: { color: '#a61b1b', backgroundColor: '#fde8e8' },
};

const s = StyleSheet.create({
  page: { fontFamily: 'Geist', fontSize: 9.5, color: ink, paddingBottom: 64, lineHeight: 1.45 },
  header: { backgroundColor: ink, color: '#fff', paddingHorizontal: 44, paddingVertical: 26, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  brand: { fontSize: 17, fontWeight: 700, lineHeight: 1.45 },
  body: { paddingHorizontal: 44, paddingTop: 28 },
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  pill: { fontSize: 9, fontWeight: 600, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 10 },
  amount: { fontSize: 30, fontWeight: 700, lineHeight: 1.2 },
  label: { color: muted, fontSize: 8.5 },
  section: { marginTop: 22 },
  sectionTitle: { fontSize: 10.5, fontWeight: 600, marginBottom: 6 },
  field: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: line, paddingVertical: 7 },
  fieldLabel: { width: 130, color: muted },
  mono: { fontFamily: 'GeistMono', fontSize: 8 },
  th: { color: muted, fontSize: 8.5, fontWeight: 500 },
  footer: { position: 'absolute', bottom: 26, left: 44, right: 44, color: muted, fontSize: 7.5, borderTopWidth: 1, borderTopColor: line, paddingTop: 8, flexDirection: 'row', justifyContent: 'space-between' },
});

const when = (value: Date | string) =>
  `${new Date(value).toLocaleString('en-US', { timeZone: 'UTC', dateStyle: 'long', timeStyle: 'short' })} UTC`;
const shortDate = (value: Date | string) => new Date(value).toLocaleDateString('en-US', { timeZone: 'UTC', dateStyle: 'medium' });

function Shell({ kind, note, children }: { kind: string; note: string; children: ReactNode }) {
  return (
    <Document author="CrewPay" title={kind}>
      <Page size="A4" style={s.page}>
        <View style={s.header}>
          <View><Text style={s.brand}>CrewPay</Text><Text style={{ color: '#9fb2d6', fontSize: 8.5 }}>Your team’s finance department, powered by Stellar</Text></View>
          <Text style={{ fontSize: 11, fontWeight: 500 }}>{kind}</Text>
        </View>
        <View style={s.body}>{children}</View>
        <View style={s.footer} fixed>
          <Text style={{ width: 400 }}>{note}</Text>
          <Text render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}

const Pill = ({ tone, children }: { tone: keyof typeof tones; children: string }) => <Text style={[s.pill, tones[tone]]}>{children}</Text>;
const Field = ({ label, children, mono }: { label: string; children: ReactNode; mono?: boolean }) => (
  <View style={s.field} wrap={false}><Text style={s.fieldLabel}>{label}</Text><Text style={[{ flex: 1 }, mono ? s.mono : {}]}>{children}</Text></View>
);

export const RECEIPT_TITLES = { remuneration: 'Remuneration receipt', invoice: 'Invoice payment receipt', payment: 'Payment receipt' } as const;

export const receiptPdf = (receipt: ReceiptDto) => renderToBuffer(
  <Shell kind={RECEIPT_TITLES[receipt.kind]} note="This receipt was created after the Stellar network confirmed the payment. Anyone can check it independently using the transaction hash.">
    <View style={[s.row, { alignItems: 'flex-start' }]}>
      <View style={{ flex: 1 }}>
        <Text style={s.label}>Amount paid</Text>
        <Text style={s.amount}>{formatMoney(receipt.amount, receipt.currency)}</Text>
        <Text style={{ marginTop: 4 }}>{receipt.organizationName} paid {receipt.recipientName}</Text>
      </View>
      <Pill tone="good">Payment confirmed</Pill>
    </View>
    <View style={s.section}>
      <Text style={s.sectionTitle}>Details</Text>
      <Field label="Receipt number">{receipt.number}</Field>
      <Field label="For">{receipt.description}</Field>
      {receipt.invoiceNumber ? <Field label="Invoice number">{receipt.invoiceNumber}</Field> : null}
      <Field label="Date and time">{when(receipt.confirmedAt)}</Field>
      <Field label="Payment reference">{receipt.requestReference}</Field>
    </View>
    <View style={s.section}>
      <Text style={s.sectionTitle}>From and to</Text>
      <Field label="Paid by">{receipt.organizationName}</Field>
      <Field label="Paid from wallet" mono>{receipt.senderAddress}</Field>
      <Field label="Paid to">{receipt.recipientName}</Field>
      <Field label="Received in wallet" mono>{receipt.recipientAddress}</Field>
    </View>
    <View style={s.section}>
      <Text style={s.sectionTitle}>Proof on Stellar</Text>
      <Field label="Network">{receipt.network}</Field>
      <Field label="Currency">{receipt.currency === 'USDC' ? 'USDC (digital US dollars)' : 'XLM (Stellar lumens)'}</Field>
      {receipt.assetIssuer ? <Field label="USDC issuer" mono>{receipt.assetIssuer}</Field> : null}
      <Field label="Network fee">
        {receipt.networkFee} XLM, paid by the sender{receipt.paymentsInTransaction > 1 ? ` for all ${receipt.paymentsInTransaction} payments in this transaction` : ''}
      </Field>
      <Field label="Ledger">{String(receipt.ledger)}</Field>
      <Field label="Transaction hash" mono>{receipt.hash}</Field>
      <View style={s.field}><Text style={s.fieldLabel}>Verify online</Text><Link src={receipt.explorerUrl} style={{ color: blue, flex: 1, fontSize: 8.5 }}>View this transaction on the Stellar explorer</Link></View>
    </View>
  </Shell>,
);

const LINE_STATUS = {
  paid: { label: 'Paid', tone: 'good' }, processing: { label: 'Confirming', tone: 'wait' }, unpaid: { label: 'Not paid yet', tone: 'wait' }, failed: { label: 'Failed', tone: 'bad' },
} as const;
export const PAYMENT_STATUS_TEXT: Record<PaymentRequestDto['status'], { label: string; tone: keyof typeof tones }> = {
  draft: { label: 'Draft - not paid', tone: 'wait' }, pending_approval: { label: 'Waiting for approval - not paid', tone: 'wait' },
  approved: { label: 'Approved - not paid yet', tone: 'wait' }, processing: { label: 'Confirming on Stellar', tone: 'wait' },
  completed: { label: 'All payments confirmed', tone: 'good' }, partially_completed: { label: 'Some payments failed', tone: 'bad' },
  failed: { label: 'Payment failed', tone: 'bad' }, rejected: { label: 'Rejected - not paid', tone: 'bad' },
};

export function paymentReportPdf(organizationName: string, request: PaymentRequestDto) {
  const status = PAYMENT_STATUS_TEXT[request.status];
  const paid = request.lines.filter((row) => row.status === 'paid').length;
  const hashOf = request.transactions.filter((row) => row.status === 'confirmed');
  return renderToBuffer(
    <Shell kind={request.type === 'payroll' ? 'Payroll report' : 'Payment report'} note={`Statuses were read from the Stellar ledger. Generated ${when(new Date())}.`}>
      <View style={[s.row, { alignItems: 'flex-start' }]}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 17, fontWeight: 700, lineHeight: 1.45 }}>{request.title}</Text>
          <Text style={{ color: muted }}>{organizationName} · {request.reference}</Text>
        </View>
        <Pill tone={status.tone}>{status.label}</Pill>
      </View>
      <View style={[s.row, s.section]}>
        {[['Total', formatMoney(request.total, request.currency)], ['Recipients', String(request.lines.length)], ['Confirmed', `${paid} of ${request.lines.length}`], ['Network', request.network]].map(([label, value]) => (
          <View key={label}><Text style={s.label}>{label}</Text><Text style={{ fontSize: 12, fontWeight: 600 }}>{value}</Text></View>
        ))}
      </View>
      <View style={s.section}>
        <Field label="Requested by">{request.initiatedBy}</Field>
        <Field label="Approved by">{request.decisions.filter((row) => row.decision === 'approved').map((row) => `${row.name} (${row.role})`).join(', ') || 'Not approved'}</Field>
        <Field label="Executed">{request.completedAt ? when(request.completedAt) : hashOf[0]?.confirmedAt ? when(hashOf[0].confirmedAt) : 'Not executed'}</Field>
        {hashOf.map((row) => <Field key={row.hash} label="Transaction" mono>{row.hash}</Field>)}
      </View>
      <View style={s.section}>
        <View style={{ flexDirection: 'row', paddingBottom: 5 }}>
          <Text style={[s.th, { flex: 3 }]}>Recipient</Text><Text style={[s.th, { flex: 2 }]}>Receipt</Text>
          <Text style={[s.th, { flex: 1.4 }]}>Status</Text><Text style={[s.th, { flex: 1.6, textAlign: 'right' }]}>Amount</Text>
        </View>
        {request.lines.map((row) => (
          <View key={row.id} style={[s.field, { alignItems: 'center' }]} wrap={false}>
            <View style={{ flex: 3, paddingRight: 8 }}>
              <Text style={{ fontWeight: 500 }}>{row.payeeName}</Text>
              <Text style={[s.mono, { color: muted, fontSize: 7 }]}>{row.address.slice(0, 12)}...{row.address.slice(-12)}</Text>
              {row.failureReason ? <Text style={{ color: tones.bad.color, fontSize: 8 }}>{row.failureReason}</Text> : null}
            </View>
            <Text style={{ flex: 2, fontSize: 8.5 }}>{row.receiptNumber ?? '-'}</Text>
            <Text style={{ flex: 1.4, fontWeight: 500, color: tones[LINE_STATUS[row.status].tone].color }}>{LINE_STATUS[row.status].label}</Text>
            <Text style={{ flex: 1.6, textAlign: 'right', fontWeight: 500 }}>{formatMoney(row.amount, request.currency)}</Text>
          </View>
        ))}
      </View>
    </Shell>,
  );
}

export function expenseReportPdf(organizationName: string, report: ExpenseReport) {
  const { from, to } = report.filters;
  const range = from || to ? `${from ? shortDate(from) : 'Start'} to ${to ? shortDate(to) : 'today'}` : 'All time';
  const shown = report.expenses.slice(0, 500);
  return renderToBuffer(
    <Shell kind="Expense report" note={`Amounts are in ${report.currency} only. Generated ${when(new Date())}.`}>
      <Text style={{ fontSize: 17, fontWeight: 700, lineHeight: 1.45 }}>{organizationName}</Text>
      <Text style={{ color: muted }}>{range} · {report.count} records</Text>
      <View style={[s.row, s.section]}>
        {[['Total', report.total], ['Payroll', report.payroll], ['Vendors', report.vendors], ['Other', report.other]].map(([label, value]) => (
          <View key={label}><Text style={s.label}>{label}</Text><Text style={{ fontSize: 12, fontWeight: 600 }}>{formatMoney(value, report.currency)}</Text></View>
        ))}
      </View>
      <View style={s.section}>
        <Field label="Confirmed on Stellar">{formatMoney(report.verified, report.currency)}</Field>
        <Field label="Entered manually">{formatMoney(report.manual, report.currency)}</Field>
        {report.sample !== '0.00' ? <Field label="Sample data (not real)">{formatMoney(report.sample, report.currency)}</Field> : null}
      </View>
      <View style={s.section}>
        <Text style={s.sectionTitle}>By category</Text>
        {report.byCategory.map((row) => <Field key={row.category} label={row.category}>{formatMoney(row.amount, report.currency)}</Field>)}
      </View>
      <View style={s.section}>
        <Text style={s.sectionTitle}>Records</Text>
        {shown.map((row) => (
          <View key={row.id} style={s.field} wrap={false}>
            <Text style={{ width: 72, color: muted }}>{shortDate(row.date)}</Text>
            <Text style={{ flex: 3, paddingRight: 8 }}>{row.description}{row.payeeName ? ` - ${row.payeeName}` : ''}</Text>
            <Text style={{ flex: 1.2, color: muted }}>{row.source === 'onchain' ? 'Stellar' : row.source === 'manual' ? 'Manual' : 'Sample'}</Text>
            <Text style={{ flex: 1.4, textAlign: 'right', fontWeight: 500 }}>{formatMoney(row.amount)}</Text>
          </View>
        ))}
        {report.count > shown.length ? <Text style={{ color: muted, marginTop: 6 }}>Showing the latest {shown.length} of {report.count}. Download the CSV for every record.</Text> : null}
      </View>
    </Shell>,
  );
}
