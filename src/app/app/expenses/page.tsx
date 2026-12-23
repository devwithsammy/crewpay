'use client';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { FilterBar, toQuery, type Filters } from '@/components/report-filters';
import { AmountInput, Button, Confirm, DataTable, Dialog, Empty, Form, Input, Load, Money, PageHeader, Panel, Select, useToast } from '@/components/ui';
import { api, type Wire } from '@/lib/api';
import { calendarDate, plural } from '@/lib/format';
import { useOrgApi, useSession } from '@/lib/session';
import type { ExpenseReport } from '@/server/services/reports.service';
import { CATEGORIES, CURRENCIES } from '@/shared/constants';

type Expense = Wire<ExpenseReport['expenses'][number]>;
const SOURCES = { onchain: 'Confirmed on Stellar', manual: 'Entered manually', sample: 'Sample data' };

export default function ExpensesPage() {
  const { can, path } = useSession();
  const toast = useToast();
  const [filters, setFilters] = useState<Filters>({ currency: 'USDC' });
  const report = useOrgApi<Wire<ExpenseReport>>(`/expenses?${toQuery(filters)}`);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<Expense | null>(null);
  const [limit, setLimit] = useState(50);
  return (
    <>
      <PageHeader title="Expenses" action={can('expenses:manage') && <Button onClick={() => setAdding(true)}><Plus className="size-4" />Record expense</Button>}>Payments made here are added once Stellar confirms them. Record anything you paid elsewhere by hand.</PageHeader>
      <FilterBar filters={filters} onChange={setFilters} show={['category', 'source', 'payee']} />
      <Panel flush title={report.data && plural(report.data.count, 'record')} action={report.data && <Money value={report.data.total} currency={report.data.currency} className="font-semibold" />}>
        <Load of={report}>{(data) => data.expenses.length ? <>
          <DataTable caption="Expenses" rows={data.expenses.slice(0, limit)} columns={[
            { head: 'Description', lead: true, cell: (row) => <>{row.paymentRequestId ? <Link href={`/app/payments/${row.paymentRequestId}`} className="font-medium hover:underline">{row.description}</Link> : <span className="font-medium">{row.description}</span>}{row.payeeName && <span className="block text-sm font-normal text-soft">{row.payeeName}</span>}</> },
            { head: 'Category', cell: (row) => row.category }, { head: 'Date', cell: (row) => calendarDate(row.date) }, { head: 'Source', cell: (row) => <span className={row.source === 'onchain' ? 'text-good' : 'text-soft'}>{SOURCES[row.source]}</span> },
            { head: 'Amount', right: true, cell: (row) => <span className="inline-flex items-center gap-2"><Money value={row.amount} className="font-medium" />{row.source === 'manual' && can('expenses:manage') && <Button small variant="quiet" onClick={() => setDeleting(row)}>Delete</Button>}</span> },
          ]} />
          {data.expenses.length > limit && <button type="button" onClick={() => setLimit(limit + 100)} className="link min-h-12 w-full border-t border-line text-sm">Show more</button>}
        </> : <Empty title="No expenses found">{data.filters.from || data.filters.category || data.filters.source ? 'Nothing matches these filters.' : 'Your first confirmed payment will appear here.'}</Empty>}</Load>
      </Panel>
      {adding && <Dialog title="Record an expense" onClose={() => setAdding(false)}><p className="mb-4 text-soft">For costs paid outside CrewPay. No money moves.</p><Form submit="Record expense" onCancel={() => setAdding(false)} onSubmit={async (values) => { await api('POST', path('/expenses'), values); await report.mutate(); setAdding(false); toast('Expense recorded'); }}>
        <Input label="Description" name="description" maxLength={200} /><Input label="Paid to" name="payeeName" optional maxLength={120} />
        <div className="grid grid-cols-2 gap-4"><AmountInput label="Amount" name="amount" /><Select label="Currency" name="currency" options={CURRENCIES} /><Select label="Category" name="category" defaultValue="Operations" options={CATEGORIES} /><Input label="Date" name="date" type="date" defaultValue={new Date().toISOString().slice(0, 10)} /></div>
      </Form></Dialog>}
      {deleting && <Confirm danger title="Delete this expense?" action="Delete expense" onClose={() => setDeleting(null)} onConfirm={async () => { await api('DELETE', path(`/expenses/${deleting.id}`)); await report.mutate(); }}>“{deleting.description}” will be removed from your totals. The deletion is kept in the activity log.</Confirm>}
    </>
  );
}
