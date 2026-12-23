'use client';
import { ArrowLeftRight, BarChart3, FileText, LayoutDashboard, LogOut, Menu, Receipt, Settings, Sparkles, User, Users, WalletCards, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { SessionProvider, useSession } from '@/lib/session';
import type { Permission } from '@crewpay/shared/permissions';
import { Logo } from './logo';
import { Button, Dialog, Form, Input, Notice, ToastProvider } from './ui';

const NAV: { href: string; label: string; icon: typeof Users; needs: Permission; hideFrom?: Permission }[] = [
  { href: '/app', label: 'Overview', icon: LayoutDashboard, needs: 'finance:view' },
  { href: '/app/me', label: 'My payments', icon: User, needs: 'self:view', hideFrom: 'finance:view' },
  { href: '/app/agent', label: 'AI Agent', icon: Sparkles, needs: 'self:view' },
  { href: '/app/team', label: 'Team', icon: Users, needs: 'finance:view' },
  { href: '/app/payroll', label: 'Payroll', icon: WalletCards, needs: 'finance:view' },
  { href: '/app/invoices', label: 'Invoices', icon: FileText, needs: 'finance:view' },
  { href: '/app/expenses', label: 'Expenses', icon: Receipt, needs: 'finance:view' },
  { href: '/app/transactions', label: 'Transactions', icon: ArrowLeftRight, needs: 'finance:view' },
  { href: '/app/reports', label: 'Reports', icon: BarChart3, needs: 'finance:view' },
  { href: '/app/settings', label: 'Settings', icon: Settings, needs: 'self:view' },
];
const isActive = (href: string, path: string) => (href === '/app' ? path === href : path.startsWith(href));

function NewOrg({ onDone }: { onDone: (id: string) => Promise<void> | void }) {
  return (
    <Form submit="Create organization" onSubmit={async (values) => { const org = await api<{ id: string }>('POST', '/organizations', values); await onDone(org.id); }}>
      <Input label="Organization name" name="name" placeholder="Acme Studio" maxLength={120} autoFocus />
    </Form>
  );
}

function OrgSwitcher() {
  const { org, organizations, switchOrg, reload } = useSession();
  const [creating, setCreating] = useState(false);
  return (
    <>
      <label className="block"><span className="sr-only">Organization</span>
        <select value={org.id} onChange={(event) => (event.target.value === 'new' ? setCreating(true) : switchOrg(event.target.value))} className="min-h-11 w-full truncate rounded-[9px] border border-navy-3 bg-navy-2 px-3 text-sm font-medium text-white">
          {organizations.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
          <option value="new">New organization…</option>
        </select>
      </label>
      {creating && <Dialog title="New organization" onClose={() => setCreating(false)}><div className="text-ink"><NewOrg onDone={async (id) => { await reload(); switchOrg(id); setCreating(false); }} /></div></Dialog>}
    </>
  );
}

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const path = usePathname();
  const { can, user, signOut, network } = useSession();
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <nav aria-label="Main" className="flex-1 space-y-0.5 overflow-y-auto py-4">
        {NAV.filter((item) => can(item.needs) && !(item.hideFrom && can(item.hideFrom))).map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} onClick={onNavigate} aria-current={isActive(href, path) ? 'page' : undefined}
            className="flex min-h-11 items-center gap-3 rounded-[9px] px-3 font-medium text-mist hover:bg-navy-2 hover:text-white aria-[current=page]:bg-navy-3 aria-[current=page]:text-white">
            <Icon className="size-[18px]" aria-hidden />{label}
          </Link>
        ))}
      </nav>
      <div className="border-t border-navy-3 pt-3">
        <p className="mb-2 px-3 text-[0.8125rem] text-mist">{network.label}{network.id !== 'public' && ' · no real money'}</p>
        <div className="flex items-center gap-1 pl-3">
          <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-white">{user.name}</p><p className="truncate text-xs text-mist">{user.email}</p></div>
          <button type="button" onClick={signOut} aria-label="Sign out" title="Sign out" className="grid size-11 place-items-center rounded-lg text-mist hover:bg-navy-2 hover:text-white"><LogOut className="size-[18px]" /></button>
        </div>
      </div>
    </div>
  );
}

