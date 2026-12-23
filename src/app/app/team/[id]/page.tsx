'use client';
import { Pencil, Send, UserPlus } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { InviteLink } from '@/components/invite-link';
import { EmployeeDialog, PayDialog, type Employee } from '@/components/people-forms';
import { Address, Button, DataTable, Empty, Load, Money, PageHeader, Panel, Status, useAction, useToast } from '@/components/ui';
import { api, type Wire } from '@/lib/api';
import { calendarDate, date, FREQUENCY_LABEL, titleCase } from '@/lib/format';
import { useOrgApi, useSession } from '@/lib/session';
import type { ExpenseReport } from '@/server/services/reports.service';

type Detail = Employee & { payments: Wire<ExpenseReport['expenses']>; totalPaid: string };

export default function EmployeePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const toast = useToast();
  const { can, path } = useSession();
  const { busy, run } = useAction();
  const resource = useOrgApi<Detail>(`/employees/${id}`);
  const [dialog, setDialog] = useState<'edit' | 'pay' | null>(null);
  const [link, setLink] = useState<string | null>(null);
  return (
    <Load of={resource}>{(person) => (
      <>
        <PageHeader title={person.fullName} action={<>
          {can('members:manage') && !person.hasAccount && <Button variant="secondary" busy={busy === 'invite'} onClick={() => run('invite', async () => setLink((await api<{ url: string }>('POST', path('/invitations'), { role: 'member', employeeId: id })).url))}><UserPlus className="size-4" />Invite</Button>}
          {can('employees:manage') && <Button variant="secondary" onClick={() => setDialog('edit')}><Pencil className="size-4" />Edit</Button>}
          {can('payments:create') && person.status === 'active' && <Button onClick={() => setDialog('pay')} disabled={!person.walletAddress}><Send className="size-4" />Pay</Button>}
        </>}>{person.jobTitle}{person.department && `, ${person.department}`}</PageHeader>
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.8fr)]">
          <Panel title="Details" action={<Status value={person.status} />}>
            <dl className="space-y-3.5">
              {[
                ['Pay', <><Money key="pay" value={person.amount} currency={person.currency} className="font-medium" /> {FREQUENCY_LABEL[person.frequency].toLowerCase()}</>],
                ['Type', titleCase(person.employmentType)], ['Email', person.email],
                ['Wallet', person.walletAddress ? <><Address value={person.walletAddress} />{person.walletConfirmed && <span className="block text-sm text-good">Confirmed by {person.fullName.split(' ')[0]}</span>}</> : <span className="text-wait">Missing. They cannot be paid until it is added.</span>],
                ['Payment description', person.paymentDescription ?? 'None'], ['Notes', person.notes ?? 'None'], ['Added', date(person.createdAt)],
              ].map(([label, value]) => <div key={label as string}><dt className="text-sm text-soft">{label}</dt><dd className="break-words">{value}</dd></div>)}
            </dl>
          </Panel>
          <Panel title="Payment history" flush action={<span className="text-sm text-soft"><Money value={person.totalPaid} currency={person.currency} /> confirmed</span>}>
            {person.payments.length ? <DataTable caption="Payments" rows={person.payments} columns={[
              { head: 'Description', lead: true, cell: (row) => row.paymentRequestId ? <Link className="font-medium hover:underline" href={`/app/payments/${row.paymentRequestId}`}>{row.description}</Link> : <span className="font-medium">{row.description}</span> },
              { head: 'Date', cell: (row) => calendarDate(row.date) }, { head: 'Source', cell: (row) => row.source === 'onchain' ? 'Stellar' : titleCase(row.source) },
              { head: 'Amount', right: true, cell: (row) => <Money value={row.amount} currency={row.currency} /> },
            ]} /> : <Empty title="No payments yet">Confirmed payments to {person.fullName} appear here.</Empty>}
          </Panel>
        </div>
        {dialog === 'edit' && <EmployeeDialog employee={person} onClose={() => setDialog(null)} onSaved={async () => { await resource.mutate(); toast('Changes saved'); }} />}
        {dialog === 'pay' && <PayDialog payee={{ type: 'employee', id, name: person.fullName, amount: person.amount, currency: person.currency, description: person.paymentDescription }} onClose={() => setDialog(null)} onCreated={(payment) => router.push(`/app/payments/${payment}`)} />}
        {link && <InviteLink url={link} email={person.email} onClose={() => setLink(null)} />}
      </>
    )}</Load>
  );
}
