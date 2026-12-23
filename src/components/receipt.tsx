'use client';
import { CheckCircle2, Download, ExternalLink } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { Wire } from '@/lib/api';
import { date } from '@/lib/format';
import { useOrgApi, useSession } from '@/lib/session';
import type { ReceiptDto } from '@/server/services/receipts.service';
import { formatMoney } from '@/shared/money';
import { Logo } from './logo';
import { Load, Money } from './ui';

export type ReceiptData = Wire<ReceiptDto>;
const TITLES = { remuneration: 'Remuneration receipt', invoice: 'Invoice payment receipt', payment: 'Payment receipt' };

const Row = ({ label, children, mono }: { label: string; children: ReactNode; mono?: boolean }) => (
  <div className="grid gap-x-4 border-t border-line py-2.5 sm:grid-cols-[11rem_1fr]"><dt className="text-sm text-soft sm:text-[0.9375rem]">{label}</dt><dd className={mono ? 'font-mono text-[0.8125rem] leading-6 break-all' : ''}>{children}</dd></div>
);
const Group = ({ title, children }: { title: string; children: ReactNode }) => <section className="mt-7"><h2 className="mb-2 text-base">{title}</h2><dl>{children}</dl></section>;

/** The document itself: the same in the app, on a shared link and on paper. */
export function ReceiptDocument({ receipt }: { receipt: ReceiptData }) {
  const when = new Date(receipt.confirmedAt).toLocaleString('en-US', { timeZone: 'UTC', dateStyle: 'long', timeStyle: 'short' });
  return (
    <article className="panel overflow-hidden print:border-0">
      <header className="flex items-center justify-between gap-4 bg-navy px-5 py-5 text-white [print-color-adjust:exact] sm:px-8"><Logo light /><p className="text-right text-sm text-mist">{TITLES[receipt.kind]}</p></header>
      <div className="px-5 py-7 sm:px-8">
        <p className="flex items-center gap-1.5 font-medium text-good"><CheckCircle2 className="size-5" />Payment confirmed</p>
        <p className="mt-2 text-[clamp(2rem,8vw,2.75rem)] leading-tight font-semibold tracking-tight"><Money value={receipt.amount} currency={receipt.currency} /></p>
        <p className="mt-1 text-lg">{receipt.organizationName} paid {receipt.recipientName}</p>
        <Group title="Details">
          <Row label="Receipt number">{receipt.number}</Row><Row label="For">{receipt.description}</Row>{receipt.invoiceNumber && <Row label="Invoice number">{receipt.invoiceNumber}</Row>}
          <Row label="Date and time">{when} UTC</Row><Row label="Payment reference">{receipt.requestReference}</Row>
        </Group>
        <Group title="From and to">
          <Row label="Paid by">{receipt.organizationName}</Row><Row label="Paid from wallet" mono>{receipt.senderAddress}</Row><Row label="Paid to">{receipt.recipientName}</Row><Row label="Received in wallet" mono>{receipt.recipientAddress}</Row>
        </Group>
        <Group title="Proof on Stellar">
          <Row label="Network">{receipt.network}</Row><Row label="Currency">{receipt.currency === 'USDC' ? 'USDC (digital US dollars)' : 'XLM (Stellar lumens)'}</Row>
          <Row label="Network fee">{receipt.networkFee} XLM, paid by the sender{receipt.paymentsInTransaction > 1 && ` for all ${receipt.paymentsInTransaction} payments in this transaction`}</Row>
          <Row label="Transaction hash" mono>{receipt.hash}</Row>
          <Row label="Verify"><a className="link inline-flex items-center gap-1" href={receipt.explorerUrl} target="_blank" rel="noreferrer">View this transaction on Stellar <ExternalLink className="size-3.5" /></a></Row>
        </Group>
        <p className="mt-7 text-sm text-soft">This receipt was created after the Stellar network confirmed the payment. Anyone can check it using the transaction hash.</p>
      </div>
    </article>
  );
}

export function ReceiptSummary({ id }: { id: string }) {
  const { path } = useSession();
  const resource = useOrgApi<ReceiptData>(`/receipts/${id}`);
  return (
    <Load of={resource} rows={2}>{(receipt) => (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><p className="flex items-center gap-1.5 text-sm font-medium text-good"><CheckCircle2 className="size-4" />Payment confirmed</p><p className="mt-0.5 font-medium">{formatMoney(receipt.amount, receipt.currency)} to {receipt.recipientName}</p><p className="text-sm text-soft">{receipt.description} · {date(receipt.confirmedAt)}</p></div>
        <div className="flex gap-4"><Link className="link inline-flex min-h-11 items-center" href={`/app/receipts/${id}`}>Open receipt</Link><a className="link inline-flex min-h-11 items-center gap-1" href={`/api/v1${path(`/receipts/${id}/pdf`)}`}><Download className="size-4" />PDF</a></div>
      </div>
    )}</Load>
  );
}
