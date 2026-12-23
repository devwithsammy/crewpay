'use client';
import { useState } from 'react';
import { ConnectWallet } from '@/components/wallet';
import type { Employee } from '@/components/people-forms';
import { Address, Button, ButtonLink, DataTable, Empty, Form, Input, Load, Money, PageHeader, Panel, useToast } from '@/components/ui';
import { api, type Wire } from '@/lib/api';
import { date, FREQUENCY_LABEL } from '@/lib/format';
import { useOrgApi, useSession } from '@/lib/session';
import type { myPayments } from '@/server/services/reports.service';

export default function MyPaymentsPage() {
  const { org, path } = useSession();
  const toast = useToast();
  const profile = useOrgApi<Omit<Employee, 'notes'> | null>('/me/profile');
  const payments = useOrgApi<Wire<Awaited<ReturnType<typeof myPayments>>>>('/me/payments');
  const [connecting, setConnecting] = useState(false);
  return (
    <>
      <PageHeader title="My payments">What {org.name} has paid you, with a receipt for each.</PageHeader>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <Panel title="Payments" flush><Load of={payments}>{(rows) => rows.length ? <DataTable caption="My payments" rows={rows} columns={[
          { head: 'For', lead: true, cell: (row) => <span className="font-medium">{row.description}</span> }, { head: 'Date', cell: (row) => date(row.date) }, { head: 'Amount', right: true, cell: (row) => <Money value={row.amount} currency={row.currency} className="font-medium" /> },
          { head: 'Receipt', right: true, cell: (row) => row.receiptId && <ButtonLink small variant="quiet" href={`/app/receipts/${row.receiptId}`}>Open</ButtonLink> },
        ]} /> : <Empty title="No payments yet">Payments appear here once Stellar confirms them.</Empty>}</Load></Panel>
        <Panel title="My details"><Load of={profile} rows={3}>{(me) => me ? (
          <div className="space-y-5">
            <dl className="space-y-3"><div><dt className="text-sm text-soft">Role</dt><dd>{me.jobTitle}</dd></div><div><dt className="text-sm text-soft">Pay</dt><dd><Money value={me.amount} currency={me.currency} /> {FREQUENCY_LABEL[me.frequency].toLowerCase()}</dd></div><div><dt className="text-sm text-soft">Paid to</dt><dd>{me.walletAddress ? <Address value={me.walletAddress} /> : <span className="text-wait">Add a wallet to get paid</span>}</dd></div></dl>
            <Button variant="secondary" className="w-full" onClick={() => setConnecting(true)}>Connect my wallet</Button>
            <div className="border-t border-line pt-5"><Form key={me.walletAddress} submit="Save details" onSubmit={async (values) => { await api('PATCH', path('/me/profile'), values); await profile.mutate(); toast('Details saved'); }}>
              <Input label="Full name" name="fullName" defaultValue={me.fullName} maxLength={120} />
              <Input label="Stellar wallet address" name="walletAddress" defaultValue={me.walletAddress ?? ''} placeholder="G…" spellCheck={false} autoComplete="off" hint="Public address only. It must hold a little XLM and accept USDC." />
            </Form></div>
          </div>
        ) : <p className="text-soft">Your account is not linked to a team profile yet. Ask an admin to invite you from your entry on the Team page.</p>}</Load></Panel>
      </div>
      {connecting && <ConnectWallet purpose="personal" onClose={() => setConnecting(false)} onConnected={() => { void profile.mutate(); toast('Wallet connected'); }} />}
    </>
  );
}
