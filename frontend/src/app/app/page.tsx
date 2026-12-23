'use client';
import { ArrowRight, ArrowUp } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { CategoryBars, MonthlyChart } from '@/components/charts';
import type { Treasury } from '@/components/payment';
import { ButtonLink, Empty, Load, Money, Notice, Panel, Status } from '@/components/ui';
import type { Wire } from '@/lib/api';
import { date, plural } from '@/lib/format';
import { useOrgApi, useSession } from '@/lib/session';
import type { dashboard } from '@crewpay/backend/contract';
import type { Currency } from '@crewpay/shared/constants';
import { formatMoney } from '@crewpay/shared/money';

type Dashboard = Wire<Awaited<ReturnType<typeof dashboard>>>;

function TreasuryPanel({ treasury }: { treasury: Treasury }) {
  const { can } = useSession();
  return (
    <section className="on-navy rounded-2xl bg-navy p-5 text-white sm:p-7" aria-labelledby="balance">
      <h2 id="balance" className="text-sm font-medium text-mist">Treasury balance</h2>
      {!treasury.wallets.length ? (
        <><p className="mt-2 max-w-sm text-lg">Connect a wallet to see your balance and pay your team.</p>{can('wallets:manage') ? <ButtonLink href="/app/settings#wallets" className="mt-4">Connect wallet</ButtonLink> : <p className="mt-2 text-sm text-mist">An owner can do this in Settings.</p>}</>
      ) : treasury.totals ? (
        <><p className="mt-1 text-[clamp(2.25rem,8vw,3.25rem)] leading-tight font-semibold tracking-tight"><Money value={treasury.totals.USDC} currency="USDC" /></p><p className="text-mist"><Money value={treasury.totals.XLM} currency="XLM" /> for network fees</p></>
      ) : <p className="mt-2 text-lg">Balances are unavailable because the Stellar network could not be reached. Try again shortly.</p>}
      {treasury.wallets.length > 0 && <p className="mt-5 border-t border-navy-3 pt-4 text-sm text-mist">Read live from {treasury.network.label} across {plural(treasury.wallets.length, 'wallet')}</p>}
    </section>
  );
}

function AskAgent() {
  const router = useRouter();
  const [text, setText] = useState('');
  const go = (question: string) => router.push(`/app/agent?ask=${encodeURIComponent(question)}`);
  return (
    <section className="panel flex flex-col justify-between gap-5 p-5 sm:p-7" aria-labelledby="ask">
      <div><h2 id="ask" className="text-lg">What do you need done?</h2><p className="text-soft">The agent prepares it. You approve and sign.</p></div>
      <div>
        <form className="relative" onSubmit={(event: FormEvent) => { event.preventDefault(); if (text.trim()) go(text.trim()); }}>
          <input aria-label="Ask the agent" className="input !min-h-13 !pr-14" placeholder="Pay everyone their salaries" value={text} onChange={(event) => setText(event.target.value)} maxLength={500} />
          <button aria-label="Send to the agent" className="absolute top-1 right-1 grid size-11 place-items-center rounded-lg bg-blue text-white hover:bg-blue-deep"><ArrowUp className="size-5" /></button>
        </form>
        <div className="mt-2 flex flex-wrap gap-x-4">{['Show unpaid invoices', 'What did we spend this month?'].map((question) => <button key={question} type="button" onClick={() => go(question)} className="link min-h-9 text-sm">{question}</button>)}</div>
      </div>
    </section>
  );
}

function Setup({ data }: { data: Dashboard }) {
  const { can } = useSession();
  const steps = [
    { done: data.treasury.wallets.length > 0, label: 'Connect a treasury wallet', href: '/app/settings#wallets' },
    { done: data.activeEmployees > 0, label: 'Add your team and what they earn', href: '/app/team' },
    { done: data.recent.length > 0 || data.pending.count > 0, label: 'Run your first payroll', href: '/app/payroll' },
  ];
  if (!can('org:manage') || steps.every((step) => step.done)) return null;
  return (
    <Panel title="Get set up" flush><ol className="divide-y divide-line">{steps.map((step, index) => (
      <li key={step.href}><Link href={step.href} className="flex min-h-13 items-center gap-3 px-5 hover:bg-wash"><span className={`grid size-6 place-items-center rounded-full text-xs font-semibold ${step.done ? 'bg-good-wash text-good' : 'bg-blue-wash text-blue-deep'}`}>{step.done ? '✓' : index + 1}</span><span className={step.done ? 'text-soft line-through' : 'font-medium'}>{step.label}</span>{!step.done && <ArrowRight className="ml-auto size-4 text-soft" />}</Link></li>
    ))}</ol></Panel>
  );
}

