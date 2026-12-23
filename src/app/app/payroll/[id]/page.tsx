'use client';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { PaymentTrack, PaymentView, type Preflight } from '@/components/payment';
import { AmountInput, Button, Confirm, DataTable, Dialog, Form, Input, Load, Money, Notice, PageHeader, Panel, Status, useAction } from '@/components/ui';
import { api, type Wire } from '@/lib/api';
import { plural } from '@/lib/format';
import { useOrgApi, useSession } from '@/lib/session';
import type { getPayroll } from '@/server/services/payroll.service';

type Run = Wire<Awaited<ReturnType<typeof getPayroll>>>;
type Item = Run['items'][number];

function Draft({ run, reload }: { run: Run; reload: () => Promise<unknown> }) {
  const { can, path } = useSession();
  const router = useRouter();
  const { busy, run: act } = useAction();
  const [editing, setEditing] = useState<Item | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const checks = useOrgApi<Preflight>(`/payrolls/${run.id}/preflight`);
  const editable = can('payments:create');
  const problem = (id: string) => checks.data?.recipients.find((line) => line.id === id)?.problem;
  const issues = checks.data?.recipients.filter((line) => !line.ok).length ?? 0;
  const refresh = () => Promise.all([reload(), checks.mutate()]);
  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)]">
      <Panel title={plural(run.employees, 'person', 'people')} flush>
        <DataTable caption="People in this payroll" rows={run.items} columns={[
          { head: 'Name', lead: true, cell: (item) => <><span className="font-medium">{item.fullName}</span><span className="block text-sm font-normal text-soft">{item.jobTitle}</span>{problem(item.id) && <span className="block max-w-xs text-sm font-normal text-bad">{problem(item.id)}</span>}</> },
          { head: 'Base', right: true, cell: (item) => <Money value={item.base} /> }, { head: 'Bonus', right: true, cell: (item) => <Money value={item.bonus} /> }, { head: 'Deduction', right: true, cell: (item) => <Money value={item.deduction} /> },
          { head: 'Net pay', right: true, cell: (item) => <Money value={item.net} className="font-medium" /> },
          ...(editable ? [{ head: 'Change', right: true, cell: (item: Item) => <Button small variant="quiet" onClick={() => setEditing(item)}>Edit</Button> }] : []),
        ]} />
      </Panel>
      <Panel className="order-first lg:order-none">
        <div className="space-y-5">
          <div><p className="text-sm text-soft">Total payroll</p><p className="text-3xl font-semibold tracking-tight"><Money value={run.total} currency={run.currency} /></p></div>
          <PaymentTrack status="draft" compact />
          {checks.error ? <Notice tone="wait">{checks.error.message}</Notice> : !checks.data ? <p className="text-sm text-soft">Checking wallets and funds on Stellar…</p> : (
            <dl className="space-y-1.5 text-sm">
              {[['Network', checks.data.network], ['Treasury can spend', checks.data.funds.available ? `${checks.data.funds.available} ${run.currency}` : 'No wallet'], ['Maximum fee', `${checks.data.funds.maxFee} XLM`], ['Wallets ready', `${run.employees - issues} of ${run.employees}`]].map(([label, value]) => <div key={label} className="flex justify-between gap-4"><dt className="text-soft">{label}</dt><dd className="text-right font-medium">{value}</dd></div>)}
            </dl>
          )}
          {checks.data?.funds.problems.map((text) => <Notice key={text} tone="wait">{text}</Notice>)}
          {editable && <div className="space-y-2">
            <Button className="w-full" busy={busy === 'submit'} onClick={() => act('submit', async () => { await api('POST', path(`/payrolls/${run.id}/submit`)); await reload(); }, 'Sent for approval')}>Send for approval</Button>
            <Button className="w-full" variant="quiet" onClick={() => setDiscarding(true)}>Discard draft</Button>
          </div>}
        </div>
      </Panel>
      {editing && (
        <Dialog title={`${editing.fullName}’s pay`} onClose={() => setEditing(null)}>
          <Form submit="Save" onCancel={() => setEditing(null)} onSubmit={async (values) => { await api('PATCH', path(`/payrolls/${run.id}/items/${editing.id}`), values); await refresh(); setEditing(null); }}>
            <div className="grid gap-4 sm:grid-cols-3"><AmountInput label="Base" name="base" defaultValue={editing.base} /><AmountInput label="Bonus" name="bonus" defaultValue={editing.bonus} /><AmountInput label="Deduction" name="deduction" defaultValue={editing.deduction} /></div>
            <Input label="Note" name="note" optional defaultValue={editing.note ?? ''} maxLength={200} />
            {run.employees > 1 && <Button small variant="quiet" className="!px-0 !text-bad hover:!bg-transparent" busy={busy === 'remove'} onClick={() => act('remove', async () => { await api('DELETE', path(`/payrolls/${run.id}/items/${editing.id}`)); await refresh(); setEditing(null); })}>Remove from this payroll</Button>}
          </Form>
        </Dialog>
      )}
      {discarding && <Confirm danger title="Discard this draft?" action="Discard draft" onClose={() => setDiscarding(false)} onConfirm={async () => { await api('DELETE', path(`/payrolls/${run.id}`)); router.push('/app/payroll'); }}>The people on it can be added to a new payroll for the same period.</Confirm>}
    </div>
  );
}

export default function PayrollRunPage() {
  const { id } = useParams<{ id: string }>();
  const resource = useOrgApi<Run>(`/payrolls/${id}`);
  return (
    <Load of={resource}>{(run) => (
      <>
        <PageHeader title={run.title} action={run.status === 'draft' ? <Status value="draft" /> : undefined}>{run.periodLabel}{run.origin === 'agent' && ', prepared with the AI agent'}</PageHeader>
        {run.paymentRequestId ? <div className="mx-auto max-w-3xl"><Panel><PaymentView id={run.paymentRequestId} /></Panel></div> : <Draft run={run} reload={() => resource.mutate()} />}
      </>
    )}</Load>
  );
}