function Frame({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { can, org } = useSession();
  const [menu, setMenu] = useState(false);
  const finance = can('finance:view');
  const tabs = NAV.filter((item) => (finance ? ['/app', '/app/payroll', '/app/agent', '/app/invoices'] : ['/app/me', '/app/agent', '/app/settings']).includes(item.href))
    .sort((a, b) => (finance ? ['/app', '/app/payroll', '/app/agent', '/app/invoices'].indexOf(a.href) - ['/app', '/app/payroll', '/app/agent', '/app/invoices'].indexOf(b.href) : 0));
  const chat = path.startsWith('/app/agent');
  return (
    <div className="lg:grid lg:min-h-dvh lg:grid-cols-[252px_minmax(0,1fr)]">
      <aside className="on-navy no-print sticky top-0 hidden h-dvh flex-col bg-navy p-4 lg:flex"><Link href="/app" className="mb-5 px-1"><Logo light /></Link><OrgSwitcher /><NavList /></aside>
      <header className="on-navy no-print sticky top-0 z-30 flex h-14 items-center justify-between bg-navy pl-4 text-white lg:hidden"><Link href="/app" className="flex min-w-0 items-center gap-3"><Logo light mark /><span className="truncate font-medium">{org.name}</span></Link><button type="button" aria-label="Open menu" aria-expanded={menu} onClick={() => setMenu(true)} className="grid size-14 place-items-center"><Menu className="size-5" /></button></header>
      {menu && (
        <div className="on-navy fixed inset-0 z-40 flex flex-col bg-navy p-4 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu" onKeyDown={(event) => event.key === 'Escape' && setMenu(false)}>
          <div className="mb-4 flex items-center justify-between"><Logo light /><button type="button" autoFocus aria-label="Close menu" onClick={() => setMenu(false)} className="grid size-11 place-items-center text-white"><X className="size-5" /></button></div>
          <OrgSwitcher /><NavList onNavigate={() => setMenu(false)} />
        </div>
      )}
      <main className={chat ? 'min-w-0' : 'mx-auto w-full max-w-[1180px] min-w-0 px-4 pt-6 pb-28 sm:px-6 lg:px-9 lg:pt-9 lg:pb-16'}>{children}</main>
      <nav aria-label="Quick access" className="no-print fixed inset-x-0 bottom-0 z-20 flex border-t border-line bg-white pb-[env(safe-area-inset-bottom)] lg:hidden">
        {tabs.map(({ href, label, icon: Icon }) => (
          <Link key={href} href={href} aria-current={isActive(href, path) ? 'page' : undefined} className="flex min-h-15 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-medium text-soft aria-[current=page]:text-blue"><Icon className="size-5" aria-hidden />{label}</Link>
        ))}
        <button type="button" onClick={() => setMenu(true)} className="flex min-h-15 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-medium text-soft"><Menu className="size-5" aria-hidden />More</button>
      </nav>
    </div>
  );
}

const Centered = ({ children }: { children: ReactNode }) => <div className="grid min-h-dvh place-items-center p-4"><div className="w-full max-w-md">{children}</div></div>;

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <SessionProvider
        loading={(error) => <Centered>{error ? <Notice tone="bad" action={<Button small variant="secondary" onClick={() => location.reload()}>Try again</Button>}>{error}</Notice> : <div role="status" aria-label="Loading CrewPay" className="flex animate-pulse justify-center"><Logo /></div>}</Centered>}
        setup={(me, done) => <Centered><div className="panel p-6"><Logo /><h1 className="mt-6 text-2xl">Welcome, {me.user.name.split(' ')[0]}</h1><p className="mt-1 mb-6 text-soft">Name your organization to get started. If a teammate invited you, open their invitation link instead.</p><NewOrg onDone={done} /></div></Centered>}
      ><Frame>{children}</Frame></SessionProvider>
    </ToastProvider>
  );
}