export default function OverviewPage() {
  const router = useRouter();
  const { can } = useSession();
  const finance = can('finance:view');
  const [currency, setCurrency] = useState<Currency>('USDC');
  const resource = useOrgApi<Dashboard>(finance ? `/dashboard?currency=${currency}` : null);
  useEffect(() => { if (!finance) router.replace('/app/me'); }, [finance, router]);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3"><h1 className="text-[1.625rem]">Overview</h1>
        <div role="group" aria-label="Currency" className="flex rounded-[9px] border border-line bg-white p-0.5">{(['USDC', 'XLM'] as const).map((code) => <button key={code} type="button" aria-pressed={currency === code} onClick={() => setCurrency(code)} className="min-h-9 rounded-[7px] px-3.5 text-sm font-medium text-soft aria-pressed:bg-navy aria-pressed:text-white">{code}</button>)}</div>
      </div>
      <Load of={resource} rows={8}>
        {(data) => {
          const { totals } = data;
          const stats = [
            { label: 'Total spent', value: totals.paid, note: `${formatMoney(totals.verified)} confirmed on Stellar`, href: '/app/expenses' },
            { label: 'Payroll', value: totals.payroll, note: plural(data.activeEmployees, 'active person', 'active people'), href: '/app/payroll' },
            { label: 'Vendors', value: totals.vendors, note: 'Paid invoices', href: '/app/invoices' },
            { label: 'Pending payments', value: data.pending.amount, note: `${plural(data.pending.count, 'payment')} not yet sent`, href: '/app/transactions' },
            { label: 'Outstanding invoices', value: data.invoices.amount, note: data.invoices.overdue ? `${data.invoices.overdue} overdue` : plural(data.invoices.count, 'open invoice'), href: '/app/invoices' },
          ];
          return (
            <>
              {totals.sample !== '0.00' && <Notice>This demo includes {formatMoney(totals.sample, currency)} of sample history with no Stellar transaction behind it. Balances and new payments come live from {data.treasury.network.label}.</Notice>}
              <div className="grid gap-5 lg:grid-cols-2"><TreasuryPanel treasury={data.treasury} /><AskAgent /></div>
              <Setup data={data} />
              <dl className="panel grid grid-cols-2 gap-px overflow-hidden bg-line lg:grid-cols-5">
                {stats.map((stat) => <Link key={stat.label} href={stat.href} className="bg-white p-4 first:col-span-2 hover:bg-wash lg:first:col-span-1"><dt className="text-sm text-soft">{stat.label}</dt><dd className="mt-0.5 text-xl font-semibold tracking-tight"><Money value={stat.value} /></dd><dd className="mt-0.5 text-[0.8125rem] text-soft">{stat.note}</dd></Link>)}
              </dl>
              <div className="grid gap-5 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
                <Panel title={`Monthly spending (${currency})`}><MonthlyChart rows={data.byMonth} currency={currency} /></Panel>
                <Panel title="By category, last 6 months">{data.byCategory.length ? <CategoryBars rows={data.byCategory.slice(0, 6)} currency={currency} /> : <p className="text-soft">Categories appear after your first payment.</p>}</Panel>
              </div>
              <div className="grid gap-5 lg:grid-cols-2">
                <Panel title="Needs attention" flush>{data.pending.items.length ? <ul className="divide-y divide-line">{data.pending.items.map((item) => <li key={item.id}><Link href={`/app/payments/${item.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-wash"><span className="min-w-0"><span className="block truncate font-medium">{item.title}</span><Money value={item.total} currency={item.currency} className="text-sm text-soft" /></span><Status value={item.status} /></Link></li>)}</ul> : <Empty title="All caught up">Payments waiting for approval or a signature show up here.</Empty>}</Panel>
                <Panel title="Recent transactions" flush action={<Link href="/app/transactions" className="link text-sm">View all</Link>}>{data.recent.length ? <ul className="divide-y divide-line">{data.recent.map((item) => <li key={item.id}><Link href={`/app/payments/${item.paymentRequestId}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-wash"><span className="min-w-0"><span className="block truncate font-medium">{item.title}</span><span className="text-sm text-soft">{date(item.confirmedAt ?? item.createdAt)}</span></span><span className="flex flex-col items-end gap-1"><Money value={item.total} currency={item.currency} className="font-medium" /><Status value={item.status} /></span></Link></li>)}</ul> : <Empty title="No transactions yet">Payments you sign and send on Stellar are listed here.</Empty>}</Panel>
              </div>
            </>
          );
        }}
      </Load>
    </div>
  );
}
