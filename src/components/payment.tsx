'use client';
import { Check, Download, ExternalLink, Loader2, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { PaymentRequestDto } from '@/server/services/payments.service';
import type { preflight } from '@/server/services/preflight.service';
import type { getTreasury } from '@/server/services/wallets.service';
import { api, ApiError, messageOf, type Wire } from '@/lib/api';
import { dateTime, plural, titleCase, TYPE_LABEL } from '@/lib/format';
import { useOrgApi, useSession } from '@/lib/session';
import { signWithWallet, WALLET_NAMES, type SignRequest } from '@/lib/wallet';
import { sumAmounts } from '@/shared/money';
import { APPROVAL_LABELS } from '@/shared/permissions';
import { ManualSigning } from './wallet';
import { Address, Button, ButtonLink, Dialog, Form, Load, Money, Notice, Status, TextArea, useAction, useToast } from './ui';

export type Payment = Wire<PaymentRequestDto>;
export type Preflight = Wire<Awaited<ReturnType<typeof preflight>>>;
export type Treasury = Wire<Awaited<ReturnType<typeof getTreasury>>>;
interface Prepared { transactions: { id: string; xdr: string; hash: string; sourceAddress: string; total: string; payments: number; validUntil: string }[]; networkPassphrase: string }
interface SubmitResult { status: string; failureMessage: string | null; paymentStatus: string }

/* ---------- The track: one line that always says where the money is ---------- */

const STEPS = ['Prepared', 'Approved', 'Signed', 'Confirmed'] as const;
const PROGRESS: Record<Payment['status'], { done: number; stopped?: boolean; working?: boolean }> = {
  draft: { done: 1 }, pending_approval: { done: 1 }, approved: { done: 2 }, processing: { done: 3, working: true },
  completed: { done: 4 }, partially_completed: { done: 3, stopped: true }, failed: { done: 2, stopped: true }, rejected: { done: 1, stopped: true },
};
export function PaymentTrack({ status, compact }: { status: Payment['status']; compact?: boolean }) {
  const { done, stopped, working } = PROGRESS[status];
  return (
    <ol className="flex" aria-label={`Payment progress: ${done} of 4 steps done`}>
      {STEPS.map((step, index) => {
        const complete = index < done;
        const current = index === done;
        const bad = current && stopped;
        return (
          <li key={step} aria-current={current ? 'step' : undefined} className="relative flex flex-1 flex-col items-center gap-1.5 text-center">
            {index > 0 && <span aria-hidden className={`absolute top-[11px] right-1/2 h-0.5 w-full ${complete ? 'bg-blue' : 'bg-line'}`} />}
            <span className={`relative z-10 grid size-6 place-items-center rounded-full border-2 ${complete ? 'border-blue bg-blue text-white' : bad ? 'border-bad bg-bad text-white' : current ? 'border-blue bg-white text-blue' : 'border-line bg-white'}`}>
              {complete ? <Check className="size-3.5" strokeWidth={3} /> : bad ? <X className="size-3.5" strokeWidth={3} /> : current && working ? <Loader2 className="size-3.5 animate-spin" /> : current ? <span className="size-2 rounded-full bg-blue" /> : null}
            </span>
            <span className={`${compact ? 'text-xs' : 'text-[0.8125rem]'} ${complete || current ? 'font-medium' : 'text-soft'}`}>{bad ? (status === 'rejected' ? 'Rejected' : status === 'failed' ? 'Not sent' : 'Partly paid') : step}</span>
          </li>
        );
      })}
    </ol>
  );
}

/* ---------- Signing ---------- */

type Phase = { name: 'idle' } | { name: 'working'; note: string } | { name: 'manual'; request: SignRequest; index: number; prepared: Prepared };

function SignPayment({ payment, treasury, onChange }: { payment: Payment; treasury: Treasury; onChange: () => Promise<unknown> }) {
  const { path } = useSession();
  const toast = useToast();
  const [walletId, setWalletId] = useState(treasury.wallets[0]?.id ?? '');
  const [phase, setPhase] = useState<Phase>({ name: 'idle' });
  const [error, setError] = useState<ApiError | Error | null>(null);
  const wallet = treasury.wallets.find((candidate) => candidate.id === walletId);
  if (!wallet) {
    return <Notice tone="wait" action={<ButtonLink small href="/app/settings#wallets">Open settings</ButtonLink>}>Connect a treasury wallet to pay this.</Notice>;
  }
  const blocked = error instanceof ApiError ? error.details as { code?: string; blocked?: { id: string; name: string; problem: string }[]; payable?: number } | undefined : undefined;

  const send = async (prepared: Prepared, index: number, signedXdr: string): Promise<void> => {
    setPhase({ name: 'working', note: 'Sending to Stellar and waiting for confirmation…' });
    const result = await api<SubmitResult>('POST', path(`/transactions/${prepared.transactions[index].id}/submit`), { signedXdr });
    await onChange();
    if (result.status === 'awaiting_signature' || result.status === 'failed') throw new Error(result.failureMessage ?? 'The network did not accept this payment. No money moved.');
    if (index + 1 < prepared.transactions.length) return signFrom(prepared, index + 1);
    setPhase({ name: 'idle' });
    if (result.status === 'confirmed') toast('Confirmed on Stellar. Receipts are ready.');
  };
  const signFrom = async (prepared: Prepared, index: number): Promise<void> => {
    const transaction = prepared.transactions[index];
    const request = { xdr: transaction.xdr, networkPassphrase: prepared.networkPassphrase, address: transaction.sourceAddress };
    if (wallet.provider === 'manual') return setPhase({ name: 'manual', request, index, prepared });
    const count = prepared.transactions.length > 1 ? ` (${index + 1} of ${prepared.transactions.length})` : '';
    setPhase({ name: 'working', note: `Approve the transaction in ${WALLET_NAMES[wallet.provider]}${count}…` });
    return send(prepared, index, await signWithWallet(wallet.provider, request));
  };
  const start = async (skipUnpayable = false) => {
    setError(null);
    setPhase({ name: 'working', note: 'Checking every recipient and preparing the transaction…' });
    try {
      await signFrom(await api<Prepared>('POST', path(`/payment-requests/${payment.id}/prepare`), { walletId: wallet.id, skipUnpayable }), 0);
    } catch (thrown) {
      setPhase({ name: 'idle' });
      setError(thrown instanceof Error ? thrown : new Error(messageOf(thrown)));
      await onChange();
    }
  };

  return (
    <div className="space-y-3">
      {error && (
        <Notice tone="bad" action={blocked?.payable ? <Button small variant="secondary" onClick={() => start(true)}>Pay the {blocked.payable} who are ready</Button> : undefined}>
          <p className="font-medium">{error.message}</p>
          {blocked?.blocked && <ul className="mt-1 space-y-0.5">{blocked.blocked.slice(0, 6).map((line) => <li key={line.id}>{line.name}: {line.problem}</li>)}</ul>}
        </Notice>
      )}
      <div className="flex flex-wrap items-end gap-2">
        {treasury.wallets.length > 1 && (
          <label className="min-w-40 flex-1 text-sm font-medium">Pay from
            <select className="input mt-1.5" value={walletId} onChange={(event) => setWalletId(event.target.value)}>{treasury.wallets.map((row) => <option key={row.id} value={row.id}>{row.label}</option>)}</select>
          </label>
        )}
        <Button className="flex-1 basis-56" busy={phase.name === 'working'} onClick={() => start()}>
          {phase.name === 'working' ? 'In progress' : <>Sign and pay <Money value={payment.lines.some((line) => line.status === 'paid') ? remaining(payment) : payment.total} currency={payment.currency} /></>}
        </Button>
      </div>
      <p className="text-sm text-soft" aria-live="polite">{phase.name === 'working' ? phase.note : `You will sign with ${wallet.label}. The payment cannot be reversed once Stellar confirms it.`}</p>
      {phase.name === 'manual' && (
        <Dialog title="Sign the payment" onClose={() => setPhase({ name: 'idle' })}>
          <ManualSigning request={phase.request} submit="Send payment" onCancel={() => setPhase({ name: 'idle' })} onSigned={async (xdr) => {
            const { prepared, index } = phase;
            try {
              await send(prepared, index, xdr);
            } catch (thrown) {
              setPhase(phase);
              throw thrown;
            }
          }} />
        </Dialog>
      )}
    </div>
  );
}
const remaining = (payment: Payment) => {
  const open = payment.lines.filter((line) => line.status !== 'paid');
  return sumAmounts(open.map((line) => line.amount));
};

/* ---------- The payment card, shared by the agent chat and the payment page ---------- */

const PREVIEW_ROWS = 6;

export function PaymentView({ id, inChat }: { id: string; inChat?: boolean }) {
  const { path, can } = useSession();
  const resource = useOrgApi<Payment>(`/payment-requests/${id}`);
  const status = resource.data?.status;
  const open = status !== undefined && status !== 'completed' && status !== 'rejected';
  const treasury = useOrgApi<Treasury>(open ? '/wallets' : null);
  const checks = useOrgApi<Preflight>(open && status !== 'processing' ? `/payment-requests/${id}/preflight` : null);
  const { mutate } = resource;

  // While Stellar is confirming, ask the ledger every few seconds.
  useEffect(() => {
    if (status !== 'processing') return;
    const timer = setInterval(() => { void mutate(() => api<Payment>('POST', path(`/payment-requests/${id}/refresh`)), { revalidate: false }).catch(() => {}); }, 4000);
    return () => clearInterval(timer);
  }, [status, id, path, mutate]);

  return (
    <Load of={resource} rows={3}>
      {(payment) => <PaymentBody payment={payment} checks={checks.data} checksError={checks.error?.message} treasury={treasury.data} inChat={inChat} canExecute={can('payments:execute')}
        onChange={async () => {
          // Once a payment is finished there is nothing left to check, and the server says so with an error.
          const next = await mutate();
          if (next && !['completed', 'rejected', 'processing'].includes(next.status)) await Promise.all([treasury.mutate(), checks.mutate()]);
        }} />}
    </Load>
  );
}

function PaymentBody({ payment, checks, checksError, treasury, inChat, canExecute, onChange }: {
  payment: Payment; checks?: Preflight; checksError?: string; treasury?: Treasury; inChat?: boolean; canExecute: boolean; onChange: () => Promise<unknown>;
}) {
  const { path, can } = useSession();
  const { busy, run } = useAction();
  const [rejecting, setRejecting] = useState(false);
  const [all, setAll] = useState(false);
  const lines = all ? payment.lines : payment.lines.slice(0, PREVIEW_ROWS);
  const problem = (lineId: string) => checks?.recipients.find((line) => line.id === lineId)?.problem;
  const post = async (action: string, payload: object = {}) => { await api('POST', path(`/payment-requests/${payment.id}/${action}`), payload); await onChange(); };
  const confirmed = payment.transactions.filter((row) => row.status === 'confirmed');
  const payable = ['approved', 'failed', 'partially_completed'].includes(payment.status);
  const withdrawable = ['draft', 'pending_approval', 'approved', 'failed'].includes(payment.status) && (payment.canApprove || can('payments:create'));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          {inChat ? <h3 className="text-base"><Link href={`/app/payments/${payment.id}`} className="hover:underline">{payment.title}</Link></h3> : <p className="text-sm text-soft">Total</p>}
          <p className={inChat ? 'mt-0.5 text-xl font-semibold tracking-tight' : 'text-3xl font-semibold tracking-tight'}><Money value={payment.total} currency={payment.currency} /></p>
        </div>
        <Status value={payment.status} />
      </div>
      <PaymentTrack status={payment.status} compact={inChat} />

      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
        <div className="col-span-2"><dt className="text-soft">Purpose</dt><dd>{payment.purpose}</dd></div>
        <div><dt className="text-soft">Network</dt><dd>{payment.network}</dd></div>
        <div><dt className="text-soft">{confirmed.length ? 'Fee paid' : 'Maximum fee'}</dt><dd>{confirmed.length ? `${sumAmounts(confirmed.map((row) => row.feeCharged ?? '0'))} XLM` : checks ? `${checks.funds.maxFee} XLM` : '…'}</dd></div>
        {!inChat && <>
          <div><dt className="text-soft">Type</dt><dd>{TYPE_LABEL[payment.type]}</dd></div>
          <div><dt className="text-soft">Reference</dt><dd className="font-mono text-[0.8125rem]">{payment.reference}</dd></div>
          <div><dt className="text-soft">Requested by</dt><dd>{payment.initiatedBy}{payment.origin === 'agent' && ', with the agent'}</dd></div>
          <div><dt className="text-soft">Approval policy</dt><dd>{APPROVAL_LABELS[payment.policyMode]}</dd></div>
        </>}
      </dl>

      <div className="overflow-hidden rounded-xl border border-line">
        <ul className="divide-y divide-line">
          {lines.map((line) => (
            <li key={line.id} className="px-3.5 py-3 sm:px-4">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0"><p className="truncate font-medium">{line.payeeName}</p><Address value={line.address} /></div>
                <div className="flex shrink-0 flex-col items-end gap-1"><Money value={line.amount} currency={payment.currency} className="font-medium" />
                  {line.receiptId ? <Link href={`/app/receipts/${line.receiptId}`} className="link text-sm">Receipt</Link> : line.status !== 'unpaid' && <Status value={line.status} />}
                </div>
              </div>
              {(line.failureReason ?? problem(line.id)) && line.status !== 'paid' && <p className="mt-1 text-sm text-bad">{line.failureReason ?? problem(line.id)}</p>}
            </li>
          ))}
        </ul>
        {payment.lines.length > PREVIEW_ROWS && <button type="button" onClick={() => setAll(!all)} className="link min-h-11 w-full border-t border-line bg-wash text-sm">{all ? 'Show fewer' : `Show all ${payment.lines.length} recipients`}</button>}
      </div>

      {checksError && payment.status !== 'completed' && <Notice tone="wait">{checksError}</Notice>}
      {checks && payment.status !== 'processing' && checks.funds.problems.length > 0 && <Notice tone="wait">{checks.funds.problems.join(' ')}</Notice>}
      {payment.rejectionReason && <Notice tone="bad">Reason given: {payment.rejectionReason}</Notice>}

      {payment.status === 'draft' && can('payments:create') && <Button className="w-full" busy={busy === 'submit'} onClick={() => run('submit', () => post('submit'), 'Sent for approval')}>Send for approval</Button>}
      {payment.status === 'pending_approval' && (payment.canApprove
        ? <div className="flex flex-wrap gap-2"><Button className="flex-1" busy={busy === 'approve'} onClick={() => run('approve', () => post('approve'), 'Approved')}>Approve payment</Button><Button variant="secondary" onClick={() => setRejecting(true)}>Reject</Button></div>
        : <Notice tone="wait">{payment.approvalBlockedReason} Still needed: {payment.outstandingApprovals.join(' and ')}.</Notice>)}
      {payable && (canExecute ? treasury && <SignPayment payment={payment} treasury={treasury} onChange={onChange} /> : <Notice>Approved. An owner or approver can now sign and send it.</Notice>)}
      {payment.status === 'processing' && <Notice>Stellar is confirming this payment. It usually takes a few seconds. Do not pay it again another way.</Notice>}

      {payment.transactions.some((row) => row.explorerUrl) && (
        <ul className="space-y-2 text-sm">{payment.transactions.filter((row) => row.explorerUrl).map((row) => (
          <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-wash px-3 py-2">
            <span className="min-w-0"><span className="block font-mono text-xs break-all">{row.hash}</span><span className="text-soft">{row.status === 'confirmed' ? `Confirmed ${dateTime(row.confirmedAt!)} in ledger ${row.ledger}` : row.failureMessage}</span></span>
            <a href={row.explorerUrl!} target="_blank" rel="noreferrer" className="link inline-flex items-center gap-1">View on Stellar <ExternalLink className="size-3.5" /></a>
          </li>
        ))}</ul>
      )}
      <div className="flex flex-wrap gap-2">
        {confirmed.length > 0 && <a className="link inline-flex min-h-9 items-center gap-1.5 text-sm" href={`/api/v1${path(`/payment-requests/${payment.id}/report.pdf`)}`}><Download className="size-4" />{payment.type === 'payroll' ? 'Payroll report (PDF)' : 'Payment report (PDF)'}</a>}
        {withdrawable && !payment.canApprove && <Button small variant="quiet" onClick={() => setRejecting(true)}>{payment.status === 'draft' ? 'Discard' : 'Withdraw'}</Button>}
      </div>

      {!inChat && payment.decisions.length > 0 && (
        <div><h3 className="mb-2 text-sm">Decisions</h3><ul className="space-y-1.5 text-sm">{payment.decisions.map((row, index) => <li key={index}><span className="font-medium">{row.name}</span> ({row.role}) {row.decision} this on {dateTime(row.at)}{row.note && `: “${row.note}”`}</li>)}</ul></div>
      )}
      {rejecting && (
        <Dialog title={payment.canApprove ? 'Reject this payment?' : 'Withdraw this payment?'} onClose={() => setRejecting(false)}>
          <Form danger submit={payment.canApprove ? 'Reject payment' : 'Withdraw payment'} onCancel={() => setRejecting(false)} onSubmit={async (values) => { await post('reject', values); setRejecting(false); }}>
            <p className="text-soft">{titleCase(payment.type === 'payroll' ? 'the people on it become available for a corrected payroll.' : 'it will not be paid.')} This is recorded in the activity log.</p>
            <TextArea label="Reason" name="note" optional maxLength={500} />
          </Form>
        </Dialog>
      )}
      {inChat && payment.status === 'completed' && <p className="text-sm text-good">All {plural(payment.lines.length, 'payment')} confirmed on Stellar.</p>}
    </div>
  );
}
