'use client';
import { ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { FilterBar, toQuery, type Filters } from '@/components/report-filters';
import { DataTable, Empty, Load, Money, PageHeader, Panel, Status } from '@/components/ui';
import type { Wire } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { useOrgApi } from '@/lib/session';
import type { listRequests } from '@/server/services/payments.service';
import type { listTransactions } from '@/server/services/reports.service';

export default function TransactionsPage() {
  const [filters, setFilters] = useState<Filters>({});
  const transactions = useOrgApi<Wire<Awaited<ReturnType<typeof listTransactions>>>>(`/transactions?${toQuery(filters)}`);
  const requests = useOrgApi<Wire<Awaited<ReturnType<typeof listRequests>>>>('/payment-requests');
  const open = requests.data?.filter((row) => !['completed', 'rejected'].includes(row.status)) ?? [];
  return (
    <>
      <PageHeader title="Transactions">Every transaction prepared for or sent to Stellar, with its real status from the ledger.</PageHeader>
      {open.length > 0 && <Panel title="Payments in progress" flush className="mb-6"><DataTable caption="Payments in progress" rows={open} href={(row) => `/app/payments/${row.id}`} columns={[
        { head: 'Payment', lead: true, cell: (row) => row.title }, { head: 'Reference', cell: (row) => <span className="font-mono text-[0.8125rem]">{row.reference}</span> }, { head: 'Recipients paid', cell: (row) => `${row.paid} of ${row.recipients}` },
        { head: 'Status', cell: (row) => <Status value={row.status} /> }, { head: 'Total', right: true, cell: (row) => <Money value={row.total} currency={row.currency} className="font-medium" /> },
      ]} /></Panel>}
      <FilterBar filters={filters} onChange={setFilters} show={['status', 'payee']} />
      <Panel title="On Stellar" flush><Load of={transactions}>{(rows) => rows.length ? <DataTable caption="Stellar transactions" rows={rows} href={(row) => `/app/payments/${row.paymentRequestId}`} columns={[
        { head: 'Payment', lead: true, cell: (row) => row.title }, { head: 'To', cell: (row) => `${row.recipients.join(', ')}${row.payments > 3 ? ` and ${row.payments - 3} more` : ''}` },
        { head: 'When', cell: (row) => dateTime(row.confirmedAt ?? row.createdAt) }, { head: 'Status', cell: (row) => <Status value={row.status} /> },
        { head: 'Amount', right: true, cell: (row) => <Money value={row.total} currency={row.currency} className="font-medium" /> },
        { head: 'Proof', right: true, cell: (row) => row.explorerUrl ? <a className="link inline-flex min-h-9 items-center gap-1 font-mono text-[0.8125rem]" href={row.explorerUrl} target="_blank" rel="noreferrer">{row.hash.slice(0, 8)}…<ExternalLink className="size-3.5" /></a> : <span className="text-sm text-soft">Not on ledger</span> },
      ]} /> : <Empty title="No transactions found">{Object.values(filters).some(Boolean) ? 'Nothing matches these filters.' : 'Approve a payment and sign it to see it here.'}</Empty>}</Load></Panel>
    </>
  );
}
