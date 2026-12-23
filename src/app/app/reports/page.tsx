'use client';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { CategoryBars, MonthlyChart } from '@/components/charts';
import { FilterBar, toQuery, type Filters } from '@/components/report-filters';
import { buttonClass, DataTable, Empty, Load, Money, PageHeader, Panel, Status } from '@/components/ui';
import type { Wire } from '@/lib/api';
import { date, plural } from '@/lib/format';
import { useOrgApi, useSession } from '@/lib/session';
import type { listPayrolls } from '@/server/services/payroll.service';
import type { ExpenseReport } from '@/server/services/reports.service';

export default function ReportsPage() {
  const { path } = useSession();
  const [filters, setFilters] = useState<Filters>(() => ({ currency: 'USDC', from: `${new Date().getFullYear()}-01-01` }));
  const query = toQuery(filters);
  const report = useOrgApi<Wire<ExpenseReport>>(`/expenses?${query}`);
  const payrolls = useOrgApi<Wire<Awaited<ReturnType<typeof listPayrolls>>>>('/payrolls');
  const executed = payrolls.data?.filter((run) => run.executedAt && run.paymentRequestId) ?? [];
  return (
    <>
      <PageHeader title="Reports" action={<><a className={buttonClass('secondary')} href={`/api/v1${path(`/reports/expenses.csv?${query}`)}`}><Download className="size-4" />CSV</a><a className={buttonClass('primary')} href={`/api/v1${path(`/reports/expenses.pdf?${query}`)}`}><Download className="size-4" />PDF report</a></>}>Where the money went, and how much of it is verified on Stellar.</PageHeader>
      <FilterBar filters={filters} onChange={setFilters} show={['category', 'source', 'payee']} />
      <Load of={report} rows={7}>{(data) => (
        <div className="space-y-5">
          <dl className="panel grid grid-cols-2 gap-px overflow-hidden bg-line lg:grid-cols-4">
            {([['Total spent', data.total], ['Confirmed on Stellar', data.verified], ['Entered manually', data.manual], ['Sample data', data.sample]] as const).map(([label, value]) => <div key={label} className="bg-white p-4 sm:p-5"><dt className="text-sm text-soft">{label}</dt><dd className="mt-0.5 text-xl font-semibold tracking-tight sm:text-2xl"><Money value={value} /></dd></div>)}
          </dl>
          {data.count ? <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]"><Panel title={`Spending by month (${data.currency})`}><MonthlyChart rows={data.byMonth} currency={data.currency} /></Panel><Panel title="By category"><CategoryBars rows={data.byCategory} currency={data.currency} /></Panel></div> : <Panel><Empty title="Nothing in this range">Widen the dates or clear a filter.</Empty></Panel>}
        </div>
      )}</Load>
      <Panel title="Payroll reports" flush className="mt-5">{executed.length ? <DataTable caption="Payroll reports" rows={executed} href={(run) => `/app/payroll/${run.id}`} columns={[
        { head: 'Payroll', lead: true, cell: (run) => run.title }, { head: 'People', cell: (run) => plural(run.employees, 'person', 'people') }, { head: 'Executed', cell: (run) => date(run.executedAt!) }, { head: 'Status', cell: (run) => <Status value={run.status} /> },
        { head: 'Total', right: true, cell: (run) => <Money value={run.total} currency={run.currency} /> }, { head: 'Report', right: true, cell: (run) => <a className="link inline-flex min-h-9 items-center gap-1" href={`/api/v1${path(`/payment-requests/${run.paymentRequestId}/report.pdf`)}`}><Download className="size-4" />PDF</a> },
      ]} /> : <Empty title="No payroll reports yet">Each payroll you execute gets a report with every payment and receipt number.</Empty>}</Panel>
    </>
  );
}
