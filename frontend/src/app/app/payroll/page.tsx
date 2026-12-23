'use client';
import { Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { Employee } from '@/components/people-forms';
import { Button, ButtonLink, DataTable, Dialog, Empty, Form, Input, Load, Money, Notice, PageHeader, Panel, Select, Status, useToast } from '@/components/ui';
import { api, type Wire } from '@/lib/api';
import { date, FREQUENCY_LABEL, plural } from '@/lib/format';
import { useOrgApi, useSession } from '@/lib/session';
import type { createPayroll, listPayrolls } from '@crewpay/backend/contract';
import type { Currency, Frequency } from '@crewpay/shared/constants';
import { sumAmounts } from '@crewpay/shared/money';
import { currentPeriod } from '@crewpay/shared/period';

function NewPayroll({ onClose }: { onClose: () => void }) {
  const { path } = useSession();
  const router = useRouter();
  const toast = useToast();
  const team = useOrgApi<Employee[]>('/employees');
  const [frequency, setFrequency] = useState<Frequency>('monthly');
  const [currency, setCurrency] = useState<Currency>('USDC');
  const [kind, setKind] = useState<'regular' | 'bonus'>('regular');
  const [left, setLeft] = useState<Set<string>>(new Set());
  return (
    <Dialog wide title="New payroll" onClose={onClose}>
      <Load of={team}>{(everyone) => {
        const eligible = everyone.filter((person) => person.status === 'active' && person.currency === currency && person.walletAddress && (kind === 'bonus' || frequency === 'one_time' || person.frequency === frequency));
        const missing = everyone.filter((person) => person.status === 'active' && person.currency === currency && !person.walletAddress);
        const chosen = eligible.filter((person) => !left.has(person.id));
        const toggle = (id: string) => setLeft((current) => { const next = new Set(current); if (!next.delete(id)) next.add(id); return next; });
        return (
          <Form submit={`Create draft for ${plural(chosen.length, 'person', 'people')}`} disabled={!chosen.length} onCancel={onClose} onSubmit={async ({ period, bonus }) => {
            const run = await api<Wire<Awaited<ReturnType<typeof createPayroll>>>>('POST', path('/payrolls'), {
              frequency, currency, kind, period, employeeIds: chosen.map((person) => person.id),
              ...(kind === 'bonus' && { adjustments: chosen.map((person) => ({ employeeId: person.id, bonus })) }),
            });
            if (run.excluded.length) toast(`Left out: ${run.excluded.map((row) => `${row.name} (${row.reason.toLowerCase()})`).join(', ')}`);
            router.push(`/app/payroll/${run.id}`);
          }}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Select label="Type" name="kind" value={kind} onChange={(event) => setKind(event.target.value as typeof kind)} options={[{ value: 'regular', label: 'Regular pay' }, { value: 'bonus', label: 'Bonus' }]} />
              <Select label="Schedule" name="frequency" value={frequency} onChange={(event) => setFrequency(event.target.value as Frequency)} options={Object.entries(FREQUENCY_LABEL).map(([value, label]) => ({ value, label }))} />
              <Input key={frequency} label="Pay period" name="period" defaultValue={currentPeriod(frequency)} {...(frequency === 'one_time' ? { type: 'date' } : { hint: frequency === 'monthly' ? 'Year and month, like 2026-12' : 'Year and week, like 2026-W52' })} />
              <Select label="Currency" name="currency" value={currency} onChange={(event) => setCurrency(event.target.value as Currency)} options={['USDC', 'XLM']} />
              {kind === 'bonus' && <Input label="Bonus for each person" name="bonus" inputMode="decimal" placeholder="0.00" hint="You can change each amount on the next screen." />}
            </div>
            {eligible.length ? (
              <fieldset className="overflow-hidden rounded-xl border border-line"><legend className="sr-only">People to include</legend>
                <div className="max-h-72 divide-y divide-line overflow-y-auto">{eligible.map((person) => <label key={person.id} className="flex min-h-13 items-center gap-3 px-4 py-2 hover:bg-wash"><input type="checkbox" className="size-5 accent-blue" checked={!left.has(person.id)} onChange={() => toggle(person.id)} /><span className="min-w-0 flex-1 truncate">{person.fullName}</span>{kind === 'regular' && <Money value={person.amount} currency={person.currency} />}</label>)}</div>
                {kind === 'regular' && <p className="flex justify-between border-t border-line bg-wash px-4 py-3 font-medium"><span>Total</span><Money value={sumAmounts(chosen.map((person) => person.amount))} currency={currency} /></p>}
              </fieldset>
            ) : <Notice tone="wait">Nobody active is paid in {currency} on this schedule.</Notice>}
            {missing.length > 0 && <Notice tone="wait">Without a wallet address, so not included: {missing.map((person) => person.fullName).join(', ')}.</Notice>}
          </Form>
        );
      }}</Load>
    </Dialog>
  );
}

export default function PayrollPage() {
  const { can } = useSession();
  const runs = useOrgApi<Wire<Awaited<ReturnType<typeof listPayrolls>>>>('/payrolls');
  const [creating, setCreating] = useState(false);
  const create = can('payments:create') && <Button onClick={() => setCreating(true)}><Plus className="size-4" />New payroll</Button>;
  return (
    <>
      <PageHeader title="Payroll" action={create}>Pay the whole team in one approval and one signature.</PageHeader>
      <Panel flush><Load of={runs}>{(rows) => rows.length ? <DataTable caption="Payroll runs" rows={rows} href={(run) => `/app/payroll/${run.id}`} columns={[
        { head: 'Payroll', lead: true, cell: (run) => run.title }, { head: 'Period', cell: (run) => run.periodLabel }, { head: 'People', cell: (run) => run.employees },
        { head: 'Status', cell: (run) => <Status value={run.status} /> }, { head: 'Executed', cell: (run) => run.executedAt ? date(run.executedAt) : 'Not yet' },
        { head: 'Total', right: true, cell: (run) => <Money value={run.total} currency={run.currency} className="font-medium" /> },
      ]} /> : <Empty title="No payroll runs yet" action={create || <ButtonLink variant="secondary" href="/app/team">View team</ButtonLink>}>Create a run and CrewPay fills in everyone’s pay for you.</Empty>}</Load></Panel>
      {creating && <NewPayroll onClose={() => setCreating(false)} />}
    </>
  );
}
